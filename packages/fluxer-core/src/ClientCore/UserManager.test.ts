import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixtureUser } from '../TestKit/Fixtures.js';
import { Client } from './Client.js';
import { unknownUser } from './EventHandlers/Helpers.js';

describe('UserManager resolve/fetch with partial stubs', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hydrates a partial (ID-only) cached user instead of returning the stub', async () => {
    const client = new Client();
    const stub = client.getOrCreateUser(unknownUser('42'));
    expect(stub.partial).toBe(true);
    const get = vi
      .spyOn(client.rest, 'get')
      .mockResolvedValue(fixtureUser({ id: '42', username: 'alice' }));
    const user = await client.users.resolve('42');
    expect(get).toHaveBeenCalledTimes(1);
    expect(user).toBe(stub);
    expect(user.partial).toBe(false);
    expect(user.username).toBe('alice');
  });

  it('returns a complete cached user without hitting REST', async () => {
    const client = new Client();
    const cached = client.getOrCreateUser(fixtureUser({ id: '7', username: 'bob' }));
    expect(cached.partial).toBe(false);
    const get = vi.spyOn(client.rest, 'get');
    await expect(client.users.resolve('7')).resolves.toBe(cached);
    expect(get).not.toHaveBeenCalled();
  });

  it('does not clobber known fields when patched with a partial payload', () => {
    const client = new Client();
    const user = client.getOrCreateUser(
      fixtureUser({ id: '9', username: 'carol', avatar: 'hash1' }),
    );
    client.getOrCreateUser(unknownUser('9'));
    expect(user.username).toBe('carol');
    expect(user.avatar).toBe('hash1');
    expect(user.partial).toBe(false);
  });

  it('dedupes concurrent resolves for the same uncached user', async () => {
    const client = new Client();
    const get = vi
      .spyOn(client.rest, 'get')
      .mockResolvedValue(fixtureUser({ id: '11', username: 'dave' }));
    const [a, b] = await Promise.all([client.users.resolve('11'), client.users.resolve('11')]);
    expect(get).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(a.username).toBe('dave');
  });

  it('rejects empty user IDs instead of returning undefined', async () => {
    const client = new Client();
    await expect(client.users.resolve('')).rejects.toThrow(TypeError);
    await expect(client.users.fetch('  ')).rejects.toThrow(TypeError);
  });
});
