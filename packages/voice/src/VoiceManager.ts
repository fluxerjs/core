import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Collection } from '@fluxerjs/collection';
import { type Client, Events, StageChannel, type VoiceChannel } from '@fluxerjs/core';
import {
  GatewayOpcodes,
  type GatewayStageVoiceStatesSyncDispatchData,
  type GatewayVoiceJoinQueuedDispatchData,
  type GatewayVoiceServerUpdateDispatchData,
  type GatewayVoiceStateAckDispatchData,
  type GatewayVoiceStateUpdateData,
  type GatewayVoiceStateUpdateDispatchData,
  type StageVoiceRole,
  stageVoiceRole,
} from '@fluxerjs/types';
import { type LiveKitReceiveSubscription, LiveKitRtcConnection } from './LiveKitRtcConnection.js';
import { isLiveKitEndpoint } from './Livekit.js';
import { VoiceConnection } from './VoiceConnection.js';

/** Maps guild_id -> user_id -> channel_id (null if not in voice). */
export type VoiceStateMap = Map<string, Map<string, string | null>>;

type PendingVoiceJoin = {
  channel: VoiceChannel;
  mutationId: string;
  resolve: (connection: VoiceConnection | LiveKitRtcConnection) => void;
  reject: (error: Error) => void;
  refreshTimeout: () => void;
  server?: GatewayVoiceServerUpdateDispatchData;
  state?: GatewayVoiceStateUpdateDispatchData;
  connection?: VoiceConnection | LiveKitRtcConnection;
  speaker?: boolean;
  /**
   * Stage speaker promotion progress. `requested`: REST call in flight; `awaitingGrant`: promoted,
   * waiting briefly for the main-room grant; `done`: connect with the grant we have.
   */
  promotion?: 'requested' | 'awaitingGrant' | 'done';
  retryTimer?: ReturnType<typeof setTimeout>;
};

/** How long to wait for a main-room grant after promoting to speaker before using the current one. */
const SPEAKER_GRANT_WAIT_MS = 3_000;
/** Max random delay added to a queued stage join retry (Fluxer docs: up to 250 ms). */
const STAGE_JOIN_RETRY_JITTER_MS = 250;

function voiceAckRejectionError(data: GatewayVoiceStateAckDispatchData): Error {
  const code = data.error_code;
  const message = data.error_message;
  if (message && code) return new Error(`Voice placement rejected (${code}): ${message}`);
  if (message) return new Error(message);
  if (code) return new Error(`Voice placement rejected: ${code}`);
  return new Error('Voice placement rejected');
}

/**
 * Options for creating a VoiceManager.
 *
 * @property shardId - Gateway shard ID to use for voice connections (default 0).
 *   Use when the client runs multiple shards and you need to target a specific one.
 */
export interface VoiceManagerOptions {
  /** Gateway shard ID to use for voice (default 0). */
  shardId?: number;
}

/** Options for {@link VoiceManager.join}. */
export interface VoiceJoinOptions {
  /**
   * Stage channels only: become a speaker before connecting, so the connection can publish
   * audio. Needs `MUTE_MEMBERS` in the stage. Without it the bot joins the audience and can only
   * listen. Ignored for regular voice channels.
   */
  speaker?: boolean;
}

/** Events emitted by {@link VoiceManager}. */
export interface VoiceManagerEvents {
  /**
   * Fluxer moved a connection to another voice server (region change, or a stage member moving
   * between the audience and the speakers). The old connection was destroyed; use the new one.
   */
  connectionMigrate: [
    oldConnection: VoiceConnection | LiveKitRtcConnection,
    newConnection: LiveKitRtcConnection,
  ];
  /** A stage join was queued by the gateway; it is resent automatically after `retryAfterMs`. */
  stageJoinQueued: [data: { guildId: string; channelId: string; retryAfterMs: number }];
}

