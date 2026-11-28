import { LimitedCollection } from '@fluxerjs/collection';
import { type APIChannel, type APIMessage, Routes } from '@fluxerjs/types';
import { Channel } from '../Domain/Channel/index.js';
import { cacheChannel, putChannel } from '../Domain/Guild/Cache.js';
import { Message } from '../Domain/Message/index.js';
import { rethrowMapped } from '../Helpers/HttpErrors.js';
import {
  type MessagePrepareInput,
  prepareMessagePostPayload,
} from '../Helpers/MessageUtils/index.js';
import { ErrorCodes } from '../LibErrors/ErrorCodes.js';
import { FluxerError } from '../LibErrors/FluxerError.js';
import type { Client } from './Client.js';
import { assertApiObjectWithId, dedupeFetch, normalizeSnowflakeId } from './Resolve.js';
import { MessageManager } from './MessageManager.js';

/**
 * Channel cache + fetch/send helpers.
 * Extends {@link LimitedCollection} (`.get()`, `.set()`, `.filter()`, …).
 * LRU-evicts (and keeps guild indexes / message caches aligned) at `cache.channels`.
 */
export class ChannelManager extends LimitedCollection<string, Channel> {
  private readonly pendingFetches = new Map<string, Promise<Channel>>();

  constructor(private readonly client: Client) {
    super({
      maxSize: client.cache.limits.channels,
      onEvict: (_id, channel) => client.cache.cascadeChannel(channel, 'global'),
    });
  }

  /**
   * Remove a channel from cache. Does not delete it on the API.
   * Use {@link Channel.delete} after {@link fetch} to delete the channel.
   */
  override delete(key: string): boolean {
    const channel = this.get(key);
    const deleted = super.delete(key);
    if (deleted && channel && !this.client.cache.cascading) {
      this.client.cache.cascadeChannel(channel, 'global');
    }
    return deleted;
  }

  /** Retrieve from cache (hydrating partial stubs), otherwise {@link fetch}. */
  async resolve(channelId: string): Promise<Channel> {
    const id = normalizeSnowflakeId(channelId, 'channels.resolve()');
    const cached = this.get(id);
    return cached && !cached.partial ? cached : this.fetch(id);
  }

  /**
   * Fetch a channel by ID. The returned {@link Channel} has {@link Channel.delete}
   * and {@link Channel.send} (send throws if the type is not text-based).
   * Returns the cached channel unless `force` is set.
   * @example
   * const channel = await client.channels.fetch(channelId);
   * await channel.delete();
   * await channel.send('hi');
   * @throws {@link FluxerError} with CHANNEL_NOT_FOUND if missing
   */
  async fetch(channelId: string, options?: { force?: boolean }): Promise<Channel> {
    const id = normalizeSnowflakeId(channelId, 'channels.fetch()');
    const cached = this.get(id);
    if (cached && !cached.partial && !options?.force) return cached;
    return dedupeFetch(this.pendingFetches, id, async () => this.fetchFresh(id));
  }

  private async fetchFresh(channelId: string): Promise<Channel> {
    try {
      const data = assertApiObjectWithId<APIChannel>(
        await this.client.rest.get<APIChannel>(Routes.channel(channelId)),
        'channels.fetch()',
      );
      // Hydrate a cached partial in place when the type is unchanged (identity-preserving).
      const existing = this.get(channelId);
      if (existing && existing.type === data.type) {
        existing._patch(data);
        putChannel(this.client, existing);
        return existing;
      }
      const guildId =
        'guild_id' in data ? (data as APIChannel & { guild_id?: string }).guild_id : undefined;
      if (guildId) {
        const guild = this.client.guilds.get(guildId);
        if (guild) {
          const channel = cacheChannel(guild, data);
          if (channel) return channel;
        }
      }
      const channel = Channel.fromOrCreate(this.client, data);
      if (!channel) {
        throw new FluxerError('Channel data invalid or unsupported type', {
          code: ErrorCodes.ChannelNotFound,
        });
      }
      putChannel(this.client, channel);
      return channel;
    } catch (err) {
      rethrowMapped(err, {
        notFound: {
          code: ErrorCodes.ChannelNotFound,
          message: `Channel ${channelId} not found`,
        },
        fallback: `Channel ${channelId} not found`,
      });
    }
  }

  /**
   * Fetch a message by channel + message ID (no channel resolve required).
   * Prefer `channel.messages.fetch(messageId)` when you already have a text channel.
   */
  async fetchMessage(channelId: string, messageId: string): Promise<Message> {
    return new MessageManager(this.client, channelId).fetch(messageId);
  }

  /**
   * Send to a channel by ID without resolving it first.
   * Prefer {@link Channel.send} after {@link fetch} when you want the channel object.
   * @example
   * await client.channels.send(logChannelId, 'User joined!');
   */
  async send(channelId: string, payload: MessagePrepareInput): Promise<Message> {
    const postPayload = await prepareMessagePostPayload(payload, {
      defaultAllowedMentions: this.client.options.defaultAllowedMentions,
    });
    const data = (await this.client.rest.post(
      Routes.channelMessages(channelId),
      postPayload,
    )) as APIMessage;
    this.client._addMessageToCache(channelId, data);
    return new Message(this.client, data);
  }
}
