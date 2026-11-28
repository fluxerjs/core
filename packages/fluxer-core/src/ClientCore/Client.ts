import { EventEmitter } from 'node:events';
import { REST } from '@fluxerjs/rest';
import type {
  APIApplicationMe,
  APIBulkMessageFetchResponse,
  APIEmojiMetadata,
  APIGatewayBotResponse,
  APIInstance,
  APIMessage,
  APIOAuthApplication,
  APIPreloadMessagesResponse,
  APIStickerMetadata,
  APIUserPartial,
  GatewayReceivePayload,
  GatewayLazyRequestData,
  GatewayLazyRequestSubscription,
  GatewayRequestChannelMemberCountsData,
  GatewayRequestForumUnreadsData,
  GatewayRequestForumUnreadsThread,
  GatewayRequestGuildCountsData,
  GatewayRequestGuildMembersData,
  GatewaySendPayload,
} from '@fluxerjs/types';
import { GatewayOpcodes, Routes } from '@fluxerjs/types';
import { createLogger, type Logger } from '@fluxerjs/util';
import type { WebSocketManager } from '@fluxerjs/ws';
import type { GuildMember } from '../Domain/Guild/GuildMember.js';
import { Message } from '../Domain/Message/index.js';
import { User } from '../Domain/User.js';
import {
  instanceDiscoveryUrl,
  normalizeApiOrigin,
  parseInstanceDiscovery,
  type ResolvedInstance,
  resolveInstanceEndpoints,
  resolveRestApi,
} from '../Helpers/Instance.js';
import { type ClientOptions, resolveCacheLimits } from '../Helpers/Options.js';
import { ErrorCodes } from '../LibErrors/ErrorCodes.js';
import { FluxerError } from '../LibErrors/FluxerError.js';
import { CacheController } from './CacheController.js';
import { ChannelManager } from './ChannelManager.js';
import {
  resolveClientEmoji,
  bulkFetchMessages as runBulkFetchMessages,
  fetchApplication as runFetchApplication,
  fetchChannelPostData as runFetchChannelPostData,
  fetchDiscoveryCategories as runFetchDiscoveryCategories,
  fetchEmojiSource as runFetchEmojiSource,
  fetchExperiments as runFetchExperiments,
  fetchInstanceBadges as runFetchInstanceBadges,
  fetchStickerSource as runFetchStickerSource,
  refreshAttachmentUrls as runRefreshAttachmentUrls,
  searchDiscoveryGuilds as runSearchDiscoveryGuilds,
  fetchEmojiMetadata as runFetchEmojiMetadata,
  fetchGatewayInfo as runFetchGatewayInfo,
  fetchInstance as runFetchInstance,
  fetchOAuthApplications as runFetchOAuthApplications,
  fetchStickerMetadata as runFetchStickerMetadata,
  preloadMessages as runPreloadMessages,
  preloadMessagesAlt as runPreloadMessagesAlt,
  searchMessages as runSearchMessages,
} from './ClientEmoji.js';
import {
  type ClientEventListener,
  type ClientEventMethods,
  type ClientEventName,
  type ClientEvents,
  createEventMethods,
} from './ClientEvents.js';
import type { ClientUser } from './ClientUser.js';
import {
  clearGuildStreamSettle,
  connectClientGateway,
  finalizeClientReady,
  onClientGuildReceived,
} from './GatewayReady.js';
import { GuildManager } from './GuildManager.js';
import { MessageCache } from './MessageCache.js';
import type { BulkFetchMessagesOptions, BulkFetchMessagesResult } from './MessageManager.js';
import type {
  BulkFetchMessagesRequest,
  MessageSearchOptions,
  MessageSearchResponse,
} from './SdkOptions/index.js';
import { UserManager } from './UserManager.js';

export type { ResolvedInstance } from '../Helpers/Instance.js';
export type {
  ClientEventListener,
  ClientEventMethods,
  ClientEventName,
  ClientEvents,
} from './ClientEvents.js';

/** Bootstrap origin for {@link Client.fromDiscovery} (`GET {origin}/.well-known/fluxer`, unversioned). */
export type DiscoveryOrigin = string | { api: string; version?: string };

