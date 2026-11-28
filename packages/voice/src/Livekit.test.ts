import { describe, expect, it } from 'vitest';
import { buildLiveKitUrlForRtcSdk, isLiveKitEndpoint } from './Livekit.js';

describe('isLiveKitEndpoint', () => {
  it('returns false for null, undefined, empty', () => {
    expect(isLiveKitEndpoint(null)).toBe(false);
    expect(isLiveKitEndpoint(undefined)).toBe(false);
    expect(isLiveKitEndpoint('')).toBe(false);
  });

  it('returns true when access_token in URL', () => {
    expect(isLiveKitEndpoint('https://ferret.fluxer.media?access_token=abc')).toBe(true);
  });

  it('returns true when /rtc and query params', () => {
    expect(isLiveKitEndpoint('wss://host/rtc?token=xyz')).toBe(true);
  });

  it('returns true when token provided and endpoint has no query', () => {
    expect(isLiveKitEndpoint('ferret.iad.fluxer.media', 'token123')).toBe(true);
  });

  it('returns false for plain host without token', () => {
    expect(isLiveKitEndpoint('ferret.iad.fluxer.media')).toBe(false);
  });
});

describe('buildLiveKitUrlForRtcSdk', () => {
  it('strips a trailing /rtc so the SDK does not double it', () => {
    expect(buildLiveKitUrlForRtcSdk('wss://ferret.fluxer.media/rtc')).toBe(
      'wss://ferret.fluxer.media',
    );
  });

  it('keeps the /livekit prefix used by self-hosted instances', () => {
    expect(buildLiveKitUrlForRtcSdk('ws://inplace.localhost:19480/livekit')).toBe(
      'ws://inplace.localhost:19480/livekit',
    );
    expect(buildLiveKitUrlForRtcSdk('wss://fluxer.example.com:8443/livekit')).toBe(
      'wss://fluxer.example.com:8443/livekit',
    );
    expect(buildLiveKitUrlForRtcSdk('wss://fluxer.example.com/livekit/rtc')).toBe(
      'wss://fluxer.example.com/livekit',
    );
  });

  it('maps http and https onto ws and wss and keeps ipv6 hosts', () => {
    expect(buildLiveKitUrlForRtcSdk('http://inplace.localhost:19480/livekit')).toBe(
      'ws://inplace.localhost:19480/livekit',
    );
    expect(buildLiveKitUrlForRtcSdk('https://fluxer.example.com/livekit')).toBe(
      'wss://fluxer.example.com/livekit',
    );
    expect(buildLiveKitUrlForRtcSdk('ws://[::1]:19480/livekit')).toBe('ws://[::1]:19480/livekit');
  });

  it('uses wss when endpoint has wss', () => {
    const url = buildLiveKitUrlForRtcSdk('wss://host.com');
    expect(url).toBe('wss://host.com');
  });

  it('uses ws when endpoint has ws', () => {
    const url = buildLiveKitUrlForRtcSdk('ws://host.com');
    expect(url).toBe('ws://host.com');
  });

  it('defaults to wss for host without scheme', () => {
    const url = buildLiveKitUrlForRtcSdk('host.example.com');
    expect(url).toContain('wss://');
  });
});

describe('resolveLiveKitToken / defaultVoiceScheme (self-hosted grants)', () => {
  it('prefers the explicit token field', async () => {
    const { resolveLiveKitToken } = await import('./Livekit.js');
    expect(resolveLiveKitToken('wss://h/rtc?access_token=from-url', 'explicit')).toBe('explicit');
  });

  it('falls back to access_token embedded in the endpoint URL', async () => {
    const { resolveLiveKitToken } = await import('./Livekit.js');
    expect(resolveLiveKitToken('ws://localhost:19480/livekit?access_token=jwt123')).toBe('jwt123');
    expect(resolveLiveKitToken('wss://h/rtc')).toBeNull();
    expect(resolveLiveKitToken(null)).toBeNull();
  });

  it('derives ws for http instances and wss otherwise', async () => {
    const { defaultVoiceScheme } = await import('./Livekit.js');
    expect(defaultVoiceScheme('http://localhost:8080')).toBe('ws');
    expect(defaultVoiceScheme('https://fluxer.com/api')).toBe('wss');
    expect(defaultVoiceScheme(undefined)).toBe('wss');
  });

  it('uses the caller default scheme for schemeless endpoints', () => {
    expect(buildLiveKitUrlForRtcSdk('localhost:19480/livekit', { defaultScheme: 'ws' })).toBe(
      'ws://localhost:19480/livekit',
    );
  });
});
