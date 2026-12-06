# @fluxerjs/voice

Voice for Fluxer bots. Join voice and stage channels and play WebM/Opus audio.

## Install

```bash
pnpm add @fluxerjs/voice @fluxerjs/core
```

## Usage

```javascript
import { getVoiceManager, LiveKitRtcConnection } from '@fluxerjs/voice';

const voiceManager = getVoiceManager(client);
const connection = await voiceManager.join(channel);
await connection.play(streamUrl);

// Inbound transcription / speech-to-text pipeline
if (connection instanceof LiveKitRtcConnection) {
  const subs = voiceManager.subscribeChannelParticipants(channel.id);
  connection.on('speakerStart', ({ participantId }) => {
    console.log('speaker start', participantId);
  });
  connection.on('speakerStop', ({ participantId }) => {
    console.log('speaker stop', participantId);
  });
  connection.on('audioFrame', (frame) => {
    // frame.samples is Int16 PCM suitable for WAV/STT pipelines
    console.log(frame.participantId, frame.sampleRate, frame.channels, frame.samples.length);
  });

  // cleanup subscriptions when done
  for (const sub of subs) sub.stop();
}

connection.stop();
voiceManager.leave(guildId);
```

Use yt-dlp to get stream URLs from YouTube. For LiveKit, listen for `serverLeave` to reconnect.

## Stage channels

`join()` accepts a `StageChannel`. The bot joins the audience (listen only) unless `speaker: true` is set, which needs `MUTE_MEMBERS` in the stage:

```javascript
const connection = await voiceManager.join(stageChannel, { speaker: true });
await connection.play(streamUrl);

voiceManager.on('connectionMigrate', (oldConn, newConn) => { /* swap your reference */ });
await voiceManager.setStageSpeaker(stageChannel.id, false); // back to the audience
voiceManager.getStageRole(stageChannel.id); // 'audience' | 'raisedHand' | 'invited' | 'speaker'
```

Queued stage joins (`VOICE_JOIN_QUEUED`) are sent again automatically. `parseParticipantUserId()` reads both `user_{id}_{conn}` and stage-relay `m:{id}` participant identities.
