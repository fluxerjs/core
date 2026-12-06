import { type APIStageInstance, ChannelType, StageInstancePrivacyLevel } from '@fluxerjs/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Channel, StageChannel, VoiceChannel } from '../../Domain/Channel/index.js';
import { Guild } from '../../Domain/Guild/Guild.js';
import { StageInstance } from '../../Domain/StageInstance.js';
import { Events } from '../../Helpers/Events.js';
import { dispatchForTest, fixtureGuild } from '../../TestKit/Fixtures.js';
import { Client } from '../Client.js';
import type { StageCountsUpdatePayload } from '../EventPayloads.js';

const GUILD_ID = '200000000000000001';
const STAGE_ID = '300000000000000013';

function stagePayload(overrides: Partial<APIStageInstance> = {}): APIStageInstance {
  return {
    id: '400000000000000001',
    guild_id: GUILD_ID,
    channel_id: STAGE_ID,
    topic: 'Monthly Q&A',
    privacy_level: StageInstancePrivacyLevel.GuildOnly,
    discoverable_disabled: true,
    guild_scheduled_event_id: null,
    ...overrides,
  };
}

function setupGuildWithStage(client: Client): { guild: Guild; stage: StageChannel } {
  const guild = new Guild(client, fixtureGuild({ id: GUILD_ID }));
  client.guilds.set(guild.id, guild);
  const stage = Channel.from(client, {
    id: STAGE_ID,
    guild_id: GUILD_ID,
    name: 'Town hall',
    type: ChannelType.GuildStageVoice,
  }) as StageChannel;
  client.channels.set(stage.id, stage);
  guild.channels.set(stage.id, stage);
  return { guild, stage };
}