export interface VoiceManager {
  on<E extends keyof VoiceManagerEvents>(
    event: E,
    listener: (...args: VoiceManagerEvents[E]) => void,
  ): this;
  once<E extends keyof VoiceManagerEvents>(
    event: E,
    listener: (...args: VoiceManagerEvents[E]) => void,
  ): this;
  off<E extends keyof VoiceManagerEvents>(
    event: E,
    listener: (...args: VoiceManagerEvents[E]) => void,
  ): this;
  emit<E extends keyof VoiceManagerEvents>(event: E, ...args: VoiceManagerEvents[E]): boolean;
}

/** Manages voice connections. Use `getVoiceManager(client)` to obtain an instance. */
// biome-ignore lint/suspicious/noUnsafeDeclarationMerging: typed EventEmitter overloads
export class VoiceManager extends EventEmitter {
  readonly client: Client;
  /** channel_id -> connection (Fluxer multi-channel: allows multiple connections per guild) */
  private readonly connections = new Collection<string, VoiceConnection | LiveKitRtcConnection>();
  /** channel_id -> connection_id (from VoiceServerUpdate; required for voice state updates) */
  private readonly connectionIds = new Map<string, string>();
  /** guild_id -> user_id -> channel_id */
  readonly voiceStates: VoiceStateMap = new Map();
  /** channel_id -> pending join */
  private readonly pending = new Map<string, PendingVoiceJoin>();
  /** channel_id -> the bot's latest voice state in that channel */
  private readonly selfStates = new Map<string, GatewayVoiceStateUpdateDispatchData>();
  private readonly shardId: number;

  constructor(client: Client, options: VoiceManagerOptions = {}) {
    super();
    this.client = client;
    this.shardId = options.shardId ?? 0;
    this.client.on(Events.VoiceStateUpdate, (data: GatewayVoiceStateUpdateDispatchData) =>
      this.handleVoiceStateUpdate(data),
    );
    this.client.on(Events.VoiceServerUpdate, (data: GatewayVoiceServerUpdateDispatchData) =>
      this.handleVoiceServerUpdate(data),
    );
    this.client.on(Events.VoiceStateAck, (data: GatewayVoiceStateAckDispatchData) =>
      this.handleVoiceStateAck(data),
    );
    this.client.on(Events.VoiceJoinQueued, (data: GatewayVoiceJoinQueuedDispatchData) =>
      this.handleVoiceJoinQueued(data),
    );
    this.client.on(Events.StageVoiceStatesSync, (data: GatewayStageVoiceStatesSyncDispatchData) =>
      this.handleStageVoiceStatesSync(data),
    );
    this.client.on(
      Events.VoiceStatesSync,
      (data: {
        guildId: string;
        voiceStates: Array<{ user_id: string; channel_id: string | null }>;
      }) => this.handleVoiceStatesSync(data),
    );
  }

  private handleVoiceStatesSync(data: {
    guildId: string;
    voiceStates: Array<{ user_id: string; channel_id: string | null }>;
  }): void {
    let guildMap = this.voiceStates.get(data.guildId);
    if (!guildMap) {
      guildMap = new Map();
      this.voiceStates.set(data.guildId, guildMap);
    }
    for (const vs of data.voiceStates) {
      guildMap.set(vs.user_id, vs.channel_id);
    }
  }

  /** Stage: replace every known voice state of the channel except our own. */
  private handleStageVoiceStatesSync(data: GatewayStageVoiceStatesSyncDispatchData): void {
    let guildMap = this.voiceStates.get(data.guild_id);
    if (!guildMap) {
      guildMap = new Map();
      this.voiceStates.set(data.guild_id, guildMap);
    }
    const selfId = this.client.user?.id;
    for (const [userId, channelId] of guildMap) {
      if (channelId === data.channel_id && userId !== selfId) guildMap.delete(userId);
    }
    for (const vs of data.voice_states) {
      if (vs.user_id === selfId) continue;
      guildMap.set(vs.user_id, vs.channel_id);
    }
  }

