import type { APIStageInstance, RESTPatchStageInstanceBody } from '@fluxerjs/types';
import { Routes, StageInstancePrivacyLevel } from '@fluxerjs/types';
import { SnowflakeUtil } from '@fluxerjs/util';
import type { Client } from '../ClientCore/Client.js';
import { auditReasonHeaders } from '../Helpers/AuditReason.js';
import { Base } from './Base.js';
import type { StageChannel } from './Channel/Guild.js';
import type { Guild } from './Guild/Guild.js';

/** Options for {@link StageInstance.edit}. */
export interface StageInstanceEditOptions {
  /** New topic (1-120 characters after trimming). Posts a `StageTopic` system message. */
  topic?: string;
  reason?: string;
}

/** Options for {@link StageInstance.delete}. */
export interface StageInstanceDeleteOptions {
  /**
   * Also disconnect everyone from the stage (needs `MOVE_MEMBERS`). By default speakers move to
   * the audience and everyone stays connected.
   */
  disconnectAll?: boolean;
  reason?: string;
}

/**
 * A live stage in a stage channel. A stage channel has at most one instance, and the stage is live
 * while it has one. Starting, editing and ending a stage needs a stage moderator
 * (`MANAGE_CHANNELS`, `MUTE_MEMBERS` and `MOVE_MEMBERS` in the channel, or `ADMINISTRATOR`).
 */
export class StageInstance extends Base {
  readonly client: Client;
  readonly id: string;
  readonly guildId: string;
  readonly channelId: string;
  topic: string;
  /** Always {@link StageInstancePrivacyLevel.GuildOnly} on Fluxer. */
  privacyLevel: StageInstancePrivacyLevel;
  /** Always `true` on Fluxer. */
  discoverableDisabled: boolean;
  /** Always null on Fluxer. */
  guildScheduledEventId: string | null;

  constructor(client: Client, data: APIStageInstance) {
    super();
    this.client = client;
    this.id = data.id;
    this.guildId = data.guild_id;
    this.channelId = data.channel_id;
    this.topic = data.topic;
    this.privacyLevel = data.privacy_level ?? StageInstancePrivacyLevel.GuildOnly;
    this.discoverableDisabled = data.discoverable_disabled ?? true;
    this.guildScheduledEventId = data.guild_scheduled_event_id ?? null;
  }

  /** @internal Patch in place from a newer payload. */
  _patch(data: Partial<APIStageInstance>): void {
    if (data.topic !== undefined) this.topic = data.topic;
    if (data.privacy_level !== undefined) this.privacyLevel = data.privacy_level;
    if (data.discoverable_disabled !== undefined) {
      this.discoverableDisabled = data.discoverable_disabled;
    }
    if (data.guild_scheduled_event_id !== undefined) {
      this.guildScheduledEventId = data.guild_scheduled_event_id ?? null;
    }
  }

  get guild(): Guild | null {
    return this.client.guilds.get(this.guildId) ?? null;
  }

  get channel(): StageChannel | null {
    const channel = this.client.channels.get(this.channelId);
    return channel?.isStage() ? channel : null;
  }

  /** Unix timestamp (ms) when the stage started, from its snowflake ID. */
  get createdTimestamp(): number {
    return SnowflakeUtil.timestampFromSnowflake(this.id);
  }

  get createdAt(): Date {
    return SnowflakeUtil.dateFromSnowflake(this.id);
  }

  /**
   * Change the live stage. Needs a stage moderator.
   * Fires `STAGE_INSTANCE_UPDATE`.
   */
  async edit(options: StageInstanceEditOptions): Promise<this> {
    const body: RESTPatchStageInstanceBody = {};
    if (options.topic !== undefined) body.topic = options.topic;
    const data = await this.client.rest.patch<APIStageInstance>(
      Routes.stageInstance(this.channelId),
      { body, auth: true, ...auditReasonHeaders(options.reason) },
    );
    this._patch(data);
    return this;
  }

  /** Change the stage topic. Shorthand for {@link edit}. */
  async setTopic(topic: string, reason?: string): Promise<this> {
    return this.edit({ topic, reason });
  }

  /**
   * End the stage. Needs a stage moderator. Speakers move to the audience, raised hands are
   * lowered, and everyone stays connected unless `disconnectAll` is set.
   */
  async delete(options: StageInstanceDeleteOptions = {}): Promise<void> {
    const route =
      Routes.stageInstance(this.channelId) + (options.disconnectAll ? '?disconnect_all=true' : '');
    await this.client.rest.delete(route, { auth: true, ...auditReasonHeaders(options.reason) });
  }

  toJSON(): APIStageInstance {
    return {
      id: this.id,
      guild_id: this.guildId,
      channel_id: this.channelId,
      topic: this.topic,
      privacy_level: this.privacyLevel,
      discoverable_disabled: this.discoverableDisabled,
      guild_scheduled_event_id: this.guildScheduledEventId,
    };
  }
}
