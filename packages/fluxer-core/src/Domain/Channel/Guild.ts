import type {
  APIChannel,
  APIInvite,
  APIStageCount,
  APIStageInstance,
  APIWebhook,
  RESTPatchCurrentUserVoiceStateBody,
  RESTPatchUserVoiceStateBody,
  RESTPostStageInstanceBody,
} from '@fluxerjs/types';
import { Routes } from '@fluxerjs/types';
import { PermissionFlags } from '@fluxerjs/util';
import type { Client } from '../../ClientCore/Client.js';
import {
  type ChannelEditOptions,
  type ChannelInviteCreateOptions,
  type ThreadParentEditOptions,
  toChannelEditBody,
  toChannelInviteBody,
  toThreadParentEditBody,
} from '../../ClientCore/SdkOptions/index.js';
import { auditReasonHeaders } from '../../Helpers/AuditReason.js';
import { Invite } from '../Invite.js';
import type { StageInstance } from '../StageInstance.js';
import { Webhook } from '../Webhook.js';
import { Channel } from './Base.js';
import { PermissionOverwriteManager } from './PermissionOverwriteManager.js';
import { cacheStageInstance } from './StageSync.js';
import { TextCapable } from './TextCapable.js';
import { threadManagerFor } from './ThreadBind.js';
import type { ThreadManager } from './ThreadManager.js';

/** A channel in a guild (text, voice, category, etc.). */
export class GuildChannel extends Channel {
  /** Guild ID this channel belongs to, or null if missing from the payload. */
  readonly guildId: string | null;
  declare name: string | null;
  /** Position in the channel list. */
  position?: number;
  /** Parent category ID, or null if none. */
  parentId: string | null;
  /** Permission overwrites for roles/members. */
  readonly permissionOverwrites: PermissionOverwriteManager;

  constructor(client: Client, data: APIChannel) {
    super(client, data);
    this.guildId = data.guild_id ?? null;
    this.name = data.name ?? null;
    this.position = data.position;
    this.parentId = data.parent_id ?? null;
    this.permissionOverwrites = new PermissionOverwriteManager(
      this,
      data.permission_overwrites ?? [],
    );
  }

  /**
   * Apply guild-channel fields in place.
   * @internal
   */
  override _patch(data: APIChannel): void {
    super._patch(data);
    if (data.name !== undefined) this.name = data.name ?? null;
    if (data.position !== undefined) this.position = data.position;
    if (data.parent_id !== undefined) this.parentId = data.parent_id ?? null;
    if (data.permission_overwrites !== undefined) {
      this.permissionOverwrites._patch(data.permission_overwrites ?? []);
    }
    this.applyEditPatch(data);
  }

  /** Create a webhook for this channel. Requires Manage Webhooks. */
  async createWebhook(options: { name: string; avatar?: string | null }): Promise<Webhook> {
    const data = await this.client.rest.post(Routes.channelWebhooks(this.id), {
      body: options,
      auth: true,
    });
    return new Webhook(this.client, data as APIWebhook);
  }

  /** Fetch all webhooks in this channel. Requires Manage Webhooks. */
  async fetchWebhooks(): Promise<Webhook[]> {
    const data = await this.client.rest.get<APIWebhook[]>(Routes.channelWebhooks(this.id));
    return data.map((w) => new Webhook(this.client, w));
  }

  /** Create an invite for this channel. Requires Create Instant Invite. */
  async createInvite(options?: ChannelInviteCreateOptions): Promise<Invite> {
    const body = options ? toChannelInviteBody(options) : {};
    const data = await this.client.rest.post(Routes.channelInvites(this.id), {
      body: Object.keys(body).length ? body : undefined,
      auth: true,
    });
    return new Invite(this.client, data as APIInvite);
  }

  /** Fetch all invites for this channel. Requires Manage Channels. */
  async fetchInvites(): Promise<Invite[]> {
    const data = await this.client.rest.get<APIInvite[]>(Routes.channelInvites(this.id));
    return data.map((i) => new Invite(this.client, i));
  }

  /** Check if the bot can send messages in this channel (cache-only; needs `members.me`). */
  override canSendMessage(): boolean {
    if (!this.guildId) return false;
    const me = this.client.guilds.get(this.guildId)?.members.me;
    if (!me) return false;
    const perms = me.permissionsIn(this);
    return perms.has(PermissionFlags.ViewChannel) && perms.has(PermissionFlags.SendMessages);
  }

  /**
   * Like {@link canSendMessage}, but hydrates `members.me` via REST when missing.
   * Returns false when the channel has no guildId.
   */
  async canSend(): Promise<boolean> {
    if (!this.guildId) return false;
    const guild = this.client.guilds.get(this.guildId);
    if (!guild) return false;
    if (!guild.members.me) {
      try {
        await guild.members.fetchMe();
      } catch {
        return false;
      }
    }
    return this.canSendMessage();
  }

