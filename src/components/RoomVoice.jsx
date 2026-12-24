import RoomScreen from './RoomScreen';
import { createPortal } from 'react-dom';
import { listenerColours } from '../utils/listenerProfile';
import React, { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { Mic, MicOff, PhoneOff, Volume2 } from 'lucide-react';
import { API_URL } from '../services/apiClient';

const VoiceAudio = lazy(() => import('./VoiceAudio'));

function VoiceOutput({ room, boosted, onBoost, previousOutput }) {
  const [devices, setDevices] = useState([]);
  const [selected, setSelected] = useState(() => room.getActiveDevice?.('audiooutput') || '');
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState('');
  const media = navigator.mediaDevices;
  const canRoute = room.options?.webAudioMix
    ? typeof window.AudioContext?.prototype.setSinkId === 'function'
    : typeof HTMLMediaElement.prototype.setSinkId === 'function';

  useEffect(() => {
    if (!canRoute || !media?.enumerateDevices) return;
    let active = true;
    let revision = 0;
    async function update() {
      const current = ++revision;
      try {
        const list = await media.enumerateDevices();
        if (active && current === revision) setDevices(list.filter(d => d.kind === 'audiooutput' && d.deviceId && d.deviceId !== 'default'));
      } catch { /* Output permissions may be restricted. */ }
    }
    update();
    media.addEventListener?.('devicechange', update);
    return () => { active = false; media.removeEventListener?.('devicechange', update); };
  }, [media, canRoute, room.localParticipant.isMicrophoneEnabled]);

  async function route(id) {
    setSwitching(true);
    setError('');
    try {
      const device = id === undefined ? await media.selectAudioOutput() : null;
      const next = device ? device.deviceId : id;
      if (!await room.switchActiveDevice('audiooutput', next)) throw new Error();
      if (next === speaker?.deviceId && selected !== next) previousOutput.current = selected;
      setSelected(next);
      if (device && next && !devices.some(d => d.deviceId === next)) setDevices([...devices, device]);
    } catch (failure) {
      if (failure.name !== 'AbortError') setError('Couldn’t change audio output. Try your device’s audio controls.');
    } finally { setSwitching(false); }
  }

  const speaker = devices.find(d => /\b(loudspeaker|speakerphone|speakers?)\b/i.test(d.label) && !/bluetooth|headset|headphone/i.test(d.label));
  const priorDevice = devices.find(d => d.deviceId === previousOutput.current && d.deviceId !== speaker?.deviceId);
  const earpiece = devices.find(d => /earpiece|phone receiver/i.test(d.label));
  const returnDevice = priorDevice?.deviceId ?? earpiece?.deviceId ?? '';
  const picker = canRoute && typeof media?.selectAudioOutput === 'function';
  return <div className="room-voice-output">
    <h3><Volume2 size={17} aria-hidden="true" /> Voice output</h3>
    {speaker && <button type="button" className="room-button" role="switch" aria-checked={selected === speaker.deviceId}
      disabled={switching} onClick={() => route(selected === speaker.deviceId ? returnDevice : speaker.deviceId)}>
      Speaker <span>{selected === speaker.deviceId ? 'On' : 'Off'}</span>
    </button>}
    {devices.length > 0 && <select aria-label="Voice output device" value={selected} disabled={switching} onChange={e => route(e.target.value)}>
      <option value="">Device default</option>
      {devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Output ' + (i + 1)}</option>)}
    </select>}
    {picker && <button type="button" className="room-button" disabled={switching} onClick={() => route()}>Choose audio output</button>}
    {!picker && !speaker && <p>To use speakerphone, choose Speaker in your device’s audio controls, if available.</p>}
    {room.options?.webAudioMix && <button type="button" className="room-button" role="switch" aria-checked={boosted}
      onClick={onBoost}>Boost voices <span>{boosted ? 'On' : 'Off'}</span></button>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

const BT_MIC_RE = /hands-free|ag audio|\bhfp\b|headset|bluetooth|airpods|galaxy buds|freebuds|earbuds|wireless/i;
const BUILTIN_MIC_RE = /internal|built-in|array|macbook|realtek|laptop|integrated|onboard/i;

function isBluetoothMicLabel(label = '') {
  return BT_MIC_RE.test(label);
}

function pickPreferredBuiltInMic(devices = []) {
  const real = devices.filter(d => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
  const nonBt = real.filter(d => !isBluetoothMicLabel(d.label));
  return nonBt.find(d => BUILTIN_MIC_RE.test(d.label)) || nonBt[0] || null;
}

function getMicPublication(current) {
  return current?.localParticipant?.getTrackPublication?.('microphone')
    || current?.localParticipant?.getTrackPublication?.('SOURCE_MICROPHONE')
    || Array.from(current?.localParticipant?.trackPublications?.values?.() || []).find(pub => pub.source === 'microphone')
    || null;
}

function readMicInfo(current) {
  const pub = getMicPublication(current);
  const mst = pub?.track?.mediaStreamTrack || pub?.audioTrack?.mediaStreamTrack || null;
  if (!mst) return null;
  const settings = mst.getSettings?.() || {};
  return {
    label: mst.label || '',
    deviceId: settings.deviceId || '',
    sampleRate: settings.sampleRate || null,
    channelCount: settings.channelCount || null,
    echoCancellation: settings.echoCancellation,
    noiseSuppression: settings.noiseSuppression,
    autoGainControl: settings.autoGainControl,
  };
}

export default function RoomVoice({ session, participants, onDucking, onMicState, screenNode, dockNode, stageNode, karaoke = false, connected = true }) {
  const roomRef = useRef(null);
  const stageMic = useRef(null);
  const micDirtyRef = useRef(false);
  const [changing, setChanging] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const previousOutput = useRef('');
  const menu = useRef(null);
  const trigger = useRef(null);
  const panelId = useId();
  const activeAttempt = useRef(null);
  const leftVoice = useRef(false);
  const [room, setRoom] = useState(null);
  const [boosted, setBoosted] = useState(false);
  const [muted, setMuted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [speakers, setSpeakers] = useState([]);
  const [feedback, setFeedback] = useState('');
  const [rawVocal, setRawVocal] = useState(false);
  const [micDevices, setMicDevices] = useState([]);
  const [selectedMic, setSelectedMic] = useState('');
  const [activeMicInfo, setActiveMicInfo] = useState(null);
  const [showDiag, setShowDiag] = useState(false);

  const builtInMic = pickPreferredBuiltInMic(micDevices);
  const activeMicIsBt = Boolean(activeMicInfo?.label && isBluetoothMicLabel(activeMicInfo.label));

  const refreshMicDevices = async () => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return [];
    try {
      const list = await media.enumerateDevices();
      const inputs = list.filter(d => d.kind === 'audioinput' && d.deviceId);
      setMicDevices(inputs);
      return inputs;
    } catch {
      return [];
    }
  };

  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!room || !media?.enumerateDevices) return;
    void refreshMicDevices();
    const onChange = () => { void refreshMicDevices(); };
    media.addEventListener?.('devicechange', onChange);
    return () => { media.removeEventListener?.('devicechange', onChange); };
  }, [room, muted]);

  // Both listeners keep their own music mix for the entire shared performance.
  const duck = !karaoke && speakers.length > 0;
  useEffect(() => { onDucking(duck); }, [duck, onDucking]);

  useEffect(() => {
    if (!stageNode) return;
    return () => {
      const current = stageMic.current;
      stageMic.current = null;
      if (current && roomRef.current === current) void setMicrophone(current, false);
    };
  }, [stageNode]);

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
      setActiveMicInfo(null);
      onDucking(false);
      onMicState?.(false);
    };
  }, [connected, session.roomCode, session.sessionToken, onDucking, onMicState]);

  function buildCaptureOptions({ raw = rawVocal, deviceId = selectedMic } = {}) {
    return {
      echoCancellation: !raw,
      noiseSuppression: false,
      autoGainControl: false,
      ...(deviceId ? { deviceId } : {}),
    };
  }

  async function applyLiveMicOptions(current, options) {
    const pub = getMicPublication(current);
    const audioTrack = pub?.audioTrack || pub?.track;
    if (audioTrack?.restartTrack) {
      await audioTrack.restartTrack(options);
      if (pub.isMuted && pub.unmute) await pub.unmute();
      return true;
    }
    return false;
  }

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
      // Keep element-based output selection where Web Audio cannot switch devices.
      const webAudioMix = Boolean(window.AudioContext && (window.AudioContext.prototype.setSinkId || !HTMLMediaElement.prototype.setSinkId));
      const connectingRoom = new Room({
        webAudioMix,
        audioCaptureDefaults: {
          echoCancellation: true,
          noiseSuppression: false,
          autoGainControl: false,
        },
        publishDefaults: {
          dtx: false,
          red: true,
          audioPreset: { maxBitrate: 96000 },
        },
      });
      previousOutput.current = '';
      setBoosted(false);
      roomRef.current = connectingRoom;
      connectingRoom.on(RoomEvent.ActiveSpeakersChanged, (active) => {
        if (roomRef.current !== connectingRoom) return;
        setSpeakers(active.map((person) => person.identity));
      });
      connectingRoom.on(RoomEvent.Disconnected, () => {
        if (roomRef.current === connectingRoom) resetVoice();
      });
      connectingRoom.on(RoomEvent.AudioPlaybackStatusChanged, () => {
        if (roomRef.current === connectingRoom) setAudioBlocked(!connectingRoom.canPlaybackAudio);
      });
      await connectingRoom.connect(data.url, data.token);
      if (attempt.signal.aborted) {
        await connectingRoom.disconnect();
        return;
      }
      setAudioBlocked(!connectingRoom.canPlaybackAudio);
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

  async function setMicrophone(current, enabled, fromStage = false) {
    if (fromStage && enabled) stageMic.current = current;
    if (!enabled) stageMic.current = null;
    setChanging(true);
    try {
      let targetDeviceId = selectedMic;
      let autoSwitchedNotice = '';
      if (enabled && !targetDeviceId) {
        // Smart Bluetooth HFP guard: on first unmute, if default mic is a
        // Bluetooth headset mic and a non-Bluetooth built-in mic exists, pick it
        // automatically so music stays in crisp stereo A2DP.
        const inputs = micDevices.length ? micDevices : await refreshMicDevices();
        const def = inputs.find(d => d.deviceId === 'default') || inputs[0];
        const fallback = pickPreferredBuiltInMic(inputs);
        if (def && isBluetoothMicLabel(def.label) && fallback) {
          targetDeviceId = fallback.deviceId;
          setSelectedMic(targetDeviceId);
          autoSwitchedNotice = `Using ${fallback.label || 'built-in mic'} to avoid Bluetooth muffling.`;
        }
      }
      const captureOptions = enabled ? buildCaptureOptions({ deviceId: targetDeviceId }) : undefined;
      const pub = getMicPublication(current);
      if (enabled && pub && (micDirtyRef.current || autoSwitchedNotice)) {
        const restarted = await applyLiveMicOptions(current, captureOptions);
        if (!restarted) {
          await current.localParticipant.setMicrophoneEnabled(true, captureOptions, {
            dtx: false, red: true, audioPreset: { maxBitrate: 96000 },
          });
        }
        micDirtyRef.current = false;
      } else {
        await current.localParticipant.setMicrophoneEnabled(enabled, captureOptions, enabled ? {
          dtx: false, red: true, audioPreset: { maxBitrate: 96000 },
        } : undefined);
      }
      if (fromStage && enabled && stageMic.current !== current) {
        await current.localParticipant.setMicrophoneEnabled(false);
      }
      if (roomRef.current === current) {
        const nowLive = current.localParticipant.isMicrophoneEnabled === true;
        setMuted(!nowLive);
        onMicState?.(nowLive);
        if (nowLive) {
          setActiveMicInfo(readMicInfo(current));
          void refreshMicDevices();
          setFeedback(autoSwitchedNotice);
        } else {
          setFeedback('');
        }
      }
    } catch {
      if (roomRef.current !== current) return;
      if (!enabled || (fromStage && stageMic.current !== current)) resetVoice();
      setFeedback('Microphone unavailable. Check permissions or rejoin voice.');
    } finally { setChanging(false); }
  }

  async function toggleRawVocal() {
    const next = !rawVocal;
    setRawVocal(next);
    const current = roomRef.current;
    if (!current || muted) {
      micDirtyRef.current = true;
      setFeedback(next ? 'Headphones mode saved for next unmute.' : 'Speaker echo guard saved.');
      return;
    }
    setChanging(true);
    try {
      const options = buildCaptureOptions({ raw: next });
      const restarted = await applyLiveMicOptions(current, options);
      if (!restarted) {
        await current.localParticipant.setMicrophoneEnabled(true, options);
      }
      micDirtyRef.current = false;
      setActiveMicInfo(readMicInfo(current));
      setFeedback(next ? 'Clean mic ON — wear headphones.' : 'Echo guard ON for speakers.');
    } catch {
      micDirtyRef.current = true;
      setFeedback('Couldn’t restart mic with new mode. Try muting and unmuting.');
    } finally {
      setChanging(false);
    }
  }

  async function switchMicDevice(deviceId) {
    setSelectedMic(deviceId);
    const current = roomRef.current;
    if (!current || muted) {
      micDirtyRef.current = true;
      setFeedback(deviceId ? 'Mic saved — applied when you unmute.' : 'Using default microphone.');
      return;
    }
    setChanging(true);
    try {
      const options = buildCaptureOptions({ deviceId });
      const restarted = await applyLiveMicOptions(current, options);
      if (!restarted && current.switchActiveDevice) {
        await current.switchActiveDevice('audioinput', deviceId);
      }
      micDirtyRef.current = false;
      setActiveMicInfo(readMicInfo(current));
      setFeedback('Mic switched — Bluetooth music stays stereo.');
    } catch {
      micDirtyRef.current = true;
      setFeedback('Couldn’t switch microphone input.');
    } finally {
      setChanging(false);
    }
  }

  async function hearRoom() {
    if (!room) return join(false);
    try {
      await room.startAudio();
      setAudioBlocked(!room.canPlaybackAudio);
      setFeedback('');
    } catch { setFeedback('Tap Enable voices to retry audio.'); }
  }

  function resetVoice() {
    const current = roomRef.current;
    roomRef.current = null;
    void current?.disconnect();
    setRoom(null);
    setMuted(true);
    setSpeakers([]);
    setActiveMicInfo(null);
    micDirtyRef.current = false;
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
      {(asking || room) && <p>Headphones recommended. For Bluetooth headsets on desktop, select your built-in mic so music stays crisp stereo.</p>}
      {speakers.length > 0 && <ul aria-label="Speaking now">
        {participants.filter(({ id }) => speakers.includes(id)).map(({ id, name, color }) => (
          <li key={id}><span className="room-speaking-dot" style={{ backgroundColor: listenerColours[color] }} aria-hidden="true" />{name} is speaking</li>
        ))}
      </ul>}
      {room && activeMicInfo && (
        <div className="room-voice-diag">
          <button type="button" className="room-voice-diag-toggle" aria-expanded={showDiag} onClick={() => setShowDiag(v => !v)}>
            {showDiag ? 'Hide audio info' : 'Audio info'}
          </button>
          {showDiag && (
            <dl>
              <dt>Mic</dt><dd>{activeMicInfo.label || 'Unknown'}</dd>
              {activeMicInfo.sampleRate && <><dt>Sample rate</dt><dd>{activeMicInfo.sampleRate} Hz</dd></>}
              {activeMicInfo.channelCount && <><dt>Channels</dt><dd>{activeMicInfo.channelCount}</dd></>}
              <dt>Echo cancel</dt><dd>{String(activeMicInfo.echoCancellation ?? 'default')}</dd>
              <dt>Noise supp.</dt><dd>{String(activeMicInfo.noiseSuppression ?? 'default')}</dd>
              <dt>Auto gain</dt><dd>{String(activeMicInfo.autoGainControl ?? 'default')}</dd>
            </dl>
          )}
        </div>
      )}
  </>;
  return (
    <section className="room-voice room-voice-menu" aria-label="Voice chat" ref={menu}>
      {stageNode && createPortal(<>
        {(!room || audioBlocked) && <button type="button" disabled={busy || !connected} onClick={hearRoom}>
          {busy ? 'Joining voice…' : room ? 'Enable voices' : 'Join voice'}
        </button>}
        {room && <button type="button" className="stage-live-mic" disabled={!connected || busy || changing}
          aria-pressed={!muted} onClick={() => {
            if (muted) void hearRoom();
            void setMicrophone(room, muted, true);
          }}>
          {muted ? <MicOff size={15}/> : <Mic size={15}/>}
          <span>{changing ? 'Updating…' : muted ? 'Sing to room' : 'Live · Mute'}</span>
        </button>}
        {room && (
          <button
            type="button"
            className="stage-vocal-mode"
            aria-pressed={rawVocal}
            disabled={!connected || busy || changing}
            title="Turn on with headphones for clean, undistorted singing (restarts mic with echo cancellation off)"
            onClick={() => void toggleRawVocal()}
          >
            <span>{rawVocal ? 'Headphones ON' : 'Headphones'}</span>
          </button>
        )}
        {room && !muted && activeMicIsBt && builtInMic && (
          <button
            type="button"
            className="stage-bt-fix"
            disabled={changing}
            onClick={() => void switchMicDevice(builtInMic.deviceId)}
          >
            Fix Bluetooth · Use built-in mic
          </button>
        )}
        {room && !muted && !activeMicIsBt && <span className="stage-mic-hint">{rawVocal ? 'Clean mic active' : 'Echo guard active'}</span>}
        {feedback && <small role="status" className="stage-voice-feedback">{feedback}</small>}
      </>, stageNode)}
      {dockNode && room && !muted && createPortal(
        <button type="button" className="dock-mic" aria-label="Mute live microphone" disabled={changing} onClick={()=>setMicrophone(room,false)}>
          <Mic size={14}/> Live
        </button>,dockNode)}
      {room && <RoomScreen room={room} screenNode={screenNode} stageNode={stageNode}/>}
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
          <button type="button" className="room-button" aria-pressed={rawVocal} onClick={() => void toggleRawVocal()}>
            {rawVocal ? 'Headphones mode: On' : 'Headphones mode: Off'}
          </button>
          <button type="button" className="room-button" data-tone="danger" onClick={() => { leftVoice.current = true; resetVoice(); }}>
            <PhoneOff size={16} aria-hidden="true" /> Leave Voice
          </button>
        </div>}
        {room && micDevices.length > 0 && (
          <label className="room-voice-mic-picker">
            <span>Microphone input</span>
            <select aria-label="Microphone input device" value={selectedMic} onChange={e => void switchMicDevice(e.target.value)}>
              <option value="">Default microphone</option>
              {micDevices.map((d, i) => {
                const label = d.label || `Microphone ${i + 1}`;
                const suffix = isBluetoothMicLabel(label) ? ' (Bluetooth · may muffle)' : BUILTIN_MIC_RE.test(label) ? ' (Recommended)' : '';
                return <option key={d.deviceId} value={d.deviceId}>{label}{suffix}</option>;
              })}
            </select>
            <small>Bluetooth headphones sounding muffled? Pick your built-in mic so music stays crisp stereo.</small>
          </label>
        )}
        {room && asking && <VoiceOutput room={room} previousOutput={previousOutput} boosted={boosted} onBoost={async () => {
          if (boosted) return setBoosted(false);
          try {
            await room.startAudio();
            if (roomRef.current === room) setBoosted(true);
          } catch { setFeedback('Tap Enable voice audio, then try again.'); }
        }} />}
        {voiceDetails}
      </div>
      {room && <Suspense fallback={null}><VoiceAudio room={room} boosted={boosted} /></Suspense>}
    </section>
  );
}
