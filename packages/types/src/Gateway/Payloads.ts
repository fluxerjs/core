import type {
  APIChannel,
  APIEmoji,
  APIThreadMember,
  APIGuild,
  APIGuildAuditLogEntry,
  APIGuildMember,
  APIInvite,
  APIMessage,
  APIRole,
  APIStageCount,
  APIStageInstance,
  APISticker,
  APIUser,
  APIUserConnectionsUpdate,
  APIVoiceState,
  APIWebAuthnCredential,
  GatewayReactionMemberSnapshot,
  RelationshipType,
} from '../Api';
import type { Snowflake } from '../Common';
import type { GatewayDispatchEventName } from './Events.js';
import type { GatewayOpcodes } from './Opcodes.js';

// ─── Outgoing (client -> gateway) ────────────────────────────────────────────

/** Identify flags (Fluxer `GatewayIdentifyFlags`). Sent as `flags` on IDENTIFY. */
export const GatewayIdentifyFlags = {
  DebounceMessageReactions: 1 << 1,
  /** The client can parse thread, forum and media channels. */
  ChannelThreads: 1 << 2,
  /** The session receives the guilds the account is visiting. */
  GuildVisits: 1 << 3,
  /** The client supports stage channels (type 13). Bots always have stage support. */
  StageChannels: 1 << 4,
} as const;

/** Identify payload (opcode 2) — initial handshake. */
export interface GatewayIdentifyData {
  /** Bot or user token. */
  token: string;
  /** Client properties. */
  properties: {
    os: string;
    browser: string;
    device: string;
    /**
     * Advertise E2EE voice capability. Required to join an E2EE voice channel
     * (bots are exempt from `VOICE_E2EE_REQUIRED`, but still send this for E2EE).
     */
    e2ee_capable?: boolean;
  };
  /**
   * Legacy intents bitfield. Fluxer has no gateway intents and ignores this field.
   * Prefer {@link flags}. Do not send it on Identify.
   * @deprecated Fluxer has no gateway intents. Omit this field.
   */
  intents?: number;
  /** {@link GatewayIdentifyFlags} bitfield. */
  flags?: number;
  /** Dispatch event names to suppress for this session. */
  ignored_events?: string[];
  /** Prefer hydrating this guild first after READY. */
  initial_guild_id?: Snowflake;
  /** Shard info [shard_id, num_shards]. */
  shard?: [shardId: number, numShards: number];
  /** Initial presence. */
  presence?: GatewayPresenceUpdateData;
}

/** Resume payload (opcode 6) — reconnect with existing session. */
export interface GatewayResumeData {
  /** Bot or user token. */
  token: string;
  /** Session ID from READY. */
  session_id: string;
  /** Last received sequence number. */
  seq: number;
}

/** Custom status object (Fluxer uses this root object rather than an activities array). */
export interface GatewayCustomStatus {
  /** Status text. */
  text?: string | null;
  /** Unicode emoji name. */
  emoji_name?: string | null;
  /** Custom emoji ID. */
  emoji_id?: string | null;
}

/** Presence update payload (opcode 3) — update status/activity. */
export interface GatewayPresenceUpdateData {
  /** Unix timestamp when the client went idle (null if active). */
  since?: number | null;
  /** Activities array (for compatibility; Fluxer also supports custom_status). */
  activities?: Array<{
    name: string;
    /** Activity type integer (no closed OpenAPI enum yet). */
    type: number;
    url?: string | null;
  }>;
  /** Custom status; set text (and optionally emoji) for bots. Passable on identify and via presence update. */
  custom_status?: GatewayCustomStatus | null;
  /** Status (online, idle, dnd, invisible). */
  status: 'online' | 'idle' | 'dnd' | 'invisible';
  /** Whether the client is AFK. */
  afk?: boolean;
}

/** Voice state update payload (opcode 4) — join/leave/mute/deaf. */
export interface GatewayVoiceStateUpdateData {
  /** Guild ID. Null/omitted for private call placement. */
  guild_id?: Snowflake | null;
  /** Channel ID (null to disconnect). */
  channel_id: Snowflake | null;
  /** Whether self-muted. */
  self_mute?: boolean;
  /** Whether self-deafened. */
  self_deaf?: boolean;
  /** Whether the user has video enabled (e.g. camera). */
  self_video?: boolean;
  /** Whether the user is screen sharing / streaming. */
  self_stream?: boolean;
  /**
   * Connection ID from VoiceServerUpdate.
   * Required to update or leave a guild connection. Leaving a guild with
   * `channel_id: null` and no `connection_id` is refused (`VOICE_MISSING_CONNECTION_ID`).
   */
  connection_id?: string | null;
  /**
   * Client-generated id echoed on `VOICE_STATE_ACK`.
   * Guild placement failures are only dispatched when this is set.
   */
  mutation_id?: string;
}