/** Main Fluxer bot client. Connects to the gateway, emits events, and provides REST access. */
export class Client extends EventEmitter {
  /** REST client for making API requests. */
  readonly rest: REST;
  /**
   * Resolved instance endpoints (API, CDN, invite, …) for this client.
   * Isolated per client — safe for multi-instance processes.
   */
  readonly instance: ResolvedInstance;
  /** Guild cache and manager. */
  readonly guilds: GuildManager;
  /** Channel cache and manager. */
  readonly channels: ChannelManager;
  /** User cache and manager. */
  readonly users: UserManager;
  /** Cache limits, stats, sweeps, and cascade entry points. */
  readonly cache: CacheController;
  /** Typed event handlers. Prefer `client.on(Events.*, ...)`. */
  readonly events: ClientEventMethods;
  /** The authenticated bot user. Null until READY is received. */
  user: ClientUser | null = null;
  /** Timestamp when the client became ready. Null until READY is received. */
  readyAt: Date | null = null;

  /**
   * Milliseconds since {@link readyAt}, or `null` if the client is not ready.
   * @example
   * client.on(Events.Ready, () => {
   *   console.log(client.uptime);
   * });
   */
  get uptime(): number | null {
    return this.readyAt ? Date.now() - this.readyAt.getTime() : null;
  }

  /** @internal WebSocket manager. */
  _ws: WebSocketManager | null = null;
  /** When waitForGuilds, guild IDs still expected via GUILD_CREATE. */
  _pendingGuildIds: Set<string> | null = null;
  /** Guild IDs inserted as unavailable stubs from READY (startup / reconnect backfill). */
  _readyStubGuildIds = new Set<string>();
  /**
   * @internal Empty-READY guild stream window.
   * Classifies incoming GUILD_CREATE as startup hydration. Also delays Ready when waitForGuilds.
   */
  _guildStreamSettleTimeout: ReturnType<typeof setTimeout> | null = null;
  /** @internal Dispatches queued until Ready when waitForGuilds delays Ready. */
  _deferredGatewayDispatches: GatewayReceivePayload[] = [];
  private readonly _messageCache: MessageCache;
  /** Resolved client options (cache defaults applied). */
  readonly options: ClientOptions;
  /** Structured logger (zero-dep). */
  readonly logger: Logger;

  constructor(options: ClientOptions = {}) {
    super();
    const resolved = resolveCacheLimits(options.cache);
    this.options = {
      ...options,
      cache: resolved.cache,
      defaultReplyPing: options.defaultReplyPing ?? true,
    };
    this.logger =
      options.logger ??
      createLogger({
        level: options.logLevel ?? 'warn',
      });
    this.cache = new CacheController(this, resolved.limits);
    this._messageCache = new MessageCache(
      () => this.cache.limits.messages,
      () => this.cache.limits.channels,
    );
    this.guilds = new GuildManager(this);
    this.channels = new ChannelManager(this);
    this.users = new UserManager(this);
    const restApi = options.rest?.api;
    if (options.instance !== undefined) {
      this.instance = resolveInstanceEndpoints(options.instance);
      resolveRestApi(this.instance.endpoints.api_public, restApi); // throws on conflict
    } else {
      // Legacy: `rest.api` alone overrides the public API host used for REST.
      this.instance = resolveInstanceEndpoints(
        restApi !== undefined ? { api: restApi } : undefined,
      );
    }
    this.setMaxListeners(0);
    this.events = createEventMethods(this);
    for (const manager of [this.channels, this.guilds, this.users] as const) {
      Object.defineProperty(manager, 'cache', { get: () => manager, configurable: true });
    }
    this.rest = new REST({
      ...this.options.rest,
      api: this.instance.endpoints.api_public,
      version: this.options.rest?.version ?? '1',
      locale: this.options.locale ?? this.options.rest?.locale,
    });
  }

