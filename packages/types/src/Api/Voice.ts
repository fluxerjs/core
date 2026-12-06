import type { Snowflake } from '../Common/index.js';
import type { APIGuildMember } from './User.js';

/**
 * Voice state as returned by Fluxer (GUILD_CREATE.voice_states, VOICE_STATE_UPDATE).
 * Matches fluxer `VoiceStateResponse`.
 */
export interface APIVoiceState {
  guild_id?: Snowflake | null;
  channel_id: Snowflake | null;
  user_id: Snowflake;
  connection_id?: string | null;
  session_id?: string;
  member?: APIGuildMember;
  mute: boolean;
  deaf: boolean;
  self_mute: boolean;
  self_deaf: boolean;
  /**
   * Whether the participant is suppressed. In a stage channel this means the member is in the
   * audience (see {@link StageVoiceRole}).
   */
  suppress?: boolean;
  /**
   * ISO-8601 time the participant raised a hand or was invited to speak in a stage channel,
   * null otherwise.
   */
  request_to_speak_timestamp?: string | null;
  self_video?: boolean;
  self_stream?: boolean;
  is_mobile?: boolean;
  viewer_stream_keys?: string[] | null;
  version?: number;
  /** True when the client advertised E2EE support in IDENTIFY. */
  e2ee_capable?: boolean;
  /** Whether this connection sends media peer-to-peer. Always false in a stage channel. */
  p2p?: boolean;
}

/** Minimal voice-state stub used by `@fluxerjs/voice` before a full wire payload exists. */
export type APIVoiceStateStub = Partial<APIVoiceState> &
  Pick<APIVoiceState, 'channel_id' | 'user_id'>;

/**
 * What a member can do in a stage channel, derived from `suppress` and
 * `request_to_speak_timestamp` on their voice state.
 * - `audience` — listening only
 * - `raisedHand` — in the audience with a raised hand
 * - `invited` — in the audience and invited to speak (accept to become a speaker)
 * - `speaker` — can publish audio (and video while the stage allows it)
 */
export type StageVoiceRole = 'audience' | 'raisedHand' | 'invited' | 'speaker';

/** Derive the {@link StageVoiceRole} of a voice state in a stage channel. */
export function stageVoiceRole(
  state: Pick<APIVoiceState, 'suppress' | 'request_to_speak_timestamp'>,
): StageVoiceRole {
  const raised = state.request_to_speak_timestamp != null;
  if (state.suppress === false) return raised ? 'invited' : 'speaker';
  return raised ? 'raisedHand' : 'audience';
}

/**
 * Stage instance privacy level (OpenAPI StageInstancePrivacyLevel).
 * Fluxer only supports `GuildOnly`; `Public` is refused with `STAGE_PRIVACY_LEVEL_UNSUPPORTED`.
 */
export enum StageInstancePrivacyLevel {
  /** @deprecated Not supported by Fluxer. */
  Public = 1,
  GuildOnly = 2,
}

/** A live stage in a stage channel (OpenAPI StageInstanceResponse). */
export interface APIStageInstance {
  id: Snowflake;
  guild_id: Snowflake;
  channel_id: Snowflake;
  /** Stage topic (1-120 characters). */
  topic: string;
  /** Always {@link StageInstancePrivacyLevel.GuildOnly}. */
  privacy_level: StageInstancePrivacyLevel;
  /** Always `true`. */
  discoverable_disabled: boolean;
  /** Always null. */
  guild_scheduled_event_id: Snowflake | null;
}

/** POST /stage-instances body (OpenAPI StageInstanceCreateRequest). */
export interface RESTPostStageInstanceBody {
  channel_id: Snowflake;
  /** Stage topic (1-120 characters after trimming). */
  topic: string;
  /** Must be {@link StageInstancePrivacyLevel.GuildOnly} (default). */
  privacy_level?: StageInstancePrivacyLevel;
  /** Mention everyone who can view the channel in the start message. Needs `MENTION_EVERYONE`. */
  send_start_notification?: boolean;
  /** Must be null or omitted. */
  guild_scheduled_event_id?: Snowflake | null;
}

/** PATCH /stage-instances/{channel_id} body (OpenAPI StageInstanceUpdateRequest). */
export interface RESTPatchStageInstanceBody {
  /** New topic (1-120 characters after trimming). */
  topic?: string;
  /** Must be {@link StageInstancePrivacyLevel.GuildOnly}. */
  privacy_level?: StageInstancePrivacyLevel;
}

/** PATCH /guilds/{guild_id}/voice-states/@me body (OpenAPI VoiceStateUpdateSelfRequest). */
export interface RESTPatchCurrentUserVoiceStateBody {
  channel_id: Snowflake;
  /** `true` moves to the audience; `false` becomes a speaker (needs `MUTE_MEMBERS`) or accepts an invite. */
  suppress?: boolean;
  /**
   * ISO-8601 time to raise a hand (needs `REQUEST_TO_SPEAK`, at most 7 days ahead), or null to
   * lower it / accept an invite.
   */
  request_to_speak_timestamp?: string | null;
}

/** PATCH /guilds/{guild_id}/voice-states/{user_id} body (OpenAPI VoiceStateUpdateUserRequest). */
export interface RESTPatchUserVoiceStateBody {
  channel_id: Snowflake;
  /** `false` invites the member to speak (a bot becomes a speaker at once); `true` moves them to the audience. */
  suppress?: boolean;
}

/** Speaker, audience and raised-hand counts of a stage channel. */
export interface APIStageCount {
  channel_id: Snowflake;
  listener_count: number;
  speaker_count: number;
  request_count: number;
  /** Whether speakers can share video right now. */
  video_enabled?: boolean;
}
