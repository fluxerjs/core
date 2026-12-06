import { Client, ClientUser, Events, StageChannel } from '@fluxerjs/core';
import { ChannelType, GatewayOpcodes } from '@fluxerjs/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiveKitRtcConnection } from './LiveKitRtcConnection.js';
import { parseParticipantUserId } from './Participant.js';
import { VoiceManager } from './VoiceManager.js';

function createClient(userId = 'bot1'): Client {
  const client = new Client();
  client.user = new ClientUser(client, {
    id: userId,
    username: 'test-bot',
    discriminator: '0000',
    global_name: null,
    avatar: null,
    avatar_color: null,
    flags: 0,
    bot: true,
  });
  return client;
}

function createStageChannel(client: Client): StageChannel {
  const channel = new StageChannel(client, {
    id: 's1',
    guild_id: 'g1',
    name: 'Stage',
    type: ChannelType.GuildStageVoice,
    parent_id: null,
  });
  client.channels.set(channel.id, channel);
  return channel;
}

function mutationIdOf(call: unknown[] | undefined): string | undefined {
  return (call?.[1] as { d?: { mutation_id?: string } } | undefined)?.d?.mutation_id;
}

function joinCalls(sendToGateway: { mock: { calls: unknown[][] } }) {
  return sendToGateway.mock.calls.filter(
    (call: unknown[]) =>
      (call[1] as { op: number; d: { channel_id: string | null } }).op ===
        GatewayOpcodes.VoiceStateUpdate &&
      (call[1] as { d: { channel_id: string | null } }).d.channel_id === 's1',
  );
}

