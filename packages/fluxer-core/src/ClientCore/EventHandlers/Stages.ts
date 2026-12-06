import type {
  GatewayStageCountsUpdateDispatchData,
  GatewayStageInstanceDispatchData,
} from '@fluxerjs/types';
import { cacheStageInstance } from '../../Domain/Channel/StageSync.js';
import { StageInstance } from '../../Domain/StageInstance.js';
import { Events } from '../../Helpers/Events.js';
import type { StageCountsUpdatePayload } from '../EventPayloads.js';
import { type HandlerMap, pass } from './Types.js';

export const stageHandlers: HandlerMap = {
  STAGE_INSTANCE_CREATE(client, d) {
    const instance = cacheStageInstance(client, d as GatewayStageInstanceDispatchData);
    client.emit(Events.StageInstanceCreate, instance);
  },

  STAGE_INSTANCE_UPDATE(client, d) {
    const data = d as GatewayStageInstanceDispatchData;
    const cached = client.guilds.get(data.guild_id)?.stageInstances.get(data.id);
    const old = cached ? new StageInstance(client, cached.toJSON()) : null;
    const instance = cacheStageInstance(client, data);
    client.emit(Events.StageInstanceUpdate, old, instance);
  },

  STAGE_INSTANCE_DELETE(client, d) {
    const data = d as GatewayStageInstanceDispatchData;
    const guild = client.guilds.get(data.guild_id);
    const instance = guild?.stageInstances.get(data.id) ?? new StageInstance(client, data);
    instance._patch(data);
    guild?.stageInstances.delete(data.id);
    client.emit(Events.StageInstanceDelete, instance);
  },

  STAGE_COUNTS_UPDATE(client, d) {
    const data = d as GatewayStageCountsUpdateDispatchData;
    const channel = client.channels.get(data.channel_id);
    if (channel?.isStage()) channel._patchCounts(data);
    const payload: StageCountsUpdatePayload = {
      guildId: data.guild_id,
      channelId: data.channel_id,
      listenerCount: data.listener_count,
      speakerCount: data.speaker_count,
      requestCount: data.request_count,
      videoEnabled: data.video_enabled ?? null,
    };
    client.emit(Events.StageCountsUpdate, payload);
  },
  STAGE_VOICE_STATES_SYNC: pass(Events.StageVoiceStatesSync),
  STAGE_AUDIENCE_LIST_UPDATE: pass(Events.StageAudienceListUpdate),
  VOICE_JOIN_QUEUED: pass(Events.VoiceJoinQueued),
};
