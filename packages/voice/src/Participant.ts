/**
 * User ID from a LiveKit participant identity, or null when it isn't a Fluxer user identity.
 *
 * - `user_{user_id}_{connection_id}` — a participant in a voice channel or the main room of a stage
 * - `m:{user_id}` — a stage speaker relayed into an audience room
 *
 * Use it on `participantId` from `audioFrame`, `speakerStart` and `speakerStop`.
 */
export function parseParticipantUserId(identity: string): string | null {
  const relayed = /^m:(\d+)$/.exec(identity);
  if (relayed) return relayed[1] ?? null;
  const direct = /^user_(\d+)_/.exec(identity);
  if (direct) return direct[1] ?? null;
  return null;
}