  /**
   * Create a client from instance discovery (`GET /.well-known/fluxer`).
   * Fetches the unversioned well-known document from the given origin (not `{api}/v1/.well-known/fluxer`).
   * Wires REST from `endpoints.api_public`. `endpoints.api` / `api_client` stay on the instance for inspection.
   * Does not log in. Call {@link login} with a token afterward.
   *
   * @param origin - Origin used only to fetch discovery (e.g. `https://fluxer.com` or `https://my.instance`)
   * @param options - Client options (must not conflict with discovered `endpoints.api_public`)
   * @param connectOptions - Optional abort signal for the discovery request
   */
  static async fromDiscovery(
    origin: DiscoveryOrigin,
    options: Omit<ClientOptions, 'instance'> = {},
    connectOptions?: { signal?: AbortSignal },
  ): Promise<Client> {
    const bootstrapOrigin =
      typeof origin === 'string' ? normalizeApiOrigin(origin) : normalizeApiOrigin(origin.api);
    const version =
      typeof origin === 'string'
        ? (options.rest?.version ?? '1')
        : (origin.version ?? options.rest?.version ?? '1');
    const bootstrap = new REST({
      ...(options.rest ?? {}),
      api: bootstrapOrigin,
      version,
      locale: options.locale ?? options.rest?.locale,
    });
    const raw: unknown = await bootstrap.get(instanceDiscoveryUrl(bootstrapOrigin), {
      auth: false,
      ...(connectOptions?.signal ? { signal: connectOptions.signal } : {}),
    });
    const discovery = parseInstanceDiscovery(raw);
    const { rest, ...restOptions } = options;
    return new Client({
      ...restOptions,
      // Drop rest.api so discovered endpoints.api_public owns the REST host; keep other REST opts.
      ...(rest ? { rest: { ...rest, api: undefined } } : {}),
      instance: discovery,
    });
  }

  /** Register an event listener for a specific event type. */
  override on<K extends ClientEventName>(event: K, listener: ClientEventListener<K>): this;
  override on(event: string | symbol, listener: (...args: unknown[]) => void): this;
  override on(event: string | symbol, listener: (...args: unknown[]) => void): this {
    return super.on(event, listener);
  }

  /** Register a one-time event listener for a specific event type. */
  override once<K extends ClientEventName>(event: K, listener: ClientEventListener<K>): this;
  override once(event: string | symbol, listener: (...args: unknown[]) => void): this;
  override once(event: string | symbol, listener: (...args: unknown[]) => void): this {
    return super.once(event, listener);
  }

  /** Remove an event listener for a specific event type. */
  override off<K extends ClientEventName>(event: K, listener: ClientEventListener<K>): this;
  override off(event: string | symbol, listener: (...args: unknown[]) => void): this;
  override off(event: string | symbol, listener: (...args: unknown[]) => void): this {
    return super.off(event, listener);
  }

  /** Emit an event with typed arguments. */
  override emit<K extends ClientEventName>(event: K, ...args: ClientEvents[K]): boolean;
  override emit(event: string | symbol, ...args: unknown[]): boolean;
  override emit(event: string | symbol, ...args: unknown[]): boolean {
    return super.emit(event, ...args);
  }

  /**
   * Resolve emoji input to API format (e.g., `name:id` or Unicode).
   * @param emoji - Emoji string or object with name/id/animated
   * @param guildId - Guild ID for custom emoji lookup (optional)
   * @returns Resolved emoji string for API payloads
   */
  async resolveEmoji(
    emoji: string | { name: string; id?: string; animated?: boolean },
    guildId?: string | null,
  ): Promise<string> {
    return resolveClientEmoji(this, emoji, guildId);
  }

  /**
   * Fetch instance discovery document (unversioned `GET /.well-known/fluxer` on the REST host).
   * @returns Instance configuration (endpoints, features, metadata)
   */
  fetchInstance(): Promise<APIInstance> {
    return runFetchInstance(this);
  }

  /**
   * Fetch gateway connection info (`/gateway`).
   * @returns Gateway URL, recommended shard count, session start limit
   */
  fetchGatewayInfo(): Promise<APIGatewayBotResponse> {
    return runFetchGatewayInfo(this);
  }

  /**
   * Fetch emoji metadata by ID.
   * @param emojiId - Emoji snowflake
   * @returns Emoji metadata (name, pack, tags, etc.)
   */
  fetchEmojiMetadata(emojiId: string): Promise<APIEmojiMetadata> {
    return runFetchEmojiMetadata(this, emojiId);
  }

  /**
   * Fetch sticker metadata by ID.
   * @param stickerId - Sticker snowflake
   * @returns Sticker metadata (name, pack, tags, etc.)
   */
  fetchStickerMetadata(stickerId: string): Promise<APIStickerMetadata> {
    return runFetchStickerMetadata(this, stickerId);
  }

  /** Fetch the source guild of a custom emoji. */
  fetchEmojiSource(emojiId: string): Promise<import('@fluxerjs/types').APIExpressionSourceGuild> {
    return runFetchEmojiSource(this, emojiId);
  }

