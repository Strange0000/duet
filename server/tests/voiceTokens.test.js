import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/index.js';
import { RoomStore } from '../src/stores/roomStore.js';
import { createVoiceTokenIssuer } from '../src/services/voiceTokens.js';

it('only grants a connected member short-lived microphone and screen access to their own room', async () => {
  const store = new RoomStore();
  const { room, sessionToken, participantId } = store.createRoom();
  const other = store.createRoom();
  const issueVoiceToken = createVoiceTokenIssuer({
    LIVEKIT_URL: 'wss://voice.example.test',
    LIVEKIT_API_KEY: randomBytes(12).toString('hex'),
    LIVEKIT_API_SECRET: randomBytes(32).toString('hex'),
  });
  const { app, cleanupInterval } = createApp({ store, issueVoiceToken });
  const tokenRequest = (roomCode) => request(app).post('/api/voice/token').send({ roomCode });
  try {
    await tokenRequest(room.code).expect(403);
    await tokenRequest(other.room.code).set('Authorization', `Bearer ${sessionToken}`).expect(403);
    const result = await tokenRequest(room.code).set('Authorization', `Bearer ${sessionToken}`).expect(200);
    const claims = JSON.parse(Buffer.from(result.body.token.split('.')[1], 'base64url'));
    expect(claims.sub).toBe(participantId);
    expect(claims.exp - claims.nbf).toBe(300);
    expect(claims.video).toMatchObject({ room: `duet-${room.code}`, roomJoin: true, canPublishData: false,
      canPublishSources: ['microphone', 'screen_share', 'screen_share_audio'] });
  } finally {
    clearInterval(cleanupInterval);
  }
});
