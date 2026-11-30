import { listenerColours } from '../utils/listenerProfile';
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, PhoneOff } from 'lucide-react';
import { createPortal } from 'react-dom';
import { API_URL } from '../services/apiClient';

const VoiceAudio = lazy(() => import('./VoiceAudio'));

export default function RoomVoice({ session, participants, onDucking, onMicState, connected = true, detailsTarget }) {
  const roomRef = useRef(null);
  const activeAttempt = useRef(null);
  const [room, setRoom] = useState(null);
  const [muted, setMuted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [speakers, setSpeakers] = useState([]);
  const [feedback, setFeedback] = useState('');

  useEffect(() => () => {
    activeAttempt.current?.abort();
    const current = roomRef.current;
    roomRef.current = null;
    void current?.disconnect();
    onDucking(false);
    onMicState?.(false);
  }, [onDucking, onMicState, session.roomCode]);

  useEffect(() => {
    if (connected || !roomRef.current) return;
    const current = roomRef.current;
    roomRef.current = null;
    activeAttempt.current?.abort();
    void current.disconnect();
    setRoom(null);
    setBusy(false);
    setSpeakers([]);
    onDucking(false);
  }, [connected, onDucking]);

  async function join(enableMic) {
    const attempt = new AbortController();
    activeAttempt.current = attempt;
    setAsking(false);
    setBusy(true);
    setFeedback('');
    try {
      const response = await fetch(`${API_URL}/api/voice/token`, {
        method: 'POST', signal: attempt.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.sessionToken}` },
        body: JSON.stringify({ roomCode: session.roomCode }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const { Room, RoomEvent } = await import('livekit-client');
      if (attempt.signal.aborted) return;
      const connectingRoom = new Room();
      roomRef.current = connectingRoom;
      connectingRoom.on(RoomEvent.ActiveSpeakersChanged, (active) => {
        if (roomRef.current !== connectingRoom) return;
        setSpeakers(active.map((person) => person.identity));
        onDucking(active.length > 0);
      });
      connectingRoom.on(RoomEvent.Disconnected, () => {
        if (roomRef.current === connectingRoom) resetVoice();
      });
      await connectingRoom.connect(data.url, data.token);
      if (attempt.signal.aborted) {
        await connectingRoom.disconnect();
        return;
      }
      setRoom(connectingRoom);
      setMuted(true);
      if (enableMic) await setMicrophone(connectingRoom, true);
    } catch (error) {
      if (!attempt.signal.aborted) {
        resetVoice();
        setFeedback(error.message || 'Voice chat is unavailable right now.');
      }
    } finally {
      if (!attempt.signal.aborted) setBusy(false);
    }
  }

  async function setMicrophone(current, enabled) {
    try {
      await current.localParticipant.setMicrophoneEnabled(enabled);
      if (roomRef.current === current) {
        setMuted(!enabled);
        onMicState?.(current.localParticipant.isMicrophoneEnabled === true);
        setFeedback('');
      }
    } catch {
      if (roomRef.current === current) setFeedback('Microphone unavailable. You can still listen.');
    }
  }

  function resetVoice() {
    const current = roomRef.current;
    roomRef.current = null;
    void current?.disconnect();
    setRoom(null);
    setSpeakers([]);
    onDucking(false);
    onMicState?.(false);
  }

  const micLabel = room ? muted ? 'Unmute mic' : 'Mute mic' : 'Mic';
  const voiceDetails = <>
      {asking && <div className="room-sleep-status">
        <p>Duet needs your mic so friends can hear you.</p>
        <div className="room-sleep-timer">
          <button type="button" className="room-button" onClick={() => join(true)}>Join with mic</button>
          <button type="button" className="room-button" onClick={() => join(false)}>Listen only</button>
        </div>
      </div>}
      {busy ? <p role="status">Joining voice…</p> : !room && <p className={detailsTarget ? 'sr-only' : undefined}>Voice is off</p>}
      {room && muted && <p className="room-voice-muted" role="status">You are muted</p>}
      {feedback && <p role="status">{feedback}</p>}
      {(asking || room) && <p>Headphones recommended. Voice is live only and never recorded.</p>}
      {speakers.length > 0 && <ul aria-label="Speaking now">
        {participants.filter(({ id }) => speakers.includes(id)).map(({ id, name, color }) => (
          <li key={id}><span className="room-speaking-dot" style={{ backgroundColor: listenerColours[color] }} aria-hidden="true" />{name} is speaking</li>
        ))}
      </ul>}
      {room && <Suspense fallback={null}><VoiceAudio room={room} /></Suspense>}
  </>;
  return (
    <section className="room-voice" aria-label="Voice chat">
      <div className="room-sleep-timer">
        <button className="room-button room-tool-icon" type="button" disabled={busy} aria-busy={busy}
          aria-label={micLabel} title={micLabel} aria-expanded={!room ? asking : undefined} onClick={() => {
            if (room) void setMicrophone(room, muted);
            else setAsking(!asking);
          }}>
          {muted ? <MicOff size={18} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
        </button>
        {room && <button type="button" className="room-button room-tool-icon" data-tone="danger" aria-label="Leave Voice" title="Leave Voice"
          onClick={resetVoice}><PhoneOff size={18} aria-hidden="true" /></button>}
      </div>
      {detailsTarget ? createPortal(<div className="room-voice-details">{voiceDetails}</div>, detailsTarget) : voiceDetails}
    </section>
  );
}
