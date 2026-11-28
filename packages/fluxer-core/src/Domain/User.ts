import type { APIChannelPartial, APIUserPartial } from '@fluxerjs/types';
import { Routes } from '@fluxerjs/types';

import { SnowflakeUtil } from '@fluxerjs/util';
import type { Client } from '../ClientCore/Client.js';
import { cdnAvatarURL, cdnBannerURL, cdnDefaultAvatarURL } from '../Helpers/Cdn.js';
import type { MessagePrepareInput } from '../Helpers/MessageUtils/index.js';
import { Base } from './Base.js';
import { DMChannel } from './Channel/index.js';
import type { Message } from './Message/index.js';

/**
 * User (or bot) on Fluxer.
 * Cached in {@link Client.users} and hydrated via {@link Client.getOrCreateUser}.
 */
export class User extends Base {
  /** Parent client instance. */
  readonly client: Client;
  /** User snowflake ID. */
  readonly id: string;
  /** Username (not unique across the platform). */
  username: string;
  /** Legacy discriminator (e.g., `"0001"`). */
  discriminator: string;
  /** Display name (preferred over username). */
  globalName: string | null;
  /** Avatar hash (null = default avatar). */
  avatar: string | null;
  /** Whether this user is a bot. */
  readonly bot: boolean;
  /** Accent color for the profile (24-bit RGB). */
  avatarColor: number | null;
  /** User flags bitfield (badges, staff, etc.). */
  flags: number | null;
  /** Whether this is a system user (e.g., Fluxer System). */
  readonly system: boolean;
  /** Banner hash for profile. */
  banner: string | null;

  /** True when this user was created from an ID-only stub and not yet hydrated from REST/gateway. */
  partial: boolean;

  constructor(client: Client, data: APIUserPartial & { banner?: string | null }) {
    super();
    this.client = client;
    this.id = data.id;
    this.partial = typeof data.username !== 'string' || data.username.length === 0;
    this.username = data.username ?? 'Unknown';
    this.discriminator = data.discriminator ?? '0';
    this.globalName = data.global_name ?? null;
    this.avatar = data.avatar ?? null;
    this.bot = !!data.bot;
    this.avatarColor = data.avatar_color ?? null;
    this.flags = data.flags ?? null;
    this.system = !!data.system;
    this.banner = data.banner ?? null;
  }

  /** @internal */
  _patch(data: APIUserPartial & { banner?: string | null }): void {
    // Partial payloads (e.g. ID-only stubs) must never clobber known fields with undefined.
    if (data.username !== undefined) this.username = data.username;
    if (data.discriminator !== undefined) this.discriminator = data.discriminator;
    if (data.global_name !== undefined) this.globalName = data.global_name ?? null;
    if (data.avatar !== undefined) this.avatar = data.avatar ?? null;
    if (data.avatar_color !== undefined) this.avatarColor = data.avatar_color;
    if (data.flags !== undefined) this.flags = data.flags;
    if (data.banner !== undefined) this.banner = data.banner;
    if (typeof data.username === 'string' && data.username.length > 0) this.partial = false;
  }

  /** Fetch the full user from REST when this instance is a partial stub. */
  async fetch(): Promise<User> {
    return this.client.users.fetch(this.id, { force: true });
  }

  private cdnOpts(): { mediaBase: string; staticCdnBase: string } {
    return {
      mediaBase: this.client.instance.endpoints.media,
      staticCdnBase: this.client.instance.endpoints.static_cdn,
    };
  }

  /**
   * User avatar CDN URL (null if no custom avatar set).
   * @param options - Size and extension options
   * @returns CDN URL or null
   */
  avatarURL(options?: { size?: number; extension?: string }): string | null {
    return cdnAvatarURL(this.id, this.avatar, { ...options, ...this.cdnOpts() });
  }

  /**
   * User avatar URL or default avatar fallback.
   * @param options - Size and extension options
   * @returns CDN URL (never null)
   */
  displayAvatarURL(options?: { size?: number; extension?: string }): string {
    return this.avatarURL(options) ?? cdnDefaultAvatarURL(this.id, this.cdnOpts());
  }

  /**
   * User banner CDN URL (null if no banner set).
   * @param options - Size and extension options
   * @returns CDN URL or null
   */
  bannerURL(options?: { size?: number; extension?: string }): string | null {
    return cdnBannerURL(this.id, this.banner, { ...options, ...this.cdnOpts() });
  }

  /**
   * Format as a mention string (`<@id>`).
   * @returns Mention syntax
   */
  /** Unix timestamp (ms) when this account was created, derived from its snowflake ID. */
  get createdTimestamp(): number {
    return SnowflakeUtil.timestampFromSnowflake(this.id);
  }

  /** Date when this account was created, derived from its snowflake ID. */
  get createdAt(): Date {
    return SnowflakeUtil.dateFromSnowflake(this.id);
  }

  toString(): string {
    return `<@${this.id}>`;
  }

  /**
   * Create or fetch the DM channel with this user.
   * @returns DM channel instance (cached if already open)
   */
  async createDM(): Promise<DMChannel> {
    const data = await this.client.rest.post(Routes.userMeChannels(), {
      body: { recipient_id: this.id },
      auth: true,
    });
    const channel = new DMChannel(this.client, data as APIChannelPartial);
    this.client.channels.set(channel.id, channel);
    return channel;
  }

  /**
   * Send a DM to this user.
   * @param options - {@link MessagePrepareInput}
   * @returns Sent message
   */
  async send(options: MessagePrepareInput): Promise<Message> {
    return (await this.createDM()).send(options);
  }
}
