/**
 * Shared resolve/fetch hardening for cache managers.
 * Prevents the `users.resolve` failure class everywhere: unnormalized IDs
 * missing string-keyed caches, duplicate concurrent fetches, and invalid
 * REST payloads silently becoming `undefined` domain fields.
 */

/**
 * Normalize a snowflake-ish ID argument to the string key used by caches.
 * Accepts numbers/bigints from JS callers; rejects empty and stringified-missing values.
 */
export function normalizeSnowflakeId(value: unknown, label: string): string {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) {
    throw new TypeError(
      `${label} received an unsafe numeric ID; pass snowflakes as strings to avoid precision loss`,
    );
  }
  const id = typeof value === 'bigint' ? value.toString() : String(value ?? '').trim();
  if (!id || id === 'undefined' || id === 'null' || id === '[object Object]') {
    throw new TypeError(`${label} requires a non-empty ID`);
  }
  return id;
}

/** Assert a REST payload is an object with a non-empty string `id`. */
export function assertApiObjectWithId<T extends { id: string }>(data: unknown, label: string): T {
  if (
    !data ||
    typeof data !== 'object' ||
    typeof (data as { id?: unknown }).id !== 'string' ||
    (data as { id: string }).id.length === 0
  ) {
    throw new TypeError(`${label} received an invalid API payload (missing string id)`);
  }
  return data as T;
}

/** Assert a REST payload is an array. */
export function assertApiArray<T>(data: unknown, label: string): T[] {
  if (!Array.isArray(data)) {
    throw new TypeError(`${label} received an invalid API payload (expected an array)`);
  }
  return data as T[];
}

/** Run `fn` at most once per `key` while in flight; concurrent callers share the promise. */
export async function dedupeFetch<T>(
  pending: Map<string, Promise<T>>,
  key: string,
  fn: () => Promise<T>,
): Promise<T> {
  const existing = pending.get(key);
  if (existing) return existing;
  const request = fn();
  pending.set(key, request);
  try {
    return await request;
  } finally {
    if (pending.get(key) === request) pending.delete(key);
  }
}