  /** Fetch the source guild of a custom sticker. */
  fetchStickerSource(
    stickerId: string,
  ): Promise<import('@fluxerjs/types').APIExpressionSourceGuild> {
    return runFetchStickerSource(this, stickerId);
  }

  /** List discovery categories. */
  fetchDiscoveryCategories(): Promise<import('@fluxerjs/types').APIDiscoveryCategory[]> {
    return runFetchDiscoveryCategories(this);
  }

  /** Search discoverable guilds. */
  searchDiscoveryGuilds(
    options?: import('@fluxerjs/types').APIDiscoveryGuildSearchOptions,
  ): Promise<import('@fluxerjs/types').APIDiscoveryGuildList> {
    return runSearchDiscoveryGuilds(this, options);
  }

  /** Fetch experiment assignments for this account. */
  fetchExperiments(): Promise<import('@fluxerjs/types').APIExperimentAssignments> {
    return runFetchExperiments(this);
  }

  /** Refresh expiring attachment CDN URLs. */
  refreshAttachmentUrls(
    attachmentUrls: string[],
  ): Promise<import('@fluxerjs/types').APIRefreshAttachmentUrlsResponse> {
    return runRefreshAttachmentUrls(this, attachmentUrls);
  }

  /** List instance custom guild badges (`GET /instance/badges`). */
  fetchInstanceBadges(options?: {
    ids?: string;
    after?: string;
    limit?: number;
    version?: string;
  }): Promise<import('@fluxerjs/types').APIInstanceBadges> {
    return runFetchInstanceBadges(this, options);
  }

  /** Fetch forum/media thread post data for a channel. */
  fetchChannelPostData(
    channelId: string,
    threadIds: string[],
  ): Promise<import('@fluxerjs/types').APIThreadPostDataResponse> {
    return runFetchChannelPostData(this, channelId, threadIds);
  }

  /**
   * Fetch the current application (`/applications/@me`).
   * @returns Application metadata (owner, flags, RPC origins, etc.)
   */
  fetchApplication(): Promise<APIApplicationMe> {
    return runFetchApplication(this);
  }

  /**
   * Fetch OAuth2 applications (`GET /oauth2/applications/@me`).
   * A bot token returns the bot application object (normalized to a one-element array).
   * A user token returns the owner's application list.
   */
  fetchOAuthApplications(): Promise<APIOAuthApplication[]> {
    return runFetchOAuthApplications(this);
  }

  /**
   * Preload recent messages for multiple channels (batch endpoint).
   * Prefer this over {@link bulkFetchMessages} for bots (`bulkFetchMessages` is user-account only).
   */
  preloadMessages(channelIds: string[]): Promise<APIPreloadMessagesResponse> {
    return runPreloadMessages(this, channelIds);
  }

  /**
   * Preload recent messages (alternate endpoint).
   * Prefer this over {@link bulkFetchMessages} for bots.
   */
  preloadMessagesAlt(channelIds: string[]): Promise<APIPreloadMessagesResponse> {
    return runPreloadMessagesAlt(this, channelIds);
  }

  /**
   * Multi-channel message fetch (`POST /channels/messages/bulk`).
   * User-account only (`DefaultUserOnly`); bots receive `AccessDeniedError`.
   * Bots should use {@link preloadMessages} or `channel.messages.fetch` instead.
   */
  bulkFetchMessages(
    requests: BulkFetchMessagesRequest[],
    options?: BulkFetchMessagesOptions & { hydrate?: true },
  ): Promise<BulkFetchMessagesResult>;
  bulkFetchMessages(
    requests: BulkFetchMessagesRequest[],
    options: BulkFetchMessagesOptions & { hydrate: false },
  ): Promise<APIBulkMessageFetchResponse>;
  bulkFetchMessages(
    requests: BulkFetchMessagesRequest[],
    options: BulkFetchMessagesOptions = {},
  ): Promise<BulkFetchMessagesResult | APIBulkMessageFetchResponse> {
    return runBulkFetchMessages(this, requests, options);
  }

  /**
   * Search messages in the current bot scope (`POST /search/messages`, `scope: current`).
   * Other scopes are denied for bots (`BOT_SEARCH_SCOPE_UNAVAILABLE`).
   * Returns camelCase results (`hitsPerPage`) or `{ indexing: true }` while channels are indexed.
   */
  searchMessages(options?: MessageSearchOptions): Promise<MessageSearchResponse> {
    return runSearchMessages(this, options);
  }