  /** Stage: the gateway queued our join. Resend the same join after `retry_after_ms` + jitter. */
  private handleVoiceJoinQueued(data: GatewayVoiceJoinQueuedDispatchData): void {
    const pending = this.pending.get(data.channel_id);
    if (!pending) return;
    const retryAfterMs = Math.max(0, Number(data.retry_after_ms) || 0);
    this.client.emit?.(
      'debug',
      `[VoiceManager] Stage join queued guild=${data.guild_id} channel=${data.channel_id} retry_after_ms=${retryAfterMs}`,
    );
    this.emit('stageJoinQueued', {
      guildId: data.guild_id,
      channelId: data.channel_id,
      retryAfterMs,
    });
    if (pending.retryTimer) clearTimeout(pending.retryTimer);
    pending.refreshTimeout();
    const delay = retryAfterMs + Math.floor(Math.random() * STAGE_JOIN_RETRY_JITTER_MS);
    pending.retryTimer = setTimeout(() => {
      pending.retryTimer = undefined;
      if (this.pending.get(data.channel_id) !== pending) return;
      pending.refreshTimeout();
      this.sendJoin(pending);
    }, delay);
  }

  private sendJoin(pending: PendingVoiceJoin): void {
    this.sendVoiceStateUpdate({
      guild_id: pending.channel.guildId,
      channel_id: pending.channel.id,
      self_mute: false,
      self_deaf: false,
      mutation_id: pending.mutationId,
    });
  }

  /**
   * The bot's latest voice state in a channel, or undefined when it isn't connected there.
   * @param channelId - Voice or stage channel ID
   */
  getSelfVoiceState(channelId: string): GatewayVoiceStateUpdateDispatchData | undefined {
    return this.selfStates.get(channelId);
  }

  /**
   * The bot's role in a stage channel (`audience`, `raisedHand`, `invited` or `speaker`),
   * or null when it has no voice state there.
   */
  getStageRole(channelId: string): StageVoiceRole | null {
    const state = this.selfStates.get(channelId);
    return state ? stageVoiceRole(state) : null;
  }

  /**
   * Move the bot between the audience and the speakers of a stage it is connected to.
   * Becoming a speaker needs `MUTE_MEMBERS`. When the connection is in an audience room,
   * Fluxer sends a grant for the main room and the connection migrates (see `connectionMigrate`).
   */
  async setStageSpeaker(channelId: string, speaker: boolean): Promise<void> {
    const channel = this.resolveStageChannel(channelId);
    await channel.setSuppressed(!speaker);
  }

  /** Raise (`true`) or lower (`false`) the bot's hand in a stage it is connected to. */
  async setStageRequestToSpeak(channelId: string, raised = true): Promise<void> {
    const channel = this.resolveStageChannel(channelId);
    await channel.setRequestToSpeak(raised);
  }

  private resolveStageChannel(channelId: string): StageChannel {
    const channel = this.connections.get(channelId)?.channel ?? this.client.channels.get(channelId);
    if (!(channel instanceof StageChannel)) {
      throw new Error(`Channel ${channelId} is not a cached stage channel`);
    }
    return channel;
  }

  /**
   * Get the voice channel ID the user is currently in, or null if not in voice.
   * @param guildId - Guild ID to look up
   * @param userId - User ID to look up
   */
  getVoiceChannelId(guildId: string, userId: string): string | null {
    const guildMap = this.voiceStates.get(guildId);
    if (!guildMap) return null;
    return guildMap.get(userId) ?? null;
  }

  /**
   * List participant user IDs currently in a specific voice channel.
   */
  listParticipantsInChannel(guildId: string, channelId: string): string[] {
    const guildMap = this.voiceStates.get(guildId);
    if (!guildMap) return [];
    const participants: string[] = [];
    for (const [userId, voiceChannelId] of guildMap.entries()) {
      if (voiceChannelId === channelId) participants.push(userId);
    }
    return participants;
  }