/** Client request for guild member/online counts (opcode 15). */
export interface GatewayRequestGuildCountsData {
  /** Guild IDs to fetch counts for. */
  guild_ids: Snowflake[];
  /** Optional nonce for matching response. */
  nonce?: string;
}

/** Client request for per-channel member counts (opcode 16). */
export interface GatewayRequestChannelMemberCountsData {
  /** Guild ID. */
  guild_id: Snowflake;
  /** Single channel ID. */
  channel_id?: Snowflake;
  /** Multiple channel IDs. */
  channel_ids?: Snowflake[];
  /** Optional nonce for matching response. */
  nonce?: string;
}

/** One post in a Request Forum Unreads command (opcode 28). */
export interface GatewayRequestForumUnreadsThread {
  /** Thread (post) ID. */
  thread_id: Snowflake;
  /** Newest message the client has read in that post. Omit to receive `missing`. */
  ack_message_id?: Snowflake;
}

/** Client request for unread counts in one forum or media channel (opcode 28). */
export interface GatewayRequestForumUnreadsData {
  /** Guild ID. */
  guild_id: Snowflake;
  /** Forum or media channel ID. */
  channel_id: Snowflake;
  /** Posts to count, deduplicated. The gateway keeps at most 40. */
  threads: GatewayRequestForumUnreadsThread[];
}

/** Thread fields on one guild entry of a Lazy Request (opcode 14). */
export interface GatewayLazyRequestSubscription {
  /** Receive every thread event and thread message in the guild. */
  threads?: boolean;
  /** Threads whose member lists to subscribe to. The gateway keeps at most 10. */
  thread_member_lists?: Snowflake[];
}

/** Client request to update guild subscriptions (opcode 14). */
export interface GatewayLazyRequestData {
  /** Subscriptions keyed by guild ID. */
  subscriptions: Record<string, GatewayLazyRequestSubscription>;
}

/** Client request for guild members (opcode 8). */
export interface GatewayRequestGuildMembersData {
  /** Single guild ID. */
  guild_id?: Snowflake;
  /** Multiple guild IDs. */
  guild_ids?: Snowflake[];
  /** Username prefix query (empty string = all, when not using user_ids). */
  query?: string;
  /** Max members to return (0 = no limit when using user_ids). */
  limit?: number;
  /** Specific user IDs to fetch. */
  user_ids?: Snowflake[];
  /** Whether to include presences in the chunk. */
  presences?: boolean;
  /** Optional nonce echoed in GUILD_MEMBERS_CHUNK. */
  nonce?: string;
}

/** Union of all client-to-gateway payloads. */
export type GatewaySendPayload =
  | { op: GatewayOpcodes.Identify; d: GatewayIdentifyData }
  | { op: GatewayOpcodes.Resume; d: GatewayResumeData }
  | { op: GatewayOpcodes.Heartbeat; d: number | null }
  | { op: GatewayOpcodes.PresenceUpdate; d: GatewayPresenceUpdateData }
  | { op: GatewayOpcodes.VoiceStateUpdate; d: GatewayVoiceStateUpdateData }
  | {
      op: GatewayOpcodes.RequestGuildMembers;
      d: GatewayRequestGuildMembersData;
    }
  | { op: GatewayOpcodes.RequestGuildCounts; d: GatewayRequestGuildCountsData }
  | { op: GatewayOpcodes.RequestChannelMemberCounts; d: GatewayRequestChannelMemberCountsData }
  | { op: GatewayOpcodes.LazyRequest; d: GatewayLazyRequestData }
  | { op: GatewayOpcodes.RequestForumUnreads; d: GatewayRequestForumUnreadsData };

// ─── Incoming (gateway -> client) ────────────────────────────────────────────

/** Hello payload (opcode 10) — server hello with heartbeat interval. */
export interface GatewayHelloData {
  /** Milliseconds between heartbeats. */
  heartbeat_interval: number;
}

/** Unavailable guild stub in bot READY (`guilds`). Full snapshot arrives via GUILD_CREATE. */
export interface GatewayUnavailableGuild {
  id: Snowflake;
  unavailable: true;
}

/**
 * Guild snapshot in READY / GUILD_CREATE.
 * Bots typically receive {@link GatewayUnavailableGuild} stubs in READY.
 * Fluxer nests full metadata under `properties`; flat guild objects are also accepted.
 */