  /** @internal */
  _getMessageCache(channelId: string): Map<string, APIMessage> | null {
    return this._messageCache.get(channelId);
  }

  /** @internal */
  _addMessageToCache(channelId: string, data: APIMessage): void {
    this._messageCache.add(channelId, data);
  }

  /** @internal */
  _removeMessageFromCache(channelId: string, messageId: string): void {
    this._messageCache.remove(channelId, messageId);
  }

  /** @internal */
  _clearMessageCache(channelId: string): void {
    this._messageCache.clearChannel(channelId);
  }

  /** @internal */
  _messageCacheStats(): { channels: number; messages: number } {
    return this._messageCache.stats();
  }

  /**
   * Sweep cached messages (remove entries matching filter).
   * Prefer {@link CacheController.sweepMessages} (`client.cache.sweepMessages`).
   * The filter receives a hydrated {@link Message} (`createdAt`), not the stored wire payload.
   * @param filter - Predicate to test each message (return true to remove)
   * @param channelId - Optional channel ID to scope sweep
   * @returns Count of messages removed
   */
  sweepMessages(
    filter?: (message: Message, channelId: string) => boolean,
    channelId?: string,
  ): number {
    return this._messageCache.sweep(
      filter ? (data, chId) => filter(new Message(this, data), chId) : undefined,
      channelId,
    );
  }

  /**
   * Sweep cached members across all guilds (remove entries matching filter).
   * Prefer {@link CacheController.sweepMembers} (`client.cache.sweepMembers`).
   * @param filter - Predicate to test each member (return true to remove)
   * @returns Total count of members removed
   */
  sweepMembers(filter?: (member: GuildMember, guildId: string) => boolean): number {
    let removed = 0;
    for (const guild of this.guilds.values()) {
      removed += guild.members.sweep(filter ? (m) => filter(m, guild.id) : undefined);
    }
    return removed;
  }

  /**
   * Get or create a {@link User} from partial API data (hydrates cache).
   * @param data - Partial user data from API
   * @returns Existing or newly created User instance
   * @internal
   */
  getOrCreateUser(data: APIUserPartial): User {
    if (!data || typeof data.id !== 'string' || data.id.length === 0) {
      throw new TypeError('getOrCreateUser() requires user data with a non-empty string id');
    }
    const existing = this.users.get(data.id);
    if (existing) {
      existing._patch(data);
      return existing;
    }
    const user = new User(this, data);
    this.users.set(user.id, user);
    return user;
  }

  /**
   * The underlying {@link WebSocketManager} (throws if not logged in).
   * Gateway heartbeat ACK latency: `client.ws.ping` (ms, or `-1` before the first ACK).
   * @example
   * console.log(client.ws.ping);
   * @throws {@link FluxerError} with {@link ErrorCodes.NotLoggedIn}
   */
  get ws(): WebSocketManager {
    if (!this._ws) {
      throw new FluxerError('Client is not logged in. Call login() first.', {
        code: ErrorCodes.NotLoggedIn,
      });
    }
    return this._ws;
  }

  /**
   * Send a gateway payload to a specific shard.
   * @param shardId - Shard ID (0-indexed)
   * @param payload - Gateway send payload (opcode + data)
   */
  sendToGateway(shardId: number, payload: GatewaySendPayload): void {
    this.ws.send(shardId, payload);
  }

  /**
   * Request guild members via gateway opcode 8 (`GUILD_MEMBERS_CHUNK` responses).
   * Provide `guildId` and/or `guildIds`.
   */
  requestGuildMembers(options: {
    guildId?: string;
    guildIds?: string[];
    query?: string;
    limit?: number;
    userIds?: string[];
    presences?: boolean;
    nonce?: string;
  }): void {
    const data: GatewayRequestGuildMembersData = {};
    if (options.guildIds?.length) data.guild_ids = [...new Set(options.guildIds.filter(Boolean))];
    else if (options.guildId) data.guild_id = options.guildId;
    if (!data.guild_id && !data.guild_ids?.length) {
      throw new FluxerError('requestGuildMembers requires guildId or guildIds', {
        code: ErrorCodes.InvalidGatewayRequest,
      });
    }
    if (options.query !== undefined) data.query = options.query;
    if (options.limit !== undefined) data.limit = options.limit;
    if (options.userIds !== undefined) data.user_ids = [...new Set(options.userIds)];
    if (options.presences !== undefined) data.presences = options.presences;
    if (options.nonce !== undefined) data.nonce = options.nonce;
    this._sendToAllShards({ op: GatewayOpcodes.RequestGuildMembers, d: data });
  }