describe('VoiceManager stages', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('resends the same join after VOICE_JOIN_QUEUED', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const client = createClient();
    const sendToGateway = vi.spyOn(client, 'sendToGateway').mockImplementation(() => {});
    vi.spyOn(LiveKitRtcConnection.prototype, 'connect').mockResolvedValue();
    const channel = createStageChannel(client);
    const vm = new VoiceManager(client);
    const queued = vi.fn();
    vm.on('stageJoinQueued', queued);

    const joining = vm.join(channel);
    expect(joinCalls(sendToGateway)).toHaveLength(1);
    const firstMutation = mutationIdOf(joinCalls(sendToGateway)[0]);
    expect(firstMutation).toEqual(expect.any(String));

    client.emit(Events.VoiceJoinQueued, { guild_id: 'g1', channel_id: 's1', retry_after_ms: 1500 });
    expect(queued).toHaveBeenCalledWith({ guildId: 'g1', channelId: 's1', retryAfterMs: 1500 });

    await vi.advanceTimersByTimeAsync(1499);
    expect(joinCalls(sendToGateway)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(joinCalls(sendToGateway)).toHaveLength(2);
    expect(mutationIdOf(joinCalls(sendToGateway)[1])).toBe(firstMutation);

    client.emit(Events.VoiceServerUpdate, {
      guild_id: 'g1',
      channel_id: 's1',
      endpoint: 'voice.example.test',
      token: 'audience',
      connection_id: 'conn-1',
      shard: 1,
    });
    await expect(joining).resolves.toBeInstanceOf(LiveKitRtcConnection);
  });

  it('keeps a queued join alive past the normal timeout', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const client = createClient();
    vi.spyOn(client, 'sendToGateway').mockImplementation(() => {});
    vi.spyOn(LiveKitRtcConnection.prototype, 'connect').mockResolvedValue();
    const channel = createStageChannel(client);
    const vm = new VoiceManager(client);

    const joining = vm.join(channel);
    let settled = false;
    joining.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await vi.advanceTimersByTimeAsync(15_000);
    client.emit(Events.VoiceJoinQueued, {
      guild_id: 'g1',
      channel_id: 's1',
      retry_after_ms: 10_000,
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(settled).toBe(false);

    client.emit(Events.VoiceServerUpdate, {
      guild_id: 'g1',
      channel_id: 's1',
      endpoint: 'voice.example.test',
      token: 'audience',
    });
    await expect(joining).resolves.toBeInstanceOf(LiveKitRtcConnection);
  });

  it('speaker join promotes before connecting and uses the main-room grant', async () => {
    const client = createClient();
    vi.spyOn(client, 'sendToGateway').mockImplementation(() => {});
    const patch = vi.spyOn(client.rest, 'patch').mockResolvedValue(undefined);
    const connect = vi.spyOn(LiveKitRtcConnection.prototype, 'connect').mockResolvedValue();
    const channel = createStageChannel(client);
    const vm = new VoiceManager(client);

    const joining = vm.join(channel, { speaker: true });
    client.emit(Events.VoiceServerUpdate, {
      guild_id: 'g1',
      channel_id: 's1',
      endpoint: 'voice.example.test',
      token: 'audience-token',
      connection_id: 'conn-1',
      shard: 2,
    });
    expect(connect).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(patch).toHaveBeenCalledOnce());
    expect(patch).toHaveBeenCalledWith('/guilds/g1/voice-states/@me', {
      body: { channel_id: 's1', suppress: false },
      auth: true,
    });

    client.emit(Events.VoiceServerUpdate, {
      guild_id: 'g1',
      channel_id: 's1',
      endpoint: 'voice.example.test',
      token: 'speaker-token',
      connection_id: 'conn-1',
      shard: null,
    });
    await joining;
    expect(connect).toHaveBeenCalledOnce();
    expect(connect.mock.calls[0]?.[0]).toMatchObject({ token: 'speaker-token' });
  });

  it('speaker join falls back to the current grant when no new grant arrives', async () => {
    vi.useFakeTimers();
    const client = createClient();
    vi.spyOn(client, 'sendToGateway').mockImplementation(() => {});
    vi.spyOn(client.rest, 'patch').mockResolvedValue(undefined);
    const connect = vi.spyOn(LiveKitRtcConnection.prototype, 'connect').mockResolvedValue();
    const channel = createStageChannel(client);
    const vm = new VoiceManager(client);

    const joining = vm.join(channel, { speaker: true });
    client.emit(Events.VoiceServerUpdate, {
      guild_id: 'g1',
      channel_id: 's1',
      endpoint: 'voice.example.test',
      token: 'main-token',
      shard: null,
    });
    await vi.advanceTimersByTimeAsync(2_999);
    expect(connect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await joining;
    expect(connect.mock.calls[0]?.[0]).toMatchObject({ token: 'main-token' });
  });

  it('speaker join rejects and leaves when promotion fails', async () => {
    const client = createClient();
    const sendToGateway = vi.spyOn(client, 'sendToGateway').mockImplementation(() => {});
    vi.spyOn(client.rest, 'patch').mockRejectedValue(new Error('Missing Permissions'));
    const connect = vi.spyOn(LiveKitRtcConnection.prototype, 'connect').mockResolvedValue();
    const channel = createStageChannel(client);
    const vm = new VoiceManager(client);

    const joining = vm.join(channel, { speaker: true });
    client.emit(Events.VoiceServerUpdate, {
      guild_id: 'g1',
      channel_id: 's1',
      endpoint: 'voice.example.test',
      token: 'audience-token',
      connection_id: 'conn-1',
    });
    await expect(joining).rejects.toThrow('Could not become a stage speaker');
    expect(connect).not.toHaveBeenCalled();
    expect(sendToGateway).toHaveBeenLastCalledWith(0, {
      op: GatewayOpcodes.VoiceStateUpdate,
      d: {
        guild_id: 'g1',
        channel_id: null,
        connection_id: 'conn-1',
        self_mute: false,
        self_deaf: false,
      },
    });
  });

  it('tracks the bot stage role from its own voice state', () => {
    const client = createClient();
    const vm = new VoiceManager(client);
    expect(vm.getStageRole('s1')).toBeNull();
    const base = {
      guild_id: 'g1',
      channel_id: 's1',
      user_id: 'bot1',
      connection_id: 'conn-1',
      mute: false,
      deaf: false,
      self_mute: false,
      self_deaf: false,
    };
    client.emit(Events.VoiceStateUpdate, { ...base, suppress: true });
    expect(vm.getStageRole('s1')).toBe('audience');
    client.emit(Events.VoiceStateUpdate, {
      ...base,
      suppress: true,
      request_to_speak_timestamp: '2026-12-06T00:00:00.000Z',
    });
    expect(vm.getStageRole('s1')).toBe('raisedHand');
    client.emit(Events.VoiceStateUpdate, { ...base, suppress: false });
    expect(vm.getStageRole('s1')).toBe('speaker');
    client.emit(Events.VoiceStateUpdate, { ...base, channel_id: null });
    expect(vm.getStageRole('s1')).toBeNull();
  });

  it('STAGE_VOICE_STATES_SYNC replaces the channel states except our own', () => {
    const client = createClient();
    const vm = new VoiceManager(client);
    client.emit(Events.VoiceStatesSync, {
      guildId: 'g1',
      voiceStates: [
        { user_id: 'bot1', channel_id: 's1' },
        { user_id: 'old', channel_id: 's1' },
        { user_id: 'elsewhere', channel_id: 'v1' },
      ],
    });
    client.emit(Events.StageVoiceStatesSync, {
      guild_id: 'g1',
      channel_id: 's1',
      voice_states: [
        {
          user_id: 'speaker',
          channel_id: 's1',
          mute: false,
          deaf: false,
          self_mute: false,
          self_deaf: false,
        },
      ],
    });
    expect(vm.listParticipantsInChannel('g1', 's1').sort()).toEqual(['bot1', 'speaker']);
    expect(vm.getVoiceChannelId('g1', 'elsewhere')).toBe('v1');
  });

  it('setStageSpeaker and setStageRequestToSpeak call the voice-state route', async () => {
    const client = createClient();
    const patch = vi.spyOn(client.rest, 'patch').mockResolvedValue(undefined);
    createStageChannel(client);
    const vm = new VoiceManager(client);

    await vm.setStageSpeaker('s1', false);
    expect(patch).toHaveBeenLastCalledWith('/guilds/g1/voice-states/@me', {
      body: { channel_id: 's1', suppress: true },
      auth: true,
    });
    await vm.setStageRequestToSpeak('s1', false);
    expect(patch).toHaveBeenLastCalledWith('/guilds/g1/voice-states/@me', {
      body: { channel_id: 's1', request_to_speak_timestamp: null },
      auth: true,
    });
    await expect(vm.setStageSpeaker('nope', true)).rejects.toThrow('not a cached stage channel');
  });
});

describe('parseParticipantUserId', () => {
  it('reads direct and relayed identities', () => {
    expect(parseParticipantUserId('user_123_abc')).toBe('123');
    expect(parseParticipantUserId('m:456')).toBe('456');
    expect(parseParticipantUserId('relay')).toBeNull();
  });
});