export type GatewayGuildSnapshot =
  | GatewayUnavailableGuild
  | (APIGuild & {
      unavailable?: boolean;
      channels?: APIChannel[];
      roles?: APIRole[];
      members?: APIGuildMember[];
      emojis?: APIEmoji[];
      stickers?: APISticker[];
      voice_states?: APIVoiceState[];
      member_count?: number;
      online_count?: number;
      joined_at?: string;
      /** Active threads this session can see. Absent when the session cannot view threads. */
      threads?: APIChannel[];
      /** Live stages in channels this session can view (stage-capable sessions and bots). */
      stage_instances?: APIStageInstance[];
      /** Counts of stage channels with a live stage or an audience. */
      stage_counts?: APIStageCount[];
    })
  | {
      id: Snowflake;
      properties: APIGuild;
      unavailable?: boolean;
      channels?: APIChannel[];
      roles?: APIRole[];
      members?: APIGuildMember[];
      emojis?: APIEmoji[];
      stickers?: APISticker[];
      voice_states?: APIVoiceState[];
      member_count?: number;
      online_count?: number;
      joined_at?: string;
      /** Active threads this session can see. Absent when the session cannot view threads. */
      threads?: APIChannel[];
      /** Live stages in channels this session can view (stage-capable sessions and bots). */
      stage_instances?: APIStageInstance[];
      /** Counts of stage channels with a live stage or an audience. */
      stage_counts?: APIStageCount[];
    };

/** READY dispatch (op 0, t = READY) — initial connection established. */
export interface GatewayReadyDispatchData {
  /** Current user object. */
  user: APIUser;
  /**
   * Guilds for this session.
   * Bots receive unavailable stubs (`{ id, unavailable: true }`); full snapshots arrive via later
   * `GUILD_CREATE` dispatches. User clients may receive fuller guild objects inline.
   * @see {@link GatewayGuildSnapshot}
   */
  guilds: GatewayGuildSnapshot[];
  /** Session ID for resuming. */
  session_id: string;
  /** Private / DM channels (user clients; usually absent for bots). */
  private_channels?: APIChannel[];
  /** Shard info [shard_id, num_shards] when sharding. */
  shard?: [number, number];
}

/** MESSAGE_CREATE dispatch — new message. */
export type GatewayMessageCreateDispatchData = APIMessage;

/** MESSAGE_UPDATE dispatch — message edited. */
export type GatewayMessageUpdateDispatchData = APIMessage;

/** MESSAGE_DELETE dispatch — message deleted. Fluxer may include content/author_id for caching. */
export interface GatewayMessageDeleteDispatchData {
  /** Message ID. */
  id: Snowflake;
  /** Channel ID. */
  channel_id: Snowflake;
  /** Guild ID (if guild message). */
  guild_id?: Snowflake;
  /** Message content (Fluxer extension for caching). */
  content?: string | null;
  /** Author ID (Fluxer extension for caching). */
  author_id?: Snowflake | null;
}

/** MESSAGE_DELETE_BULK dispatch — multiple messages deleted. */
export interface GatewayMessageDeleteBulkDispatchData {
  /** Message IDs. */
  ids: Snowflake[];
  /** Channel ID. */
  channel_id: Snowflake;
  /** Guild ID (if guild messages). */
  guild_id?: Snowflake;
}

/** Emoji data sent with reaction events (id is null for unicode emoji). */
export interface GatewayReactionEmoji {
  /** Emoji ID (null for Unicode emoji). */
  id?: Snowflake;
  /** Emoji name (Unicode char or custom emoji name). */
  name: string;
  /** Whether the emoji is animated. */
  animated?: boolean;
}

/** MESSAGE_REACTION_ADD dispatch — reaction added. */
export interface GatewayMessageReactionAddDispatchData {
  /** Message ID. */
  message_id: Snowflake;
  /** Channel ID. */
  channel_id: Snowflake;
  /** User who added the reaction. */
  user_id: Snowflake;
  /** Guild ID (if guild message). */
  guild_id?: Snowflake;
  /** Member snapshot (if guild message). */
  member?: APIGuildMember;
  /** Emoji used. */
  emoji: GatewayReactionEmoji;
}

/** Single reaction in MESSAGE_REACTION_ADD_MANY. */
export interface GatewayMessageReactionAddManyEntry {
  /** User who added the reaction. */
  user_id: Snowflake;
  /** Emoji used. */
  emoji: GatewayReactionEmoji;
  /** Member snapshot (if guild message). */
  member?: GatewayReactionMemberSnapshot;
}

/** MESSAGE_REACTION_ADD_MANY dispatch — batch reaction adds. */
export interface GatewayMessageReactionAddManyDispatchData {
  /** Channel ID. */
  channel_id: Snowflake;
  /** Message ID. */
  message_id: Snowflake;
  /** Guild ID (if guild message). */
  guild_id?: Snowflake;
  /** Reactions added. */
  reactions: GatewayMessageReactionAddManyEntry[];
}