  /**
   * Request guild member/online counts via gateway opcode 15.
   * Listen for `guildCountsUpdate`. Cached `guild.memberCount` / `guild.onlineCount` update when that event arrives.
   */
  requestGuildCounts(options: { guildIds: string[]; nonce?: string }): void {
    const guildIds = [...new Set(options.guildIds.filter(Boolean))];
    if (!guildIds.length) {
      throw new FluxerError('requestGuildCounts requires at least one guildId', {
        code: ErrorCodes.InvalidGatewayRequest,
      });
    }
    const data: GatewayRequestGuildCountsData = { guild_ids: guildIds };
    if (options.nonce !== undefined) data.nonce = options.nonce;
    this._sendToAllShards({ op: GatewayOpcodes.RequestGuildCounts, d: data });
  }

  /**
   * Request per-channel member counts via gateway opcode 16.
   * Event-only: listen for `channelMemberCountsUpdate`. There is no `channel.memberCount` field.
   */
  requestChannelMemberCounts(options: {
    guildId: string;
    channelId?: string;
    channelIds?: string[];
    nonce?: string;
  }): void {
    if (!options.guildId) {
      throw new FluxerError('requestChannelMemberCounts requires guildId', {
        code: ErrorCodes.InvalidGatewayRequest,
      });
    }
    const data: GatewayRequestChannelMemberCountsData = { guild_id: options.guildId };
    if (options.channelId !== undefined) data.channel_id = options.channelId;
    if (options.channelIds !== undefined) data.channel_ids = [...new Set(options.channelIds)];
    if (options.nonce !== undefined) data.nonce = options.nonce;
    this._sendToAllShards({ op: GatewayOpcodes.RequestChannelMemberCounts, d: data });
  }

  /**
   * Request unread counts for posts in one forum or media channel (opcode 28).
   * Listen for `forumUnreads`. The gateway keeps at most 40 posts and ignores a channel the session cannot view.
   */
  requestForumUnreads(options: {
    guildId: string;
    channelId: string;
    threads: Array<{ threadId: string; ackMessageId?: string }>;
  }): void {
    if (!options.guildId || !options.channelId) {
      throw new FluxerError('requestForumUnreads requires guildId and channelId', {
        code: ErrorCodes.InvalidGatewayRequest,
      });
    }
    const threads: GatewayRequestForumUnreadsThread[] = [];
    const seen = new Set<string>();
    for (const thread of options.threads) {
      if (!thread.threadId || seen.has(thread.threadId)) continue;
      seen.add(thread.threadId);
      const entry: GatewayRequestForumUnreadsThread = { thread_id: thread.threadId };
      if (thread.ackMessageId !== undefined) entry.ack_message_id = thread.ackMessageId;
      threads.push(entry);
    }
    if (!threads.length) {
      throw new FluxerError('requestForumUnreads requires at least one thread', {
        code: ErrorCodes.InvalidGatewayRequest,
      });
    }
    if (threads.length > 40) {
      throw new FluxerError('requestForumUnreads accepts at most 40 threads', {
        code: ErrorCodes.InvalidGatewayRequest,
      });
    }
    const data: GatewayRequestForumUnreadsData = {
      guild_id: options.guildId,
      channel_id: options.channelId,
      threads,
    };
    this._sendToAllShards({ op: GatewayOpcodes.RequestForumUnreads, d: data });
  }