  /** Edit this channel's settings. Requires Manage Channels. */
  async edit(options: ChannelEditOptions): Promise<this> {
    const data = await this.client.rest.patch<APIChannel>(Routes.channel(this.id), {
      body: toChannelEditBody(options),
      auth: true,
      ...auditReasonHeaders(options.reason),
    });
    this.name = data.name ?? this.name;
    this.parentId = data.parent_id ?? this.parentId;
    if (data.permission_overwrites !== undefined) {
      this.permissionOverwrites._patch(data.permission_overwrites);
    }
    this.applyEditPatch(data);
    return this;
  }

  protected applyEditPatch(_data: APIChannel): void {}
}

/** A text channel in a guild (supports sending messages). */
export class TextChannel extends TextCapable(GuildChannel) {
  /** Channel topic. */
  topic?: string | null;
  /** Whether this channel is marked as NSFW. */
  nsfw?: boolean;
  /** Per-channel NSFW override (`null` inherits). */
  nsfwOverride?: boolean | null;
  /** Slowmode rate limit in seconds. */
  rateLimitPerUser?: number;
  /** ID of the last message sent in this channel. */
  lastMessageId?: string | null;
  /** Content warning level. */
  contentWarningLevel?: number | null;
  /** Custom content warning text. */
  contentWarningText?: string | null;
  /** Default auto-archive duration in minutes for new threads. */
  defaultAutoArchiveDuration: number | null;
  /** Slowmode in seconds copied onto new threads. */
  defaultThreadRateLimitPerUser: number | null;

  constructor(client: Client, data: APIChannel) {
    super(client, data);
    this.topic = data.topic ?? null;
    this.nsfw = data.nsfw ?? false;
    this.nsfwOverride = data.nsfw_override ?? null;
    this.rateLimitPerUser = data.rate_limit_per_user ?? 0;
    this.lastMessageId = data.last_message_id ?? null;
    this.contentWarningLevel = data.content_warning_level ?? null;
    this.contentWarningText = data.content_warning_text ?? null;
    this.defaultAutoArchiveDuration = data.default_auto_archive_duration ?? null;
    this.defaultThreadRateLimitPerUser = data.default_thread_rate_limit_per_user ?? null;
  }

  /** Create, list, and search threads in this channel. */
  get threads(): ThreadManager {
    return threadManagerFor(this);
  }

  /**
   * Set slowmode (seconds between messages). Pass `0` to disable.
   * Requires Manage Channels. Calls {@link GuildChannel.edit} with `rateLimitPerUser`.
   */
  async setSlowmode(seconds: number): Promise<this> {
    return this.edit({ rateLimitPerUser: seconds });
  }

  protected override applyEditPatch(data: APIChannel): void {
    if ('topic' in data) this.topic = data.topic ?? null;
    if ('nsfw' in data) this.nsfw = data.nsfw ?? false;
    if ('nsfw_override' in data) this.nsfwOverride = data.nsfw_override ?? null;
    if ('rate_limit_per_user' in data) this.rateLimitPerUser = data.rate_limit_per_user ?? 0;
    if ('last_message_id' in data) this.lastMessageId = data.last_message_id ?? null;
    if ('content_warning_level' in data) {
      this.contentWarningLevel = data.content_warning_level ?? null;
    }
    if ('content_warning_text' in data) {
      this.contentWarningText = data.content_warning_text ?? null;
    }
    if ('default_auto_archive_duration' in data) {
      this.defaultAutoArchiveDuration = data.default_auto_archive_duration ?? null;
    }
    if ('default_thread_rate_limit_per_user' in data) {
      this.defaultThreadRateLimitPerUser = data.default_thread_rate_limit_per_user ?? null;
    }
  }

  /**
   * Set the auto-archive and slowmode defaults copied onto new threads.
   * Sends only those fields. The thread-parent update body does not accept a channel rename.
   */
  async editThreadDefaults(options: ThreadParentEditOptions): Promise<this> {
    const data = await this.client.rest.patch<APIChannel>(Routes.channel(this.id), {
      body: toThreadParentEditBody(options),
      auth: true,
      ...auditReasonHeaders(options.reason),
    });
    this._patch(data);
    return this;
  }
}

/**
 * A guild announcement channel (type 5).
 * Same fields and slowmode as a text channel. Published messages are copied into channels that follow it.
 */
export class AnnouncementChannel extends TextChannel {
  /**
   * Follow this announcement channel into `webhookChannelId` (a channel in a guild
   * where the bot can manage webhooks). Published messages are copied there.
   */
  async follow(webhookChannelId: string): Promise<import('@fluxerjs/types').APIFollowedChannel> {
    return this.client.rest.post<import('@fluxerjs/types').APIFollowedChannel>(
      Routes.channelFollowers(this.id),
      { body: { webhook_channel_id: webhookChannelId }, auth: true },
    );
  }

