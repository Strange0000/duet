import { AccessToken, TrackSource } from 'livekit-server-sdk';

export function createVoiceTokenIssuer({ LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET }) {
  if (!LIVEKIT_URL || !LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) return null;
  return async (roomCode, member) => {
    const token = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
      identity: member.id,
      name: member.name,
      ttl: 5 * 60,
    });
    token.addGrant({ room: `duet-${roomCode}`, roomJoin: true, canSubscribe: true,
      canPublish: true, canPublishData: false, canPublishSources: [TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO] });
    return { url: LIVEKIT_URL, token: await token.toJwt() };
  };
}
