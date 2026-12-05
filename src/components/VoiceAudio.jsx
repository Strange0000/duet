import React from 'react';
import { RoomAudioRenderer, RoomContext, StartAudio } from '@livekit/components-react';

export default function VoiceAudio({ room, boosted }) {
  return <RoomContext.Provider value={room}><RoomAudioRenderer volume={boosted ? 1.6 : 1} /><StartAudio className="room-button min-h-12" label="Enable voice audio" /></RoomContext.Provider>;
}
