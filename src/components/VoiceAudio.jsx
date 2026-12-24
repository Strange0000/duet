import React from 'react';
import { AudioTrack, RoomContext, StartAudio, useTracks } from '@livekit/components-react';
import { Track } from 'livekit-client';

export default function VoiceAudio({ room, boosted }) {
  // RoomScreen owns display audio so hidden shares never play or receive mic boost.
  const microphones = useTracks([Track.Source.Microphone], { room, onlySubscribed: true });
  return <RoomContext.Provider value={room}>
    <div hidden>
      {microphones.filter(ref => !ref.participant.isLocal).map(ref =>
        <AudioTrack key={ref.publication.trackSid} trackRef={ref} volume={boosted ? 1.2 : 1} />
      )}
    </div>
    <StartAudio className="room-button min-h-12" label="Enable voice audio" />
  </RoomContext.Provider>;
}