/** MESSAGE_REACTION_REMOVE dispatch — reaction removed. */
export interface GatewayMessageReactionRemoveDispatchData {
  /** Message ID. */
  message_id: Snowflake;
  /** Channel ID. */
  channel_id: Snowflake;
  /** User who removed the reaction. */
  user_id: Snowflake;
  /** Guild ID (if guild message). */
  guild_id?: Snowflake;
  /** Member snapshot (if guild message). */
  member?: APIGuildMember;
  /** Emoji removed. */
  emoji: GatewayReactionEmoji;
}

/** MESSAGE_REACTION_REMOVE_EMOJI dispatch — all reactions of one emoji removed. */
export interface GatewayMessageReactionRemoveEmojiDispatchData {
  /** Message ID. */
  message_id: Snowflake;
  /** Channel ID. */
  channel_id: Snowflake;
  /** Guild ID (if guild message). */
  guild_id?: Snowflake;
  /** Emoji removed. */
  emoji: GatewayReactionEmoji;
}

/** MESSAGE_REACTION_REMOVE_ALL dispatch — all reactions removed. */
export interface GatewayMessageReactionRemoveAllDispatchData {
  /** Message ID. */
  message_id: Snowflake;
  /** Channel ID. */
  channel_id: Snowflake;
  /** Guild ID (if guild message). */
  guild_id?: Snowflake;
}

/** MESSAGE_ACK dispatch — message acknowledged (read receipt). */
export interface GatewayMessageAckDispatchData {
  /** Message ID. */
  message_id: Snowflake;
  /** Channel ID. */
  channel_id: Snowflake;
}

/** GUILD_CREATE — full guild snapshot (nested `properties` or flat). */
export type GatewayGuildCreateDispatchData = GatewayGuildSnapshot;
/** GUILD_UPDATE — full guild object */
export type GatewayGuildUpdateDispatchData = APIGuild;
/** GUILD_DELETE — id, unavailable? (true = temp outage) */
export interface GatewayGuildDeleteDispatchData {
  id: Snowflake;
  unavailable?: boolean;
}

/** CHANNEL_CREATE — full channel */
export type GatewayChannelCreateDispatchData = APIChannel;
/** CHANNEL_UPDATE — full channel */
export type GatewayChannelUpdateDispatchData = APIChannel;
/** CHANNEL_UPDATE_BULK — channels[] */
export interface GatewayChannelUpdateBulkDispatchData {
  channels: APIChannel[];
}
/** CHANNEL_DELETE — full channel */
export type GatewayChannelDeleteDispatchData = APIChannel;

/** THREAD_CREATE — thread channel */
export type GatewayThreadCreateDispatchData = APIChannel;
/** THREAD_UPDATE — thread channel */
export type GatewayThreadUpdateDispatchData = APIChannel;
/**
 * THREAD_DELETE. Fluxer sends the thread id, guild, parent, and type, not the full channel.
 */
export interface GatewayThreadDeleteDispatchData {
  /** Thread ID. */
  id: Snowflake;
  /** Guild the thread belonged to. */
  guild_id: Snowflake;
  /** Parent channel ID. */
  parent_id: Snowflake;
  /** Thread channel type. */
  type: number;
}
/**
 * THREAD_LIST_SYNC — active threads for the given parent channels.
 * `channel_ids` are the parents whose thread lists were replaced.
 */
export interface GatewayThreadListSyncDispatchData {
  /** Guild these threads belong to. */
  guild_id: Snowflake;
  /** Parent channel IDs included in this sync. */
  channel_ids: Snowflake[];
  /** Active threads the current user can see. */
  threads: APIChannel[];
  /** Membership for each returned thread the current user has joined. */
  members: APIThreadMember[];
}
/** THREAD_MEMBER_UPDATE — one thread membership. */
export interface GatewayThreadMemberUpdateDispatchData extends APIThreadMember {
  /** Guild the thread belongs to. */
  guild_id?: Snowflake;
}
/** THREAD_MEMBERS_UPDATE — members added or removed. */
export interface GatewayThreadMembersUpdateDispatchData {
  /** Thread ID. */
  id: Snowflake;
  /** Guild the thread belongs to. */
  guild_id: Snowflake;
  /** Approximate member count after the change, capped at 50. */
  member_count: number;
  /** Members who joined. */
  added_members?: APIThreadMember[];
  /** User IDs who left. */
  removed_member_ids?: Snowflake[];
}
/** One row in THREAD_MEMBER_LIST_UPDATE. */
export interface GatewayThreadMemberListEntry {
  /** User ID. */
  user_id: Snowflake;
  /** When the user joined the thread, or null when Fluxer has none. */
  join_timestamp: string | null;
  /** Thread member flags. */
  flags: number;
  /** Guild member, or null when Fluxer has none. */
  member: APIGuildMember | null;
  /** Presence, or null when Fluxer has none. */
  presence?: { status?: string } | null;
}
/** THREAD_MEMBER_LIST_UPDATE. A subscribed thread member list was resent. */
export interface GatewayThreadMemberListUpdateDispatchData {
  /** Guild the thread belongs to. */
  guild_id: Snowflake;
  /** Thread ID. */
  thread_id: Snowflake;
  /** Members of the thread, at most 1,000. */
  members: GatewayThreadMemberListEntry[];
}
/** One post in FORUM_UNREADS. */
export interface GatewayForumUnreadEntry {
  /** Thread (post) ID. */
  thread_id: Snowflake;
  /** Unread messages after the sent ack, capped at 25. */
  count?: number;
  /** True when the request sent no ack for this post. */
  missing?: boolean;
}
/** FORUM_UNREADS. Reply to Request Forum Unreads (opcode 28). */
export interface GatewayForumUnreadsDispatchData {
  /** Guild the forum or media channel belongs to. */
  guild_id: Snowflake;
  /** Forum or media channel ID. */
  channel_id: Snowflake;
  /** One entry for each requested post the session can view. */
  threads: GatewayForumUnreadEntry[];
}
/** CHANNEL_RECIPIENT_ADD — channel_id, user (group DM) */
export interface GatewayChannelRecipientAddDispatchData {
  channel_id: Snowflake;
  user: APIUser;
}
/** CHANNEL_RECIPIENT_REMOVE — channel_id, user (group DM) */
export interface GatewayChannelRecipientRemoveDispatchData {
  channel_id: Snowflake;
  user: APIUser;
}

