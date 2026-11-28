import { Routes } from '@fluxerjs/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Role } from '../Domain/Guild/Role.js';
import { Message } from '../Domain/Message/index.js';
import {
  createTestClient,
  fixtureGuild,
  fixtureMessage,
  fixtureRole,
  fixtureTextChannel,
} from '../TestKit/Fixtures.js';
import { Client } from './Client.js';

/**
 * Contract tests for the resolve/fetch hardening shared by all managers:
 * never return undefined/partial, normalize IDs, dedupe concurrent fetches,
 * and never let partial `_patch` payloads clobber known fields.
 */
describe('manager resolve/fetch contracts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('guilds.resolve hydrates a metadata-only guild (channels + roles)', async () => {
    const client = new Client();
    const guildData = fixtureGuild();
    const get = vi.spyOn(client.rest, 'get').mockImplementation(async (route: string) => {
      if (route === Routes.guild(guildData.id)) return guildData;
      if (route === Routes.guildChannels(guildData.id)) return [fixtureTextChannel()];
      if (route === Routes.guildRoles(guildData.id)) return [fixtureRole()];
      throw new Error(`unexpected route ${route}`);
    });
    const guild = await client.guilds.resolve(guildData.id);
    expect(guild.partial).toBe(false);
    expect(guild.channels.size).toBe(1);
    expect(guild.roles.size).toBe(1);
    expect(get).toHaveBeenCalledTimes(3);
    // Second resolve is a complete cache hit.
    await expect(client.guilds.resolve(guildData.id)).resolves.toBe(guild);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('guilds.resolve accepts safe numeric IDs and rejects unsafe ones', async () => {
    const client = new Client();
    const small = fixtureGuild({ id: '12345' });
    vi.spyOn(client.rest, 'get').mockImplementation(async (route: string) =>
      route === Routes.guild('12345') ? small : [],
    );
    await expect(client.guilds.resolve(12345 as unknown as string)).resolves.toMatchObject({
      id: '12345',
    });
    await expect(
      client.guilds.resolve(Number('200000000000000001') as unknown as string),
    ).rejects.toThrow(/unsafe numeric ID/);
  });

  it('guilds.resolve dedupes concurrent fetches', async () => {
    const client = new Client();
    const guildData = fixtureGuild();
    const get = vi.spyOn(client.rest, 'get').mockImplementation(async (route: string) => {
      if (route === Routes.guild(guildData.id)) return guildData;
      return [];
    });
    const [a, b] = await Promise.all([
      client.guilds.resolve(guildData.id),
      client.guilds.resolve(guildData.id),
    ]);
    expect(a).toBe(b);
    expect(get.mock.calls.filter(([r]) => r === Routes.guild(guildData.id))).toHaveLength(1);
  });

  it('rejects empty IDs and invalid payloads instead of returning undefined', async () => {
    const client = new Client();
    await expect(client.guilds.resolve('')).rejects.toThrow(TypeError);
    await expect(client.channels.resolve('undefined')).rejects.toThrow(TypeError);
    vi.spyOn(client.rest, 'get').mockResolvedValue(undefined);
    await expect(client.guilds.fetch('123')).rejects.toThrow(/invalid API payload/);
    await expect(client.channels.fetch('123')).rejects.toThrow();
  });

  it('channels.resolve hydrates a partial cached channel in place', async () => {
    const client = createTestClient();
    const partialData = { id: '300000000000000001', type: 0, name: 'general' };
    const { Channel } = await import('../Domain/Channel/index.js');
    const stub = Channel.fromOrCreate(client, partialData as never);
    client.channels.set(stub.id, stub);
    expect(stub.partial).toBe(true);
    vi.spyOn(client.rest, 'get').mockResolvedValue(fixtureTextChannel({ topic: 'hydrated' }));
    const channel = await client.channels.resolve(stub.id);
    expect(channel).toBe(stub);
    expect(channel.partial).toBe(false);
  });

  it('messages.get re-patches structures from newer raw cache data', async () => {
    const client = createTestClient();
    const data = fixtureMessage({ content: 'before' });
    vi.spyOn(client.rest, 'get').mockResolvedValue(data);
    const { MessageManager } = await import('./MessageManager.js');
    const manager = new MessageManager(client, data.channel_id);
    const fetched = await manager.fetch(data.id);
    expect(fetched.content).toBe('before');
    // Simulate a gateway MESSAGE_UPDATE writing newer raw data.
    client._addMessageToCache(data.channel_id, { ...data, content: 'after' });
    const again = manager.get(data.id);
    expect(again).toBe(fetched);
    expect(again?.content).toBe('after');
  });
});

describe('_patch partial-payload no-clobber contracts', () => {
  it('Role._patch({}) is a no-op and permissions never throw', () => {
    const client = new Client();
    const role = new Role(
      client,
      fixtureRole({ name: 'Mod', permissions: '1024', unicode_emoji: 'x' }),
      'g1',
    );
    role._patch({ id: role.id } as never);
    expect(role.name).toBe('Mod');
    expect(role.unicodeEmoji).toBe('x');
    expect(() => role.permissions).not.toThrow();
    expect(role.permissions.bitfield).toBe(1024n);
  });

  it('Message._patch with an embed-only payload keeps content/attachments/mentions', () => {
    const client = new Client();
    const message = new Message(client, fixtureMessage({ content: 'keep me', pinned: true }));
    message._patch({ id: message.id, embeds: [] } as never);
    expect(message.content).toBe('keep me');
    expect(message.pinned).toBe(true);
  });
});