  /** Fetch follower counts for this announcement channel. */
  async fetchFollowerStats(): Promise<import('@fluxerjs/types').APIChannelFollowerStats> {
    return this.client.rest.get<import('@fluxerjs/types').APIChannelFollowerStats>(
      Routes.channelFollowerStats(this.id),
      { auth: true },
    );
  }
}

/** A category channel (container for organizing channels). */
export class CategoryChannel extends GuildChannel {}

/** A voice channel in a guild. Voice is text-capable on Fluxer. */
export class VoiceChannel extends TextCapable(GuildChannel) {
  /** Guild ID. Voice channels always belong to a guild. */
  declare readonly guildId: string;
  /** Channel topic. */
  topic?: string | null;
  /** Whether this channel is marked as NSFW. */
  nsfw?: boolean;
  /** Per-channel NSFW override (`null` inherits). */
  nsfwOverride?: boolean | null;
  /** Slowmode rate limit in seconds. */
  rateLimitPerUser?: number;
  /** ID of the last message sent in this channel. */
  lastMessageId?: string | null;
  /** Content warning level. */
  contentWarningLevel?: number | null;
  /** Custom content warning text. */
  contentWarningText?: string | null;
  /** Voice bitrate. */
  bitrate?: number | null;
  /** Maximum number of users allowed. */
  userLimit?: number | null;
  /** Max active voice connections per user. */
  voiceConnectionLimit?: number | null;
  /** RTC region override for this channel. */
  rtcRegion?: string | null;
  /** Whether voice in this channel is peer-to-peer (`rtc_p2p`). */
  rtcP2p?: boolean;

  constructor(client: Client, data: APIChannel) {
    super(client, data);
    this.topic = data.topic ?? null;
    this.nsfw = data.nsfw ?? false;
    this.nsfwOverride = data.nsfw_override ?? null;
    this.rateLimitPerUser = data.rate_limit_per_user ?? 0;
    this.lastMessageId = data.last_message_id ?? null;
    this.contentWarningLevel = data.content_warning_level ?? null;
    this.contentWarningText = data.content_warning_text ?? null;
    this.bitrate = data.bitrate ?? null;
    this.userLimit = data.user_limit ?? null;
    this.voiceConnectionLimit = data.voice_connection_limit ?? null;
    this.rtcRegion = data.rtc_region ?? null;
    this.rtcP2p = data.rtc_p2p ?? false;
  }

  /**
   * Set slowmode (seconds between messages). Pass `0` to disable.
   * Requires Manage Channels. Calls {@link GuildChannel.edit} with `rateLimitPerUser`.
   */
  async setSlowmode(seconds: number): Promise<this> {
    return this.edit({ rateLimitPerUser: seconds });
  }

  protected override applyEditPatch(data: APIChannel): void {
    if ('topic' in data) this.topic = data.topic ?? null;
    if ('nsfw' in data) this.nsfw = data.nsfw ?? false;
    if ('nsfw_override' in data) this.nsfwOverride = data.nsfw_override ?? null;
    if ('rate_limit_per_user' in data) this.rateLimitPerUser = data.rate_limit_per_user ?? 0;
    if ('last_message_id' in data) this.lastMessageId = data.last_message_id ?? null;
    if ('content_warning_level' in data) {
      this.contentWarningLevel = data.content_warning_level ?? null;
    }
    if ('content_warning_text' in data) {
      this.contentWarningText = data.content_warning_text ?? null;
    }
    if ('bitrate' in data) this.bitrate = data.bitrate ?? null;
    if ('user_limit' in data) this.userLimit = data.user_limit ?? null;
    if ('voice_connection_limit' in data) {
      this.voiceConnectionLimit = data.voice_connection_limit ?? null;
    }
    if ('rtc_region' in data) this.rtcRegion = data.rtc_region ?? null;
    if ('rtc_p2p' in data) this.rtcP2p = data.rtc_p2p ?? false;
  }
}

/** Speaker, audience and raised-hand counts of a stage channel (from `STAGE_COUNTS_UPDATE`). */
export interface StageCounts {
  listenerCount: number;
  speakerCount: number;
  requestCount: number;
  /** Whether speakers can share video right now (null when not sent). */
  videoEnabled: boolean | null;
}

/** Options for {@link StageChannel.createStageInstance}. */
export interface StageInstanceCreateOptions {
  /** Stage topic (1-120 characters after trimming). */
  topic: string;
  /** Mention everyone who can view the channel in the start message. Needs `MENTION_EVERYONE`. */
  sendStartNotification?: boolean;
  reason?: string;
}