  /**
   * Subscribe to inbound audio for all known participants currently in a voice channel.
   * Only supported for LiveKit connections.
   */
  subscribeChannelParticipants(
    channelId: string,
    opts?: { autoResubscribe?: boolean },
  ): LiveKitReceiveSubscription[] {
    const conn = this.connections.get(channelId);
    if (!(conn instanceof LiveKitRtcConnection)) return [];
    const guildId = conn.channel.guildId;
    const participants = this.listParticipantsInChannel(guildId, channelId).filter(
      (participantId) => participantId !== this.client.user?.id,
    );
    return participants.map((participantId) => conn.subscribeParticipantAudio(participantId, opts));
  }

  private handleVoiceStateUpdate(data: GatewayVoiceStateUpdateDispatchData): void {
    const guildId = data.guild_id ?? '';
    if (!guildId) return;
    this.client.emit?.(
      'debug',
      `[VoiceManager] VoiceStateUpdate guild=${guildId} user=${data.user_id} channel=${data.channel_id ?? 'null'} (bot=${this.client.user?.id})`,
    );
    let guildMap = this.voiceStates.get(guildId);
    if (!guildMap) {
      guildMap = new Map();
      this.voiceStates.set(guildId, guildMap);
    }
    guildMap.set(data.user_id, data.channel_id);

    const channelKey = data.channel_id ?? guildId;
    const pendingByChannel = this.pending.get(channelKey);
    const pendingByGuild = this.pending.get(guildId);
    const pending = pendingByChannel ?? pendingByGuild;
    const isBot = String(data.user_id) === String(this.client.user?.id);
    if (isBot && data.connection_id) {
      this.storeConnectionId(channelKey, data.connection_id);
    }
    if (isBot) {
      if (data.channel_id) {
        // One connection per channel: drop stale entries for channels we left via a move.
        for (const [cid, state] of this.selfStates) {
          if (
            cid !== data.channel_id &&
            state.guild_id === data.guild_id &&
            state.connection_id &&
            state.connection_id === data.connection_id
          ) {
            this.selfStates.delete(cid);
          }
        }
        this.selfStates.set(data.channel_id, data);
      } else if (data.connection_id) {
        for (const [cid, state] of this.selfStates) {
          if (state.connection_id === data.connection_id) this.selfStates.delete(cid);
        }
      }
    }
    if (pending && isBot) {
      this.client.emit?.(
        'debug',
        `[VoiceManager] VoiceStateUpdate for bot - completing pending channel ${channelKey}`,
      );
      pending.state = data;
      this.tryCompletePending(pendingByChannel ? channelKey : guildId, pending);
    }
  }