  /**
   * Subscribe to thread traffic in a guild (opcode 14).
   * `threads: true` receives every thread event in the guild.
   * `threadIds` (at most 10) subscribes to those member lists. Each one arrives as `threadMemberListUpdate`.
   */
  subscribeThreads(options: { guildId: string; threads?: boolean; threadIds?: string[] }): void {
    if (!options.guildId) {
      throw new FluxerError('subscribeThreads requires guildId', {
        code: ErrorCodes.InvalidGatewayRequest,
      });
    }
    if (options.threads === undefined && options.threadIds === undefined) {
      throw new FluxerError('subscribeThreads requires threads or threadIds', {
        code: ErrorCodes.InvalidGatewayRequest,
      });
    }
    const subscription: GatewayLazyRequestSubscription = {};
    if (options.threads !== undefined) subscription.threads = options.threads;
    if (options.threadIds !== undefined) {
      const threadIds = [...new Set(options.threadIds.filter(Boolean))];
      if (threadIds.length > 10) {
        throw new FluxerError('subscribeThreads accepts at most 10 threadIds', {
          code: ErrorCodes.InvalidGatewayRequest,
        });
      }
      subscription.thread_member_lists = threadIds;
    }
    const data: GatewayLazyRequestData = { subscriptions: { [options.guildId]: subscription } };
    this._sendToAllShards({ op: GatewayOpcodes.LazyRequest, d: data });
  }

  /**
   * Broadcast a gateway payload to all shards.
   * @param payload - Gateway send payload
   * @internal
   */
  _sendToAllShards(payload: GatewaySendPayload): void {
    const count = this.ws.getShardCount() || 1;
    for (let shardId = 0; shardId < count; shardId++) {
      this.ws.send(shardId, payload);
    }
  }

  /**
   * Connect to the gateway with a bot token.
   * @example
   * const client = new Client();
   * client.on(Events.Ready, () => console.log('Ready!'));
   * await client.login(process.env.FLUXER_BOT_TOKEN);
   * @param token - Bot token from the developer portal
   * @param options - Optional abort signal for cancellation
   * @returns This client (for chaining)
   * @throws {@link FluxerError} if already logged in or token is invalid
   */
  async login(token: string, options?: { signal?: AbortSignal }): Promise<this> {
    if (this._ws) {
      throw new FluxerError('Client is already logged in. Call destroy() first.', {
        code: ErrorCodes.AlreadyLoggedIn,
      });
    }
    if (typeof token !== 'string' || token.trim().length === 0) {
      throw new FluxerError('Bot token is required.', { code: ErrorCodes.InvalidToken });
    }
    this.rest.setToken(token);
    try {
      this._ws = await connectClientGateway(this, token, options?.signal);
      return this;
    } catch (err) {
      this._ws?.destroy();
      this._ws = null;
      this.rest.setToken(null);
      throw err;
    }
  }

  /** @internal Finalize the READY event emission. */
  _finalizeReady(): void {
    finalizeClientReady(this);
  }

  /** @internal Mark a guild as received during startup. */
  _onGuildReceived(guildId: string): void {
    onClientGuildReceived(this, guildId);
  }

  /**
   * Disconnect from gateway, clear all caches, and reset state.
   * Safe to call {@link login} again after destroy.
   */
  async destroy(): Promise<void> {
    clearGuildStreamSettle(this);
    this._deferredGatewayDispatches = [];
    this._ws?.destroy();
    this._ws = null;
    this.rest.setToken(null);
    this.user = null;
    this.readyAt = null;
    this._pendingGuildIds = null;
    this._readyStubGuildIds.clear();
    this.guilds.clear();
    this.channels.clear();
    this.users.clear();
    this._messageCache.reset();
  }

  /**
   * Type guard for ready state (narrows `client.user` to non-null).
   * @returns true if Ready was received
   */
  isReady(): this is Client & { user: NonNullable<Client['user']> } {
    return this.readyAt !== null && this.user !== null;
  }

  /**
   * Assertion that client is ready (throws if not).
   * @throws {@link FluxerError} with {@link ErrorCodes.ClientNotReady}
   */
  assertReady(): asserts this is Client & { user: NonNullable<Client['user']> } {
    if (!this.isReady()) {
      throw new FluxerError(
        'Client is not ready yet. Wait for the Ready event before accessing client.user.',
        { code: ErrorCodes.ClientNotReady },
      );
    }
  }

  /**
   * REST path helpers ({@link Routes}). Pass the path to {@link REST client.rest}.
   * Prefer high-level helpers (`channel.send()`, `guild.members.fetch()`) when they exist.
   *
   * @example
   * const channel = await client.rest.get(Client.Routes.channel(channelId));
   *
   * @example
   * await client.rest.post(Client.Routes.channelMessages(channelId), {
   *   body: { content: 'hello' },
   * });
   *
   * @see {@link Routes}
   */
  static get Routes(): typeof Routes {
    return Routes;
  }
}