describe('stage channels', () => {
  let client: Client;

  beforeEach(() => {
    client = new Client({ gatewayDeferHandlers: false });
  });

  it('type 13 builds a StageChannel that is voice-based and text-based', () => {
    const { stage } = setupGuildWithStage(client);
    expect(stage).toBeInstanceOf(StageChannel);
    expect(stage).toBeInstanceOf(VoiceChannel);
    expect(stage.isStage()).toBe(true);
    expect(stage.isVoice()).toBe(false);
    expect(stage.isVoiceBased()).toBe(true);
    expect(stage.isTextBased()).toBe(true);
    expect(stage.isGuild()).toBe(true);
  });

  it('STAGE_INSTANCE_CREATE / UPDATE / DELETE keep the guild cache and emit', async () => {
    const { guild, stage } = setupGuildWithStage(client);
    const emit = vi.spyOn(client, 'emit');

    await dispatchForTest(client, 'STAGE_INSTANCE_CREATE', stagePayload());
    const created = emit.mock.calls.find((c) => c[0] === Events.StageInstanceCreate)?.[1];
    expect(created).toBeInstanceOf(StageInstance);
    expect(guild.stageInstances.size).toBe(1);
    expect(stage.stageInstance).toBe(created);
    expect(stage.isLive).toBe(true);
    expect((created as StageInstance).channel).toBe(stage);

    await dispatchForTest(client, 'STAGE_INSTANCE_UPDATE', stagePayload({ topic: 'New topic' }));
    const update = emit.mock.calls.find((c) => c[0] === Events.StageInstanceUpdate);
    expect((update?.[1] as StageInstance | undefined)?.topic).toBe('Monthly Q&A');
    expect(update?.[2]).toBe(created);
    expect((created as StageInstance).topic).toBe('New topic');

    await dispatchForTest(client, 'STAGE_INSTANCE_DELETE', stagePayload({ topic: 'New topic' }));
    expect(emit.mock.calls.find((c) => c[0] === Events.StageInstanceDelete)?.[1]).toBe(created);
    expect(guild.stageInstances.size).toBe(0);
    expect(stage.isLive).toBe(false);
  });

  it('STAGE_COUNTS_UPDATE patches the stage channel and emits camelCase', async () => {
    const { stage } = setupGuildWithStage(client);
    const emit = vi.spyOn(client, 'emit');

    await dispatchForTest(client, 'STAGE_COUNTS_UPDATE', {
      guild_id: GUILD_ID,
      channel_id: STAGE_ID,
      listener_count: 120,
      speaker_count: 3,
      request_count: 4,
      video_enabled: true,
    });

    expect(stage.counts).toEqual({
      listenerCount: 120,
      speakerCount: 3,
      requestCount: 4,
      videoEnabled: true,
    });
    const payload = emit.mock.calls.find((c) => c[0] === Events.StageCountsUpdate)?.[1] as
      | StageCountsUpdatePayload
      | undefined;
    expect(payload).toEqual({
      guildId: GUILD_ID,
      channelId: STAGE_ID,
      listenerCount: 120,
      speakerCount: 3,
      requestCount: 4,
      videoEnabled: true,
    });
  });

  it('wire-shaped stage voice dispatches pass through', async () => {
    const emit = vi.spyOn(client, 'emit');
    const queued = { guild_id: GUILD_ID, channel_id: STAGE_ID, retry_after_ms: 800 };
    const sync = { guild_id: GUILD_ID, channel_id: STAGE_ID, voice_states: [] };
    const audience = { guild_id: GUILD_ID, channel_id: STAGE_ID, count: 0, ops: [] };

    await dispatchForTest(client, 'VOICE_JOIN_QUEUED', queued);
    await dispatchForTest(client, 'STAGE_VOICE_STATES_SYNC', sync);
    await dispatchForTest(client, 'STAGE_AUDIENCE_LIST_UPDATE', audience);

    expect(emit).toHaveBeenCalledWith(Events.VoiceJoinQueued, queued);
    expect(emit).toHaveBeenCalledWith(Events.StageVoiceStatesSync, sync);
    expect(emit).toHaveBeenCalledWith(Events.StageAudienceListUpdate, audience);
  });

  it('GUILD_CREATE caches stage_instances and stage_counts, and replaces them on resync', async () => {
    const snapshot = {
      ...fixtureGuild({ id: GUILD_ID }),
      channels: [
        { id: STAGE_ID, guild_id: GUILD_ID, name: 'Town hall', type: ChannelType.GuildStageVoice },
      ],
      stage_instances: [stagePayload()],
      stage_counts: [
        { channel_id: STAGE_ID, listener_count: 5, speaker_count: 1, request_count: 0 },
      ],
    };
    await dispatchForTest(client, 'GUILD_CREATE', snapshot);

    const guild = client.guilds.get(GUILD_ID)!;
    const stage = guild.channels.get(STAGE_ID) as StageChannel;
    expect(stage).toBeInstanceOf(StageChannel);
    expect(guild.stageInstances.size).toBe(1);
    expect(stage.stageInstance?.topic).toBe('Monthly Q&A');
    expect(stage.counts?.listenerCount).toBe(5);
    expect(stage.counts?.videoEnabled).toBeNull();

    await dispatchForTest(client, 'GUILD_SYNC', { ...snapshot, stage_instances: [] });
    expect(guild.stageInstances.size).toBe(0);
  });

  it('createStageInstance, fetchStageInstance and StageInstance mutations use the stage routes', async () => {
    const { guild, stage } = setupGuildWithStage(client);
    const post = vi.spyOn(client.rest, 'post').mockResolvedValue(stagePayload());
    const get = vi.spyOn(client.rest, 'get').mockResolvedValue(stagePayload());
    const patch = vi
      .spyOn(client.rest, 'patch')
      .mockResolvedValue(stagePayload({ topic: 'Renamed' }));
    const del = vi.spyOn(client.rest, 'delete').mockResolvedValue(undefined);

    const instance = await stage.createStageInstance({
      topic: 'Monthly Q&A',
      sendStartNotification: true,
      reason: 'event',
    });
    expect(post).toHaveBeenCalledWith('/stage-instances', {
      body: { channel_id: STAGE_ID, topic: 'Monthly Q&A', send_start_notification: true },
      auth: true,
      headers: { 'X-Audit-Log-Reason': 'event' },
    });
    expect(guild.stageInstances.get(instance.id)).toBe(instance);

    expect(await stage.fetchStageInstance()).toBe(instance);
    expect(get).toHaveBeenCalledWith(`/stage-instances/${STAGE_ID}`, { auth: true });

    await instance.setTopic('Renamed');
    expect(patch).toHaveBeenCalledWith(`/stage-instances/${STAGE_ID}`, {
      body: { topic: 'Renamed' },
      auth: true,
    });
    expect(instance.topic).toBe('Renamed');

    await instance.delete({ disconnectAll: true });
    expect(del).toHaveBeenCalledWith(`/stage-instances/${STAGE_ID}?disconnect_all=true`, {
      auth: true,
    });
  });

  it('speaker and hand helpers patch the guild voice-state routes', async () => {
    const { stage } = setupGuildWithStage(client);
    const patch = vi.spyOn(client.rest, 'patch').mockResolvedValue(undefined);

    await stage.setSuppressed(false);
    expect(patch).toHaveBeenLastCalledWith(`/guilds/${GUILD_ID}/voice-states/@me`, {
      body: { channel_id: STAGE_ID, suppress: false },
      auth: true,
    });

    await stage.inviteToSpeak({ id: 'u1' });
    expect(patch).toHaveBeenLastCalledWith(`/guilds/${GUILD_ID}/voice-states/u1`, {
      body: { channel_id: STAGE_ID, suppress: false },
      auth: true,
    });

    await stage.moveToAudience('u1');
    expect(patch).toHaveBeenLastCalledWith(`/guilds/${GUILD_ID}/voice-states/u1`, {
      body: { channel_id: STAGE_ID, suppress: true },
      auth: true,
    });

    await stage.setRequestToSpeak();
    const body = patch.mock.lastCall?.[1] as { body: { request_to_speak_timestamp: string } };
    expect(Number.isNaN(Date.parse(body.body.request_to_speak_timestamp))).toBe(false);

    await stage.setRequestToSpeak(false);
    expect(patch).toHaveBeenLastCalledWith(`/guilds/${GUILD_ID}/voice-states/@me`, {
      body: { channel_id: STAGE_ID, request_to_speak_timestamp: null },
      auth: true,
    });
  });
});