  private handleVoiceServerUpdate(data: GatewayVoiceServerUpdateDispatchData): void {
    const guildId = data.guild_id;
    const grantChannelId = data.channel_id;

    let pending: PendingVoiceJoin | undefined;
    if (grantChannelId) pending = this.pending.get(grantChannelId);
    if (!pending && guildId) pending = this.pending.get(guildId);
    if (!pending && guildId) {
      for (const [, p] of this.pending) {
        if (p.channel?.guildId === guildId) {
          pending = p;
          break;
        }
      }
    }
    if (pending) {
      const channelKey = pending.channel?.id ?? grantChannelId ?? guildId ?? '';
      const hasToken = !!(data.token && data.token.length > 0);
      this.client.emit?.(
        'debug',
        `[VoiceManager] VoiceServerUpdate guild=${guildId ?? 'none'} channel=${channelKey} endpoint=${data.endpoint ?? 'null'} token=${hasToken ? 'yes' : 'NO'}`,
      );
      pending.server = data;
      if (pending.promotion === 'awaitingGrant') pending.promotion = 'done';
      this.tryCompletePending(channelKey, pending);
      return;
    }

    const userId = this.client.user?.id;
    if (!userId) {
      this.client.emit?.(
        'debug',
        '[VoiceManager] Client user not available. Ensure the client is logged in.',
      );
      return;
    }

    let conn: VoiceConnection | LiveKitRtcConnection | undefined;
    if (grantChannelId) conn = this.connections.get(grantChannelId);
    if (!conn && guildId) {
      for (const [, c] of this.connections) {
        if (c?.channel?.guildId === guildId) {
          conn = c;
          break;
        }
      }
    }
    if (!conn) return;

    if (!data.endpoint || !data.token) {
      this.client.emit?.(
        'debug',
        `[VoiceManager] Voice server endpoint null for guild ${guildId ?? 'none'}; disconnecting`,
      );
      conn.destroy();
      this.connections.delete(conn.channel.id);
      return;
    }

    if (!isLiveKitEndpoint(data.endpoint, data.token)) return;

    if (conn instanceof LiveKitRtcConnection && conn.isSameServer(data.endpoint, data.token)) {
      return;
    }

    const channel = conn.channel;
    this.client.emit?.(
      'debug',
      `[VoiceManager] Voice server migration for guild ${guildId ?? 'none'} channel ${channel.id}; reconnecting`,
    );
    conn.destroy();
    this.connections.delete(channel.id);
    this.connectionIds.delete(channel.id);
    this.storeConnectionId(channel.id, data.connection_id);

    const ConnClass = LiveKitRtcConnection;
    const newConn = new ConnClass(this.client, channel, userId);
    this.registerConnection(channel.id, newConn);
    this.emit('connectionMigrate', conn, newConn);

    const state: GatewayVoiceStateUpdateDispatchData = {
      guild_id: guildId,
      channel_id: channel.id,
      user_id: userId,
      session_id: '',
      mute: false,
      deaf: false,
      self_mute: false,
      self_deaf: false,
    };

    newConn.connect(data, state).catch((e) => {
      this.connections.delete(channel.id);
      newConn.emit('error', e instanceof Error ? e : new Error(String(e)));
    });
  }

  private handleVoiceStateAck(data: GatewayVoiceStateAckDispatchData): void {
    if (!data.mutation_id) return;

    let pendingKey: string | undefined;
    let pending: PendingVoiceJoin | undefined;
    for (const [key, p] of this.pending) {
      if (p.mutationId === data.mutation_id) {
        pendingKey = key;
        pending = p;
        break;
      }
    }
    if (!pending || pendingKey === undefined) return;

    if (data.connection_id) {
      this.storeConnectionId(pending.channel.id, data.connection_id);
    }

    const rejected =
      data.status === 'rejected' ||
      (typeof data.error_code === 'string' && data.error_code.length > 0);
    if (!rejected) return;

    this.pending.delete(pendingKey);
    if (pending.retryTimer) clearTimeout(pending.retryTimer);
    if (pending.connection && this.connections.get(pending.channel.id) === pending.connection) {
      this.connections.delete(pending.channel.id);
      this.connectionIds.delete(pending.channel.id);
      pending.connection.destroy();
    }
    pending.reject(voiceAckRejectionError(data));
  }

  private sendVoiceStateUpdate(data: GatewayVoiceStateUpdateData): void {
    this.client.sendToGateway(this.shardId, {
      op: GatewayOpcodes.VoiceStateUpdate,
      d: data,
    });
  }

  private storeConnectionId(channelId: string, connectionId: string | null | undefined): void {
    const id = connectionId != null ? String(connectionId) : null;
    if (id) this.connectionIds.set(channelId, id);
    else this.connectionIds.delete(channelId);
  }

  private registerConnection(
    channelId: string,
    conn: VoiceConnection | LiveKitRtcConnection,
  ): void {
    const cid = conn.channel?.id ?? channelId;
    this.connections.set(cid, conn);
    const events = conn as import('events').EventEmitter;
    events.once('disconnect', () => {
      if (this.connections.get(cid) !== conn) return;
      this.connections.delete(cid);
      this.connectionIds.delete(cid);
    });
    events.on('requestVoiceStateSync', (p: { self_stream?: boolean; self_video?: boolean }) => {
      this.updateVoiceState(cid, p);
    });
  }

