/**
 * Helpers for LiveKit voice endpoints (e.g. Fluxer with access_token in URL).
 */

/**
 * True when we should use LiveKit: full URL with access_token, or host + token (Fluxer sends host only to bots).
 */
export function isLiveKitEndpoint(
  endpoint: string | null | undefined,
  token?: string | null,
): boolean {
  if (!endpoint || typeof endpoint !== 'string') return false;
  const s = endpoint.trim();
  if (s.includes('access_token=') || (s.includes('/rtc') && s.includes('?'))) return true;
  // Gateway may send only host (e.g. ferret.iad.fluxer.media) + token
  if (token && !s.includes('?')) return true;
  return false;
}

/**
 * WebSocket URL for `room.connect`. `@livekit/rtc-node` appends `/rtc`.
 * Keep a path prefix such as `/livekit` (self-hosted Fluxer). Drop a trailing
 * `/rtc` so the SDK does not request `/rtc/rtc`.
 */
export function buildLiveKitUrlForRtcSdk(
  endpoint: string,
  options?: { defaultScheme?: 'ws' | 'wss' },
): string {
  const trimmed = endpoint.trim();
  const fallback = options?.defaultScheme ?? 'wss';
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `${fallback}://${trimmed}`;
  const url = new URL(withScheme);
  if (url.protocol === 'https:') url.protocol = 'wss:';
  else if (url.protocol === 'http:') url.protocol = 'ws:';

  let path = url.pathname.replace(/\/+$/, '');
  if (path.toLowerCase().endsWith('/rtc')) {
    path = path.slice(0, -'/rtc'.length).replace(/\/+$/, '');
  }
  if (path === '/') path = '';
  return `${url.protocol}//${url.host}${path}`;
}

/**
 * Resolve the LiveKit access token for a voice grant. Hosted Fluxer sends the
 * token in its own field; self-hosted/first-party style grants may embed it as
 * an `access_token` query parameter on the endpoint URL instead.
 */
export function resolveLiveKitToken(
  endpoint: string | null | undefined,
  token?: string | null,
): string | null {
  if (token && token.length > 0) return token;
  if (!endpoint) return null;
  try {
    const trimmed = endpoint.trim();
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `wss://${trimmed}`;
    const fromQuery = new URL(withScheme).searchParams.get('access_token');
    return fromQuery && fromQuery.length > 0 ? fromQuery : null;
  } catch {
    return null;
  }
}

/** Default `ws`/`wss` scheme for schemeless voice endpoints, derived from the instance API scheme. */
export function defaultVoiceScheme(apiPublic: string | null | undefined): 'ws' | 'wss' {
  return apiPublic && /^http:\/\//i.test(apiPublic.trim()) ? 'ws' : 'wss';
}