/** GUILD_MEMBER_ADD — member + guild_id */
export type GatewayGuildMemberAddDispatchData = APIGuildMember & { guild_id: Snowflake };
/** GUILD_MEMBER_UPDATE — guild_id, roles, user, nick?, avatar?, joined_at?, ... */
export interface GatewayGuildMemberUpdateDispatchData {
  guild_id: Snowflake;
  roles: Snowflake[];
  user: APIUser;
  nick?: string | null;
  avatar?: string | null;
  joined_at?: string;
  premium_since?: string | null;
  communication_disabled_until?: string | null;
}
/** GUILD_MEMBER_REMOVE — guild_id, user */
export interface GatewayGuildMemberRemoveDispatchData {
  guild_id: Snowflake;
  user: APIUser;
}
/** GUILD_MEMBERS_CHUNK — from request_guild_members; members[], chunk_index, chunk_count */
export interface GatewayGuildMembersChunkDispatchData {
  guild_id: Snowflake;
  members: Array<APIGuildMember & { guild_id?: Snowflake }>;
  chunk_index: number;
  chunk_count: number;
  presences?: Array<{ user: { id: Snowflake }; status?: string; activities?: unknown[] }>;
  not_found?: Snowflake[];
  nonce?: string | null;
}
/** GUILD_MEMBER_LIST_UPDATE — lazy member list; guild_id, id (list_id), member_count, online_count, groups, ops */
export interface GatewayGuildMemberListUpdateDispatchData {
  guild_id: Snowflake;
  id: string;
  member_count: number;
  online_count: number;
  groups: Array<{ id: string; count: number }>;
  ops: Array<{
    op: 'SYNC' | 'INVALIDATE' | 'INSERT' | 'UPDATE' | 'DELETE';
    range?: [number, number];
    index?: number;
    item?: GatewayGuildMemberListItem;
    items?: GatewayGuildMemberListItem[];
  }>;
}

/** Item payload used by GUILD_MEMBER_LIST_UPDATE op entries. */
export interface GatewayGuildMemberListItem {
  group?: { id: string; count?: number };
  member?: APIGuildMember & { guild_id?: Snowflake };
  user?: APIUser;
  [key: string]: unknown;
}

/** GUILD_BAN_ADD — guild_id, user, reason? */
export interface GatewayGuildBanAddDispatchData {
  guild_id: Snowflake;
  user: APIUser;
  reason?: string | null;
}
/** GUILD_BAN_REMOVE — guild_id, user */
export interface GatewayGuildBanRemoveDispatchData {
  guild_id: Snowflake;
  user: APIUser;
}

/**
 * INVITE_CREATE — invite payload from gateway.
 * May be partial; some instances send guild_id/channel_id without nested guild/channel objects.
 */
export type GatewayInviteCreateDispatchData = Partial<APIInvite> & {
  guild_id?: Snowflake;
  channel_id?: Snowflake;
};

/** INVITE_DELETE — code, channel_id, guild_id? */
export interface GatewayInviteDeleteDispatchData {
  code: string;
  channel_id: Snowflake;
  guild_id?: Snowflake;
}

/** TYPING_START — channel_id, user_id, timestamp, guild_id?, member? */
export interface GatewayTypingStartDispatchData {
  channel_id: Snowflake;
  user_id: Snowflake;
  timestamp: number;
  guild_id?: Snowflake;
  member?: APIGuildMember & { guild_id?: Snowflake };
}
/** USER_UPDATE — full current user (APIUser) */
export type GatewayUserUpdateDispatchData = APIUser;