  private tryCompletePending(channelId: string, pending: PendingVoiceJoin): void {
    if (!pending?.server) return;
    if (pending.connection) return;

    // Peer-to-peer grants have no media-server endpoint/token. This SDK only
    // speaks LiveKit (and legacy UDP), so fail fast instead of timing out.
    if (
      pending.server.p2p === true ||
      (!pending.server.endpoint && !pending.server.token && pending.server.ice_servers)
    ) {
      if (this.pending.get(channelId) === pending) this.pending.delete(channelId);
      pending.reject(
        new Error(
          'Peer-to-peer voice (rtc_p2p) is not supported by @fluxerjs/voice. ' +
            'Use a LiveKit-backed voice channel (disable P2P for the channel or instance).',
        ),
      );
      return;
    }

    if (pending.speaker && pending.promotion !== 'done') {
      this.promoteBeforeConnect(channelId, pending);
      return;
    }

    const useLiveKit = isLiveKitEndpoint(pending.server.endpoint, pending.server.token);
    const hasState = !!pending.state;

    if (!useLiveKit && !hasState) return;
    if (useLiveKit && !hasState) {
      this.client.emit?.(
        'debug',
        `[VoiceManager] Proceeding with VoiceServerUpdate only (LiveKit does not require VoiceStateUpdate)`,
      );
    }

    const userId = this.client.user?.id;
    if (!userId) {
      this.client.emit?.(
        'debug',
        '[VoiceManager] Client user not available. Ensure the client is logged in.',
      );
      return;
    }

    const guildId = pending.channel?.guildId ?? '';
    const state: GatewayVoiceStateUpdateDispatchData = pending.state ?? {
      guild_id: guildId,
      channel_id: pending.channel.id,
      user_id: userId,
      session_id: '',
      mute: false,
      deaf: false,
      self_mute: false,
      self_deaf: false,
    };

    this.storeConnectionId(
      channelId,
      pending.server.connection_id ?? (state as { connection_id?: string }).connection_id,
    );
    const ConnClass = useLiveKit ? LiveKitRtcConnection : VoiceConnection;
    const conn = new ConnClass(this.client, pending.channel, userId);
    pending.connection = conn;
    this.registerConnection(channelId, conn);
    conn.connect(pending.server, state).then(
      () => {
        if (this.pending.get(channelId) !== pending) {
          if (this.connections.get(channelId) === conn) {
            this.connections.delete(channelId);
            this.connectionIds.delete(channelId);
            conn.destroy();
          }
          return;
        }
        this.pending.delete(channelId);
        pending.resolve(conn);
      },
      (e) => {
        if (this.connections.get(channelId) === conn) {
          this.connections.delete(channelId);
          this.connectionIds.delete(channelId);
          conn.destroy();
        }
        if (this.pending.get(channelId) !== pending) return;
        this.pending.delete(channelId);
        pending.reject(e);
      },
    );
  }

