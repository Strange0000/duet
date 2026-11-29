import React from 'react';
import { RoomAudioRenderer, RoomContext, StartAudio } from '@livekit/components-react';

export default function VoiceAudio({ room }) {
  return <RoomContext.Provider value={room}><RoomAudioRenderer /><StartAudio className="room-button min-h-12" label="Enable voice audio" /></RoomContext.Provider>;
}