/** GUILD_ROLE_CREATE — guild_id, role */
export interface GatewayGuildRoleCreateDispatchData {
  guild_id: Snowflake;
  role: APIRole;
}
/** GUILD_ROLE_UPDATE — guild_id, role */
export interface GatewayGuildRoleUpdateDispatchData {
  guild_id: Snowflake;
  role: APIRole;
}
/** GUILD_ROLE_DELETE — guild_id, role_id */
export interface GatewayGuildRoleDeleteDispatchData {
  guild_id: Snowflake;
  role_id: Snowflake;
}
/** GUILD_ROLE_UPDATE_BULK — guild_id, roles[] */
export interface GatewayGuildRoleUpdateBulkDispatchData {
  guild_id: Snowflake;
  roles: APIRole[];
}

/** VOICE_STATE_UPDATE — full voice state (matches APIVoiceState / VoiceStateResponse). */
export type GatewayVoiceStateUpdateDispatchData = APIVoiceState & {
  member?: APIGuildMember & { guild_id?: Snowflake };
};

/** Internal sync payload emitted from READY/GUILD_CREATE voice_states (not a gateway dispatch). */
export interface GatewayVoiceStatesSyncData {
  guildId: Snowflake;
  voiceStates: APIVoiceState[];
}

/** VOICE_SERVER_UPDATE — media grant for the requesting session. */
export interface GatewayVoiceServerUpdateDispatchData {
  /** LiveKit access token. Absent on a peer-to-peer grant. */
  token?: string;
  /**
   * Guild ID for a guild voice channel.
   * Omitted for private calls; read grant scope from this field.
   */
  guild_id?: Snowflake;
  /** Channel the grant is for. */
  channel_id?: Snowflake;
  /** LiveKit `ws://` or `wss://` URL. Absent/null on a peer-to-peer grant. */
  endpoint?: string | null;
  /** True on a peer-to-peer grant (connect to peers over WebRTC, no media server). */
  p2p?: boolean;
  /** STUN servers for peer connections (peer-to-peer grants only). */
  ice_servers?: Array<{ urls: string[] }>;
  /** Connection ID for subsequent voice state updates (Fluxer). */
  connection_id?: string | null;
  /** End-to-end encryption key when the channel is E2EE. */
  e2ee_key?: string | null;
  /** LiveKit room the grant is for (guild voice and stage channels). */
  room?: string;
  /** Audience room number in a stage, null for the main room. */
  shard?: number | null;
}

/** VOICE_JOIN_QUEUED — a stage join must be sent again after `retry_after_ms`. */
export interface GatewayVoiceJoinQueuedDispatchData {
  guild_id: Snowflake;
  channel_id: Snowflake;
  /** Milliseconds to wait before sending the same join again (add up to 250 ms of jitter). */
  retry_after_ms: number;
}

/** STAGE_INSTANCE_CREATE / STAGE_INSTANCE_UPDATE / STAGE_INSTANCE_DELETE. */
export type GatewayStageInstanceDispatchData = APIStageInstance;

/** STAGE_COUNTS_UPDATE — a stage count object with `guild_id`. */
export interface GatewayStageCountsUpdateDispatchData extends APIStageCount {
  guild_id: Snowflake;
}

/** STAGE_VOICE_STATES_SYNC — replace every voice state of the stage (except your own). */
export interface GatewayStageVoiceStatesSyncDispatchData {
  guild_id: Snowflake;
  channel_id: Snowflake;
  voice_states: APIVoiceState[];
}

/** Item of a STAGE_AUDIENCE_LIST_UPDATE range. */
export interface GatewayStageAudienceListItem {
  user_id: Snowflake;
  connection_id: string;
  /** `false` while the member has an open invite to speak. */
  suppress: boolean;
  request_to_speak_timestamp?: string;
  /** `true` for a stage moderator. */
  moderator?: boolean;
  /** Partial user; falsy fields are left out, and it is empty when the member isn't cached. */
  user: Partial<
    Pick<
      APIUser,
      'username' | 'discriminator' | 'global_name' | 'avatar' | 'avatar_color' | 'bot' | 'flags'
    >
  >;
  nick?: string;
  avatar?: string;
}

/** STAGE_AUDIENCE_LIST_UPDATE — subscribed audience list window changed. */
export interface GatewayStageAudienceListUpdateDispatchData {
  guild_id: Snowflake;
  channel_id: Snowflake;
  count: number;
  ops: Array<{
    op: 'SYNC';
    /** Inclusive `[start, end]` range the items replace. */
    range: [number, number];
    items: GatewayStageAudienceListItem[];
  }>;
}