  /**
   * Stage speaker join: promote to speaker before connecting. Fluxer then sends a grant for the
   * main room (an unconnected or audience-room connection always gets a new one); we wait briefly
   * for it and otherwise connect with the grant we already have.
   */
  private promoteBeforeConnect(channelId: string, pending: PendingVoiceJoin): void {
    if (pending.promotion) return;
    const channel = pending.channel;
    if (!(channel instanceof StageChannel)) {
      pending.promotion = 'done';
      this.tryCompletePending(channelId, pending);
      return;
    }
    pending.promotion = 'requested';
    this.client.emit?.('debug', `[VoiceManager] Promoting to stage speaker in ${channel.id}`);
    const grantBefore = pending.server;
    channel.setSuppressed(false).then(
      () => {
        if (this.pending.get(channelId) !== pending) return;
        if (pending.server !== grantBefore) {
          // The main-room grant already arrived while the request was in flight.
          pending.promotion = 'done';
          this.tryCompletePending(channelId, pending);
          return;
        }
        pending.promotion = 'awaitingGrant';
        setTimeout(() => {
          if (this.pending.get(channelId) !== pending || pending.promotion !== 'awaitingGrant') {
            return;
          }
          pending.promotion = 'done';
          this.tryCompletePending(channelId, pending);
        }, SPEAKER_GRANT_WAIT_MS);
      },
      (err: unknown) => {
        if (this.pending.get(channelId) !== pending) return;
        this.pending.delete(channelId);
        const reason = err instanceof Error ? err.message : String(err);
        // Leave the stage we were placed in so we don't linger in the audience.
        const connectionId = pending.server?.connection_id ?? undefined;
        if (connectionId) {
          this.sendVoiceStateUpdate({
            guild_id: channel.guildId,
            channel_id: null,
            connection_id: connectionId,
            self_mute: false,
            self_deaf: false,
          });
        }
        pending.reject(
          new Error(
            `Could not become a stage speaker (needs Mute Members in the stage): ${reason}`,
          ),
        );
      },
    );
  }

  /**
   * Join a voice channel. Resolves when the connection is ready.
   * Supports multiple connections per guild (Fluxer multi-channel).
   *
   * Stage channels: the bot joins the audience (listen only) unless `options.speaker` is set.
   * Queued stage joins (`VOICE_JOIN_QUEUED`) are resent automatically.
   * @param channel - The voice or stage channel to join
   * @param options - Join options (stage speaker)
   * @returns The voice connection (LiveKitRtcConnection when Fluxer uses LiveKit)
   */
  async join(
    channel: VoiceChannel,
    options: VoiceJoinOptions = {},
  ): Promise<VoiceConnection | LiveKitRtcConnection> {
    if (this.client.instance.discovery?.features.voice_enabled === false) {
      throw new Error(
        'Voice is disabled on this Fluxer instance (features.voice_enabled is false). ' +
          'Enable voice on the instance before joining a voice channel.',
      );
    }
    const guildId = channel.guildId;
    if (!guildId) {
      throw new Error('Voice channel is missing guildId');
    }
    const channelId = channel.id;
    const existing = this.connections.get(channelId);
    if (existing) {
      const isReusable = existing instanceof LiveKitRtcConnection ? existing.isConnected() : true;
      if (isReusable) {
        if (options.speaker && channel instanceof StageChannel) {
          await this.setStageSpeaker(channelId, true);
        }
        return existing;
      }
      existing.destroy();
      this.connections.delete(channelId);
    }
    return new Promise((resolve, reject) => {
      this.client.emit?.(
        'debug',
        `[VoiceManager] Requesting voice join guild=${guildId} channel=${channelId}`,
      );
      let timeout: ReturnType<typeof setTimeout>;
      const mutationId = randomUUID();
      const onTimeout = () => {
        if (this.pending.get(channelId) === pending) {
          this.pending.delete(channelId);
          if (pending.connection && this.connections.get(channelId) === pending.connection) {
            this.connections.delete(channelId);
            this.connectionIds.delete(channelId);
            pending.connection.destroy();
          }
        }
        if (pending.retryTimer) clearTimeout(pending.retryTimer);
        pending.reject(
          new Error(
            'Voice connection timeout. Ensure the server has voice enabled and the bot has Connect permissions. ' +
              'The gateway must send VoiceServerUpdate and VoiceStateUpdate in response.',
          ),
        );
      };
      const pending: PendingVoiceJoin = {
        channel,
        mutationId,
        speaker: options.speaker === true && channel instanceof StageChannel,
        resolve: (connection: VoiceConnection | LiveKitRtcConnection) => {
          clearTimeout(timeout);
          if (pending.retryTimer) clearTimeout(pending.retryTimer);
          resolve(connection);
        },
        reject: (error: Error) => {
          clearTimeout(timeout);
          if (pending.retryTimer) clearTimeout(pending.retryTimer);
          reject(error);
        },
        refreshTimeout: () => {
          clearTimeout(timeout);
          timeout = setTimeout(onTimeout, 20_000);
        },
      };
      timeout = setTimeout(onTimeout, 20_000);
      this.pending.set(channelId, pending);
      this.sendJoin(pending);
    });
  }

