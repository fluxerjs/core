import type { APIStageCount, APIStageInstance } from '@fluxerjs/types';
import type { Client } from '../../ClientCore/Client.js';
import type { Guild } from '../Guild/Guild.js';
import { StageInstance } from '../StageInstance.js';

/**
 * Replace a guild's cached stage instances with a snapshot list, reusing cached
 * {@link StageInstance} objects by ID.
 */
export function syncStageInstances(guild: Guild, instances: APIStageInstance[]): void {
  const seen = new Set<string>();
  for (const data of instances) {
    seen.add(data.id);
    const existing = guild.stageInstances.get(data.id);
    if (existing) existing._patch(data);
    else guild.stageInstances.set(data.id, new StageInstance(guild.client, data));
  }
  for (const id of [...guild.stageInstances.keys()]) {
    if (!seen.has(id)) guild.stageInstances.delete(id);
  }
}

/** Apply stage count objects to the guild's cached stage channels. */
export function applyStageCounts(guild: Guild, counts: APIStageCount[]): void {
  for (const count of counts) {
    const channel = guild.channels.get(count.channel_id);
    if (channel?.isStage()) channel._patchCounts(count);
  }
}

/** @internal Cache (or patch) a stage instance on its guild and return it. */
export function cacheStageInstance(client: Client, data: APIStageInstance): StageInstance {
  const guild = client.guilds.get(data.guild_id);
  const existing = guild?.stageInstances.get(data.id);
  if (existing) {
    existing._patch(data);
    return existing;
  }
  const instance = new StageInstance(client, data);
  guild?.stageInstances.set(instance.id, instance);
  return instance;
}
