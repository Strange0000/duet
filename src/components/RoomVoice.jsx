import { listenerColours } from '../utils/listenerProfile';
import React, { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { Mic, MicOff, PhoneOff } from 'lucide-react';
import { API_URL } from '../services/apiClient';

const VoiceAudio = lazy(() => import('./VoiceAudio'));

export default function RoomVoice({ session, participants, onDucking, onMicState, connected = true }) {
  const roomRef = useRef(null);
  const menu = useRef(null);
  const trigger = useRef(null);
  const panelId = useId();
  const activeAttempt = useRef(null);
  const leftVoice = useRef(false);
  const [room, setRoom] = useState(null);
  const [muted, setMuted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [speakers, setSpeakers] = useState([]);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    if (!connected || !session.sessionToken) return;
    if (!leftVoice.current) void join(false);
    return () => {
      activeAttempt.current?.abort();
      const current = roomRef.current;
      roomRef.current = null;
      void current?.disconnect();
      setRoom(null);
      setBusy(false);
      setSpeakers([]);
      onDucking(false);
      onMicState?.(false);
    };
  }, [connected, session.roomCode, session.sessionToken, onDucking, onMicState]);

  async function join(enableMic) {
    if (!connected) return;
    leftVoice.current = false;
    activeAttempt.current?.abort();
    const attempt = new AbortController();
    activeAttempt.current = attempt;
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

  useEffect(() => {
    if (!asking) return;
    const outside = (event) => { if (!menu.current?.contains(event.target)) setAsking(false); };
    const escape = (event) => {
      if (event.key !== 'Escape') return;
      setAsking(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [asking]);

  const voiceDetails = <>
      {!busy && !room && <div>
        <p>Join to listen, or turn on your mic to speak.</p>
        <div className="room-sleep-timer">
          <button type="button" className="room-button" disabled={!connected} onClick={() => join(true)}>Join with mic</button>
          <button type="button" className="room-button" disabled={!connected} onClick={() => join(false)}>Listen only</button>
        </div>
      </div>}
      {busy && <p role="status">Joining voice…</p>}
      {room && muted && <p className="room-voice-muted" role="status">You are muted</p>}
      {feedback && <p role="status">{feedback}</p>}
      {(asking || room) && <p>Headphones recommended. Voice is live only and never recorded.</p>}
      {speakers.length > 0 && <ul aria-label="Speaking now">
        {participants.filter(({ id }) => speakers.includes(id)).map(({ id, name, color }) => (
          <li key={id}><span className="room-speaking-dot" style={{ backgroundColor: listenerColours[color] }} aria-hidden="true" />{name} is speaking</li>
        ))}
      </ul>}
  </>;
  return (
    <section className="room-voice room-voice-menu" aria-label="Voice chat" ref={menu}>
      <button ref={trigger} className="room-button room-tool-icon" type="button" aria-busy={busy}
        aria-label="Mic" title="Voice chat" aria-controls={panelId} aria-expanded={asking} onClick={() => setAsking((open) => !open)}>
        {!room || muted ? <MicOff size={18} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
      </button>
      {!room && !busy && <span className="sr-only">Voice is off</span>}
      <div id={panelId} className="room-voice-popover" hidden={!asking}>
        <h2>Voice chat</h2>
        {room && <div className="room-sleep-timer">
          <button type="button" className="room-button" onClick={() => setMicrophone(room, muted)}>
            {muted ? 'Unmute mic' : 'Mute mic'}
          </button>
          <button type="button" className="room-button" data-tone="danger" onClick={() => { leftVoice.current = true; resetVoice(); }}>
            <PhoneOff size={16} aria-hidden="true" /> Leave Voice
          </button>
        </div>}
        {voiceDetails}
      </div>
      {room && <Suspense fallback={null}><VoiceAudio room={room} /></Suspense>}
    </section>
  );
}
