import type { GatewayReceivePayload } from '@fluxerjs/types';
import { Events } from '../Helpers/Events.js';
import type { Client } from './Client.js';
import { eventHandlers } from './EventHandlers/index.js';

export function emitClientError(client: Client, err: unknown): void {
  client.emit(Events.Error, err instanceof Error ? err : new Error(String(err)));
}

/**
 * While {@link ClientOptions.waitForGuilds} delays Ready, defer user-facing dispatch handling until Ready fires.
 * GUILD_CREATE and a GUILD_DELETE for a pending guild must still run immediately so guild cache and
 * {@link Client._onGuildReceived} can finish the handshake.
 */
export function shouldDeferGatewayDispatchUntilReady(
  client: Client,
  payload: GatewayReceivePayload,
): boolean {
  if (client.options.waitForGuilds !== true || client.readyAt !== null) return false;
  if (payload.op !== 0 || !payload.t) return false;
  if (payload.t === 'GUILD_CREATE') return false;
  if (payload.t === 'GUILD_DELETE') {
    const data = payload.d as { id?: unknown } | null;
    if (typeof data?.id === 'string' && client._pendingGuildIds?.has(data.id)) return false;
  }
  return true;
}

/**
 * Run gateway event handlers. By default (see {@link ClientOptions.gatewayDeferHandlers}) work is deferred to the next
 * macrotask so user code does not block the WebSocket `message` callback.
 */
export function handleGatewayDispatch(
  client: Client,
  payload: GatewayReceivePayload,
  deferred: GatewayReceivePayload[],
): Promise<void> {
  if (payload.op !== 0 || !payload.t) return Promise.resolve();
  if (shouldDeferGatewayDispatchUntilReady(client, payload)) {
    deferred.push(payload);
    return Promise.resolve();
  }
  return dispatchGatewayPayload(client, payload);
}

interface DispatchQueue {
  tail: Promise<void>;
  pending: number;
}

/** Per-client dispatch chain: handlers run sequentially in gateway order. */
const dispatchQueues = new WeakMap<Client, DispatchQueue>();

function queueFor(client: Client): DispatchQueue {
  let queue = dispatchQueues.get(client);
  if (!queue) {
    queue = { tail: Promise.resolve(), pending: 0 };
    dispatchQueues.set(client, queue);
  }
  return queue;
}

async function runGatewayHandler(client: Client, payload: GatewayReceivePayload): Promise<void> {
  const event = payload.t;
  if (!event) return;
  const handler = eventHandlers.get(event);
  if (!handler) {
    client.emit(Events.Debug, `[Gateway] Unhandled dispatch: ${event}`);
    return;
  }
  // Reject structurally invalid dispatches before any cache mutation can occur.
  if (payload.d !== null && payload.d !== undefined && typeof payload.d !== 'object') {
    client.emit(
      Events.Debug,
      `[Gateway] Ignoring malformed dispatch ${event}: payload is not an object`,
    );
    return;
  }
  if (client.options.gatewayDeferHandlers !== false) {
    await new Promise<void>((resolve) => {
      if (typeof setImmediate === 'function') setImmediate(resolve);
      else setTimeout(resolve, 0);
    });
  }
  try {
    await handler(client, payload.d);
  } catch (err) {
    emitClientError(client, err);
  }
}

export function dispatchGatewayPayload(
  client: Client,
  payload: GatewayReceivePayload,
): Promise<void> {
  const queue = queueFor(client);
  // Preserve synchronous execution for gatewayDeferHandlers:false on an idle queue.
  if (client.options.gatewayDeferHandlers === false && queue.pending === 0) {
    queue.pending++;
    const run = runGatewayHandler(client, payload).finally(() => {
      queue.pending--;
    });
    queue.tail = run.catch(() => {});
    return run;
  }
  queue.pending++;
  const next = queue.tail
    .then(
      () => runGatewayHandler(client, payload),
      () => runGatewayHandler(client, payload),
    )
    .finally(() => {
      queue.pending--;
    });
  // Keep the chain alive even if a caller observes a rejection.
  queue.tail = next.catch(() => {});
  return next;
}

export async function flushDeferredGatewayDispatches(
  client: Client,
  deferred: GatewayReceivePayload[],
): Promise<void> {
  while (deferred.length > 0) {
    const batch = deferred.splice(0, deferred.length);
    for (const p of batch) {
      await dispatchGatewayPayload(client, p);
    }
  }
}
