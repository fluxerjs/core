import { LimitedCollection } from '@fluxerjs/collection';
import { type APIGuild, Routes } from '@fluxerjs/types';
import { Guild } from '../Domain/Guild/Guild.js';
import { Events } from '../Helpers/Events.js';
import { rethrowMapped } from '../Helpers/HttpErrors.js';
import { ErrorCodes } from '../LibErrors/ErrorCodes.js';
import type { Client } from './Client.js';
import { assertApiObjectWithId, dedupeFetch, normalizeSnowflakeId } from './Resolve.js';

/**
 * Guild cache and manager with fetch.
 * Extends {@link LimitedCollection} so you can use `.get()`, `.set()`, `.filter()`, etc.
 * LRU-evicts (and cascades nested caches) when at the resolved `cache.guilds` limit.
 */
export class GuildManager extends LimitedCollection<string, Guild> {
  private readonly pendingFetches = new Map<string, Promise<Guild>>();

  constructor(private readonly client: Client) {
    super({
      maxSize: client.cache.limits.guilds,
      onEvict: (_id, guild) => client.cache.cascadeGuild(guild),
    });
  }

  /**
   * Remove a guild from cache and cascade its channels / message caches.
   * Does not leave the guild. Use {@link ClientUser.leaveGuild} for that.
   */
  override delete(key: string): boolean {
    const guild = this.get(key);
    const deleted = super.delete(key);
    if (deleted && guild && !this.client.cache.cascading) {
      this.client.cache.cascadeGuild(guild);
    }
    return deleted;
  }

  /**
   * Get a guild from cache or fetch from the API if not present.
   * Partial (metadata-only) cached guilds are hydrated first.
   * @param guildId - Snowflake of the guild
   * @returns The guild
   * @throws FluxerError with GUILD_NOT_FOUND if missing
   */
  async resolve(guildId: string): Promise<Guild> {
    const id = normalizeSnowflakeId(guildId, 'guilds.resolve()');
    const cached = this.get(id);
    if (cached && !cached.partial) return cached;
    if (cached) {
      await dedupeFetch(this.pendingFetches, id, async () => {
        await this.hydrate(cached);
        return cached;
      });
      return cached;
    }
    const guild = await this.fetch(id);
    await dedupeFetch(this.pendingFetches, id, async () => {
      await this.hydrate(guild);
      return guild;
    });
    return guild;
  }

  /**
   * Fetch a guild by ID.
   * Returns the cached guild unless `force` is set, in which case REST metadata
   * is applied via `_patch`. Use {@link resolve} to also hydrate nested caches.
   * @throws FluxerError with GUILD_NOT_FOUND if missing
   */
  async fetch(guildId: string, options?: { force?: boolean }): Promise<Guild> {
    const id = normalizeSnowflakeId(guildId, 'guilds.fetch()');
    const cached = this.get(id);
    if (cached && !options?.force) return cached;
    return dedupeFetch(this.pendingFetches, id, async () => {
      try {
        const data = assertApiObjectWithId<APIGuild>(
          await this.client.rest.get<APIGuild>(Routes.guild(id)),
          'guilds.fetch()',
        );
        let guild: Guild;
        const existing = this.get(id);
        if (existing) {
          existing._patch(data);
          guild = existing;
        } else {
          guild = new Guild(this.client, data);
          this.set(guild.id, guild);
        }
        return guild;
      } catch (err) {
        rethrowMapped(err, {
          notFound: { code: ErrorCodes.GuildNotFound, message: `Guild ${id} not found` },
          fallback: `Failed to fetch guild ${id}`,
        });
      }
    });
  }

  /** Best-effort nested sync for a metadata-only guild. Failures keep `partial` set. */
  private async hydrate(guild: Guild): Promise<void> {
    try {
      await Promise.all([guild.fetchChannels(), guild.fetchRoles()]);
      guild.partial = false;
    } catch (err) {
      this.client.emit(
        Events.Debug,
        `[GuildManager] Could not fully hydrate guild ${guild.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}