/**
 * A stage channel (type 13): a voice channel for events where a few speakers talk to an audience.
 * It has text chat like a voice channel, and a stage is live while it has a {@link StageInstance}.
 *
 * Everyone joins in the audience. Bots with `MUTE_MEMBERS` can make themselves speakers with
 * {@link setSuppressed}`(false)`; `@fluxerjs/voice` can do it on join with `{ speaker: true }`.
 */
export class StageChannel extends VoiceChannel {
  /** Last known stage counts, or null until Fluxer sends them. */
  counts: StageCounts | null = null;

  /** The cached live stage of this channel, or null when the stage isn't live (or not cached). */
  get stageInstance(): StageInstance | null {
    const guild = this.client.guilds.get(this.guildId);
    if (!guild) return null;
    for (const instance of guild.stageInstances.values()) {
      if (instance.channelId === this.id) return instance;
    }
    return null;
  }

  /** Whether the stage is live according to the cache. */
  get isLive(): boolean {
    return this.stageInstance !== null;
  }

  /**
   * Start a stage in this channel. Needs a stage moderator (`MANAGE_CHANNELS`, `MUTE_MEMBERS` and
   * `MOVE_MEMBERS`). When the caller is connected to the stage, they become a speaker.
   */
  async createStageInstance(options: StageInstanceCreateOptions): Promise<StageInstance> {
    const body: RESTPostStageInstanceBody = { channel_id: this.id, topic: options.topic };
    if (options.sendStartNotification !== undefined) {
      body.send_start_notification = options.sendStartNotification;
    }
    const data = await this.client.rest.post<APIStageInstance>(Routes.stageInstances(), {
      body,
      auth: true,
      ...auditReasonHeaders(options.reason),
    });
    return cacheStageInstance(this.client, data);
  }

  /** Fetch the live stage of this channel. Rejects with `UNKNOWN_STAGE_INSTANCE` when not live. */
  async fetchStageInstance(): Promise<StageInstance> {
    const data = await this.client.rest.get<APIStageInstance>(Routes.stageInstance(this.id), {
      auth: true,
    });
    return cacheStageInstance(this.client, data);
  }

  /**
   * Move a member (or yourself when `user` is omitted) between the audience and the speakers.
   *
   * - Yourself, `false`: become a speaker (needs `MUTE_MEMBERS`), or accept an open invite.
   * - Yourself, `true`: move to the audience, or decline an invite.
   * - Another member, `false`: invite them to speak (a bot becomes a speaker at once). Needs `MUTE_MEMBERS`.
   * - Another member, `true`: move them to the audience and clear a raised hand or invite.
   */
  async setSuppressed(suppressed: boolean, user?: string | { id: string }): Promise<void> {
    const userId = user === undefined ? '@me' : typeof user === 'string' ? user : user.id;
    const body: RESTPatchCurrentUserVoiceStateBody | RESTPatchUserVoiceStateBody = {
      channel_id: this.id,
      suppress: suppressed,
    };
    await this.client.rest.patch(Routes.guildVoiceState(this.guildId, userId), {
      body,
      auth: true,
    });
  }

  /** Invite a member to speak (a bot becomes a speaker at once). Needs `MUTE_MEMBERS`. */
  async inviteToSpeak(user: string | { id: string }): Promise<void> {
    await this.setSuppressed(false, user);
  }

  /** Move a speaker (or yourself when `user` is omitted) to the audience. */
  async moveToAudience(user?: string | { id: string }): Promise<void> {
    await this.setSuppressed(true, user);
  }

  /**
   * Raise (`true`) or lower (`false`) your hand. Raising needs a live stage and
   * `REQUEST_TO_SPEAK`; lowering also accepts an open invite to speak.
   */
  async setRequestToSpeak(raised = true): Promise<void> {
    const body: RESTPatchCurrentUserVoiceStateBody = {
      channel_id: this.id,
      request_to_speak_timestamp: raised ? new Date().toISOString() : null,
    };
    await this.client.rest.patch(Routes.guildVoiceState(this.guildId, '@me'), {
      body,
      auth: true,
    });
  }

  /** @internal Apply a stage count object. */
  _patchCounts(data: APIStageCount): void {
    this.counts = {
      listenerCount: data.listener_count,
      speakerCount: data.speaker_count,
      requestCount: data.request_count,
      videoEnabled: data.video_enabled ?? null,
    };
  }
}

/** A link channel (redirects to an external URL). */
export class LinkChannel extends GuildChannel {
  /** External URL this channel links to. */
  url: string | null;

  constructor(client: Client, data: APIChannel) {
    super(client, data);
    this.url = data.url ?? null;
  }

  protected override applyEditPatch(data: APIChannel): void {
    if ('url' in data) this.url = data.url ?? null;
  }
}