/** VOICE_STATE_ACK — acknowledgement for a voice state mutation. */
export interface GatewayVoiceStateAckDispatchData {
  mutation_id?: string;
  runtime_epoch?: string | null;
  connection_id?: string | null;
  guild_id?: Snowflake | null;
  channel_id?: Snowflake | null;
  status?: string;
  server_version?: number;
  canonical_state?: GatewayVoiceStateUpdateDispatchData | null;
  error_code?: string;
  error_message?: string;
}

/** ENTRANCE_SOUND_PLAY — entrance sound played when a user joins voice. */
export interface GatewayEntranceSoundPlayDispatchData {
  user_id: Snowflake;
  channel_id: Snowflake;
  guild_id?: Snowflake | null;
  sound_id: Snowflake;
  hash: string;
  url: string;
  duration_ms: number;
  content_type: string;
}

/** GUILD_HEALTH_UPDATE — a connected guild became degraded or recovered. */
export interface GatewayGuildHealthUpdateDispatchData {
  guild_id: Snowflake;
  degraded: boolean;
}

/** VOICE_SIGNAL — signalling message from another peer-to-peer voice connection. */
export interface GatewayVoiceSignalDispatchData {
  guild_id?: Snowflake;
  channel_id: Snowflake;
  /** Connection ID of the sender. */
  from: string;
  user_id: Snowflake;
  /** Signalling message exactly as the sender sent it. */
  data: Record<string, unknown>;
}

/** OPERATOR_PASS_UPDATE — current user's Operator Passes/offers changed (hosted only). */
export interface GatewayOperatorPassUpdateDispatchData {
  [key: string]: unknown;
}

/** GUILD_EMOJIS_UPDATE — emoji list for a guild changed. */
export interface GatewayGuildEmojisUpdateDispatchData {
  guild_id: Snowflake;
  emojis: APIEmoji[];
}

/** GUILD_STICKERS_UPDATE — sticker list for a guild changed. */
export interface GatewayGuildStickersUpdateDispatchData {
  guild_id: Snowflake;
  stickers: APISticker[];
}

/** GUILD_AUDIT_LOG_ENTRY_CREATE — new audit log entry. */
export interface GatewayGuildAuditLogEntryCreateDispatchData extends APIGuildAuditLogEntry {
  guild_id?: Snowflake;
}

/** GUILD_COUNTS_UPDATE — member/online counts for guilds. */
export interface GatewayGuildCountEntry {
  guild_id: Snowflake;
  member_count: number;
  online_count: number;
}

export interface GatewayGuildCountsUpdateDispatchData {
  counts?: GatewayGuildCountEntry[];
}

/** CHANNEL_MEMBER_COUNTS_UPDATE — member/online counts for channels. */
export interface GatewayChannelMemberCountEntry {
  guild_id: Snowflake;
  channel_id: Snowflake;
  member_count: number;
  online_count: number;
}

export interface GatewayChannelMemberCountsUpdateDispatchData {
  counts?: GatewayChannelMemberCountEntry[];
}

/** CHANNEL_PINS_UPDATE — pins in a channel changed. */
export interface GatewayChannelPinsUpdateDispatchData {
  guild_id?: Snowflake;
  channel_id: Snowflake;
  last_pin_timestamp?: string | null;
}
/** CHANNEL_PINS_ACK — user acknowledged viewing pinned messages */
export interface GatewayChannelPinsAckDispatchData {
  channel_id: Snowflake;
  last_pin_timestamp?: string | null;
}

/** PRESENCE_UPDATE — user presence (status, activities) changed. */
export interface GatewayPresenceUpdateDispatchData {
  user: { id: Snowflake };
  guild_id?: Snowflake;
  status?: string;
  activities?: Array<{
    name: string;
    /** Activity type integer (no closed OpenAPI enum yet). */
    type: number;
    url?: string | null;
  }>;
  /** Custom status (Fluxer). */
  custom_status?: GatewayCustomStatus | null;
}

/** PRESENCE_UPDATE_BULK — multiple presence updates. */
export interface GatewayPresenceUpdateBulkDispatchData {
  presences: GatewayPresenceUpdateDispatchData[];
  guild_id?: Snowflake;
}

/** WEBHOOKS_UPDATE — webhooks in a channel were updated. */
export interface GatewayWebhooksUpdateDispatchData {
  guild_id: Snowflake;
  channel_id: Snowflake;
}

// ─── Additional gateway events (session/user-scoped) ─────────────────────────

/** RESUMED — connection resumed; typically no payload. */
export type GatewayResumedDispatchData = undefined;

/** SESSIONS_REPLACE — user's active sessions list replaced */
export interface GatewaySessionsReplaceDispatchData {
  sessions?: GatewaySession[];
}

