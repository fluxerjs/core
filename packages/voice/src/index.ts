export {
  type LiveKitAudioFrame,
  type LiveKitReceiveSubscription,
  LiveKitRtcConnection,
  type LiveKitRtcConnectionEvents,
  type VideoPlayOptions,
} from './LiveKitRtcConnection.js';
export { VoiceConnection, type VoiceConnectionEvents } from './VoiceConnection.js';
export {
  buildLiveKitUrlForRtcSdk,
  defaultVoiceScheme,
  isLiveKitEndpoint,
  resolveLiveKitToken,
} from './Livekit.js';
export { parseParticipantUserId } from './Participant.js';
export {
  type VoiceJoinOptions,
  VoiceManager,
  type VoiceManagerEvents,
  type VoiceManagerOptions,
  type VoiceStateMap,
} from './VoiceManager.js';

import type { Client, StageChannel, VoiceChannel } from '@fluxerjs/core';
import type { LiveKitRtcConnection } from './LiveKitRtcConnection';
import type { VoiceConnection } from './VoiceConnection';
import { type VoiceJoinOptions, VoiceManager } from './VoiceManager.js';

/** Union of connection types (UDP voice or LiveKit). */
export type VoiceConnectionLike = VoiceConnection | LiveKitRtcConnection;

/**
 * Create a voice manager and join a voice or stage channel in one call.
 *
 * In a stage channel the bot joins the audience (listen only) unless `speaker: true` is set,
 * which needs `MUTE_MEMBERS` in the stage.
 *
 * @param client - The Fluxer client instance
 * @param channel - The voice or stage channel to join
 * @param options - `shardId` for the gateway shard to use (default 0); `speaker` for stages
 * @returns The voice connection (LiveKitRtcConnection when using LiveKit)
 */
export async function joinVoiceChannel(
  client: Client,
  channel: VoiceChannel | StageChannel,
  options?: { shardId?: number } & VoiceJoinOptions,
): Promise<VoiceConnectionLike> {
  const manager = getVoiceManager(client, options);
  return manager.join(channel, { speaker: options?.speaker });
}

const voiceManagers = new WeakMap<Client, VoiceManager>();

/**
 * Get or create the VoiceManager for this client.
 *
 * @param client - The Fluxer client instance
 * @param options - Optional options; `shardId` for the gateway shard to use (default 0)
 */
export function getVoiceManager(client: Client, options?: { shardId?: number }): VoiceManager {
  let manager = voiceManagers.get(client);
  if (!manager) {
    manager = new VoiceManager(client, options);
    voiceManagers.set(client, manager);
  }
  return manager;
}