  /**
   * Leave all voice channels in a guild.
   * With multi-channel support, disconnects from every channel in the guild.
   * @param guildId - Guild ID to leave
   */
  leave(guildId: string): void {
    const toLeave: {
      channelId: string;
      conn: VoiceConnection | LiveKitRtcConnection;
      connectionId: string | undefined;
    }[] = [];
    for (const [cid, c] of this.connections) {
      if (c?.channel?.guildId === guildId) {
        toLeave.push({ channelId: cid, conn: c, connectionId: this.connectionIds.get(cid) });
      }
    }
    for (const { channelId, conn } of toLeave) {
      conn.destroy();
      this.connections.delete(channelId);
      this.connectionIds.delete(channelId);
      this.selfStates.delete(channelId);
    }
    for (const { connectionId } of toLeave) {
      if (!connectionId) continue;
      this.sendVoiceStateUpdate({
        guild_id: guildId,
        channel_id: null,
        connection_id: connectionId,
        self_mute: false,
        self_deaf: false,
      });
    }
  }

  /**
   * Leave a specific voice channel by channel ID.
   * @param channelId - Channel ID to leave
   */
  leaveChannel(channelId: string): void {
    const conn = this.connections.get(channelId);
    if (!conn) return;
    const guildId = conn.channel?.guildId;
    const connectionId = this.connectionIds.get(channelId);
    conn.destroy();
    this.connections.delete(channelId);
    this.connectionIds.delete(channelId);
    this.selfStates.delete(channelId);
    if (!guildId || !connectionId) return;

    this.sendVoiceStateUpdate({
      guild_id: guildId,
      channel_id: null,
      connection_id: connectionId,
      self_mute: false,
      self_deaf: false,
    });
  }

  /**
   * Get the active voice connection for a channel or guild.
   * @param channelOrGuildId - Channel ID (primary) or guild ID (returns first connection in that guild)
   */
  getConnection(channelOrGuildId: string): VoiceConnection | LiveKitRtcConnection | undefined {
    const byChannel = this.connections.get(channelOrGuildId);
    if (byChannel) return byChannel;
    for (const [, c] of this.connections) {
      if (c?.channel?.guildId === channelOrGuildId) return c;
    }
    return undefined;
  }

  /**
   * Update voice state (e.g. self_stream, self_video) while in a channel.
   * Sends a VoiceStateUpdate to the gateway so the server and clients see the change.
   * Requires connection_id (from VoiceServerUpdate); without it, the gateway would treat
   * the update as a new join and trigger a new VoiceServerUpdate, causing connection loops.
   * @param channelId - Channel ID (connection key)
   * @param partial - Partial voice state to update (self_stream, self_video, self_mute, self_deaf)
   */
  updateVoiceState(
    channelId: string,
    partial: {
      self_stream?: boolean;
      self_video?: boolean;
      self_mute?: boolean;
      self_deaf?: boolean;
    },
  ): void {
    const conn = this.connections.get(channelId);
    if (!conn) return;

    const connectionId = this.connectionIds.get(channelId);
    const guildId = conn.channel?.guildId;
    if (!connectionId) {
      this.client.emit?.(
        'debug',
        `[VoiceManager] Skipping voice state sync: no connection_id for channel ${channelId}`,
      );
      return;
    }

    this.sendVoiceStateUpdate({
      guild_id: guildId,
      channel_id: conn.channel.id,
      connection_id: connectionId,
      self_mute: partial.self_mute ?? false,
      self_deaf: partial.self_deaf ?? false,
      self_video: partial.self_video ?? false,
      self_stream: partial.self_stream ?? false,
    });
  }
}