/** USER_SETTINGS_UPDATE — user settings (theme, locale, etc.) changed */
export interface GatewayUserSettingsUpdateDispatchData {
  locale?: string;
  theme?: string;
  status?: string;
  custom_status?: GatewayCustomStatus | null;
  [key: string]: unknown;
}

/** USER_GUILD_SETTINGS_UPDATE — per-guild settings changed */
export interface GatewayUserGuildSettingsUpdateDispatchData {
  guild_id?: Snowflake;
  channel_overrides?: Array<{ channel_id: Snowflake; muted?: boolean; [key: string]: unknown }>;
  muted?: boolean;
  [key: string]: unknown;
}

/** USER_CONNECTIONS_UPDATE — linked external connections changed. */
export type GatewayUserConnectionsUpdateDispatchData = APIUserConnectionsUpdate;

/** WEBAUTHN_CREDENTIALS_UPDATE — WebAuthn credential list replaced. */
export type GatewayWebAuthnCredentialsUpdateDispatchData = APIWebAuthnCredential[];

/** USER_PINNED_DMS_UPDATE — pinned DM order changed */
export interface GatewayUserPinnedDmsUpdateDispatchData {
  pinned_channels?: Snowflake[];
  [key: string]: unknown;
}

/** USER_NOTE_UPDATE — note on another user changed */
export interface GatewayUserNoteUpdateDispatchData {
  id: Snowflake;
  note?: string | null;
}

/** RECENT_MENTION_DELETE — recent mention cleared */
export interface GatewayRecentMentionDeleteDispatchData {
  id?: Snowflake;
  channel_id?: Snowflake;
  guild_id?: Snowflake;
  [key: string]: unknown;
}

/** SAVED_MESSAGE_CREATE — message saved (bookmarked) */
export type GatewaySavedMessageCreateDispatchData = APIMessage;

/** SAVED_MESSAGE_DELETE — saved message unsaved */
export interface GatewaySavedMessageDeleteDispatchData {
  id: Snowflake;
}

/** AUTH_SESSION_CHANGE — login/logout on another client */
export interface GatewayAuthSessionChangeDispatchData {
  session_id?: string;
  kind?: 'login' | 'logout' | 'update' | string;
  [key: string]: unknown;
}

/** PASSIVE_UPDATES — lazy-loaded entity updates */
export interface GatewayPassiveUpdatesDispatchData {
  guild_id?: Snowflake;
  [key: string]: unknown;
}

/** GUILD_SYNC — guild sync state (passive/lazy) */
export interface GatewayGuildSyncDispatchData {
  id?: Snowflake;
  guild_id?: Snowflake;
  [key: string]: unknown;
}

/** RELATIONSHIP_ADD — relationship (friend, block) added */
export interface GatewayRelationshipAddDispatchData {
  id: Snowflake;
  type: RelationshipType;
}

/** RELATIONSHIP_UPDATE — relationship updated */
export interface GatewayRelationshipUpdateDispatchData {
  id: Snowflake;
  type: RelationshipType;
}

/** RELATIONSHIP_REMOVE — relationship removed */
export interface GatewayRelationshipRemoveDispatchData {
  id: Snowflake;
}

/** CALL_CREATE — call created */
export interface GatewayCallCreateDispatchData {
  id: Snowflake;
  channel_id: Snowflake;
  [key: string]: unknown;
}

/** CALL_UPDATE — call updated */
export interface GatewayCallUpdateDispatchData {
  id: Snowflake;
  channel_id: Snowflake;
  [key: string]: unknown;
}

/** CALL_DELETE — call ended */
export interface GatewayCallDeleteDispatchData {
  id: Snowflake;
  channel_id: Snowflake;
}

/** FAVORITE_MEME_CREATE — favorite meme/media added */
export type GatewayFavoriteMemeCreateDispatchData = GatewayFavoriteMemePayload;

/** FAVORITE_MEME_UPDATE — favorite meme/media updated */
export type GatewayFavoriteMemeUpdateDispatchData = GatewayFavoriteMemePayload;

/** FAVORITE_MEME_DELETE — favorite meme/media removed */
export type GatewayFavoriteMemeDeleteDispatchData = GatewayFavoriteMemePayload;

/** Active session object used by SESSIONS_REPLACE. */
export interface GatewaySession {
  session_id?: string;
  status?: string;
  activities?: Array<{ name?: string; type?: number; [key: string]: unknown }>;
  client_info?: {
    os?: string;
    client?: string;
    version?: number;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/** Shared favorite meme/media payload shape. */
export interface GatewayFavoriteMemePayload {
  id?: Snowflake;
  user_id?: Snowflake;
  name?: string;
  url?: string;
  [key: string]: unknown;
}

export interface GatewayReceivePayload<T = unknown> {
  op: GatewayOpcodes;
  d?: T;
  s?: number;
  t?: GatewayDispatchEventName;
}
