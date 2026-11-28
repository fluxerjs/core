import { LimitedCollection } from '@fluxerjs/collection';
import {
  type APIGuildMember,
  type APIProfileResponse,
  type APIUserPartial,
  Routes,
} from '@fluxerjs/types';
import { cacheMember } from '../Domain/Guild/Cache.js';
import type { GuildMember } from '../Domain/Guild/GuildMember.js';
import type { User } from '../Domain/User.js';
import type { Client } from './Client.js';
import { assertApiObjectWithId, dedupeFetch, normalizeSnowflakeId } from './Resolve.js';
import { type ProfilePayload, toProfilePayload } from './SdkOptions/index.js';

type MemberPayload = APIGuildMember & { user: { id: string } };

const soft = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

/** Result of {@link UserManager.fetchWithProfile}. */
export interface FetchedUserWithProfile {
  user: User;
  userData: APIUserPartial;
  globalProfile: ProfilePayload | null;
  serverProfile: ProfilePayload | null;
  member: GuildMember | null;
  memberData: MemberPayload | null;
}

/**
 * User cache + fetch/profile helpers.
 * Extends LimitedCollection (`.get()`, `.set()`, `.filter()`, …).
 * Access via {@link Client.users}.
 */
export class UserManager extends LimitedCollection<string, User> {
  private readonly pendingFetches = new Map<string, Promise<User>>();

  constructor(private readonly client: Client) {
    super({ maxSize: client.cache.limits.users });
  }

  /** Remove matching users (skips `client.user`). Returns count removed. */
  override sweep(filter?: (user: User, id: string) => boolean): number {
    let removed = 0;
    const selfId = this.client.user?.id;
    for (const [id, user] of this) {
      if (id === selfId) continue;
      if (!filter || filter(user, id)) {
        this.delete(id);
        removed++;
      }
    }
    return removed;
  }

  /**
   * Fetch a user by ID and update cache. Returns the cached user unless `force` is set
   * or the cached entry is only a partial stub (e.g. from a reaction event).
   */
  async fetch(userId: string, options?: { force?: boolean }): Promise<User> {
    const id = normalizeSnowflakeId(userId, 'users.fetch()');
    const cached = this.get(id);
    if (cached && !cached.partial && !options?.force) return cached;
    return dedupeFetch(this.pendingFetches, id, async () =>
      this.client.getOrCreateUser(
        assertApiObjectWithId<APIUserPartial>(
          await this.client.rest.get<APIUserPartial>(Routes.user(id)),
          'users.fetch()',
        ),
      ),
    );
  }

  /** Return a cached (non-partial) user, otherwise {@link fetch}. */
  async resolve(userId: string): Promise<User> {
    const id = normalizeSnowflakeId(userId, 'users.resolve()');
    const cached = this.get(id);
    return cached && !cached.partial ? cached : this.fetch(id);
  }

  /**
   * Fetch user + profiles (+ optional guild member). Ideal for userinfo commands.
   * @example
   * const { user, globalProfile, member } = await client.users.fetchWithProfile(
   *   userId,
   *   { guildId: message.guildId ?? undefined },
   * );
   */
  async fetchWithProfile(
    userId: string,
    options?: { guildId?: string | null },
  ): Promise<FetchedUserWithProfile> {
    const guildId = options?.guildId ?? undefined;

    const [userData, globalProfileRaw, serverProfileRaw, memberData] = await Promise.all([
      this.client.rest.get<APIUserPartial>(Routes.user(userId)),
      soft<APIProfileResponse>(this.client.rest.get(Routes.userProfile(userId))),
      guildId
        ? soft<APIProfileResponse>(this.client.rest.get(Routes.userProfile(userId, guildId)))
        : null,
      guildId
        ? soft<MemberPayload>(this.client.rest.get(Routes.guildMember(guildId, userId)))
        : null,
    ]);

    const user = this.client.getOrCreateUser(userData);

    let member: GuildMember | null = null;
    if (memberData && guildId) {
      let guild = this.client.guilds.get(guildId);
      if (!guild) {
        try {
          guild = await this.client.guilds.fetch(guildId);
        } catch {
          guild = undefined;
        }
      }
      if (guild) {
        member = cacheMember(guild, memberData);
      }
    }

    return {
      user,
      userData,
      globalProfile: globalProfileRaw ? toProfilePayload(globalProfileRaw) : null,
      serverProfile: serverProfileRaw ? toProfilePayload(serverProfileRaw) : null,
      member,
      memberData,
    };
  }
}
