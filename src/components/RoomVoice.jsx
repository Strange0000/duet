import RoomScreen from './RoomScreen';
import { createPortal } from 'react-dom';
import { listenerColours } from '../utils/listenerProfile';
import React, { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { Headphones, Mic, MicOff, PhoneOff, RefreshCw, Volume2, X } from 'lucide-react';
import { API_URL } from '../services/apiClient';
import {
  BUILTIN_MIC_RE,
  canRouteOutput,
  enumerateAudioDevices,
  formatMicOptionLabel,
  formatOutputOptionLabel,
  isBluetoothMicLabel,
  pickPreferredBuiltInMic,
  setPreferredMicId,
  setPreferredOutputId,
  useAudioPrefs,
} from '../utils/audioDevices';

const VoiceAudio = lazy(() => import('./VoiceAudio'));

function VoiceOutput({ room, boosted, onBoost, previousOutput, label = 'Voice output', selectLabel = 'Voice output device' }) {
  const [devices, setDevices] = useState([]);
  const { outputId } = useAudioPrefs();
  const [selected, setSelected] = useState(() => outputId || room.getActiveDevice?.('audiooutput') || '');
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState('');
  const media = navigator.mediaDevices;
  const canRoute = canRouteOutput(Boolean(room.options?.webAudioMix));

  useEffect(() => {
    if (outputId !== selected && outputId !== undefined) {
      setSelected(outputId || room.getActiveDevice?.('audiooutput') || '');
    }
  }, [outputId, room]);

  useEffect(() => {
    if (!canRoute || !media?.enumerateDevices) return;
    let active = true;
    let revision = 0;
    async function update() {
      const current = ++revision;
      const { outputs } = await enumerateAudioDevices();
      if (active && current === revision) setDevices(outputs);
    }
    void update();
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
      setPreferredOutputId(next);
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
    <h3><Volume2 size={17} aria-hidden="true" /> {label}</h3>
    {speaker && <button type="button" className="room-button" role="switch" aria-checked={selected === speaker.deviceId}
      disabled={switching} onClick={() => route(selected === speaker.deviceId ? returnDevice : speaker.deviceId)}>
      Speaker <span>{selected === speaker.deviceId ? 'On' : 'Off'}</span>
    </button>}
    {devices.length > 0 && <select aria-label={selectLabel} value={selected} disabled={switching} onChange={e => route(e.target.value)}>
      <option value="">Device default</option>
      {devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{formatOutputOptionLabel(d, i)}</option>)}
    </select>}
    {picker && <button type="button" className="room-button" disabled={switching} onClick={() => route()}>Choose audio output</button>}
    {!picker && !speaker && <p>To use speakerphone, choose Speaker in your device’s audio controls, if available.</p>}
    {room.options?.webAudioMix && <button type="button" className="room-button" role="switch" aria-checked={boosted}
      onClick={onBoost}>Boost voices <span>{boosted ? 'On' : 'Off'}</span></button>}
    {error && <p role="alert">{error}</p>}
  </div>;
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
  const stageMenu = useRef(null);
  const trigger = useRef(null);
  const stageAudioTrigger = useRef(null);
  const panelId = useId();
  const stagePanelId = useId();
  const activeAttempt = useRef(null);
  const leftVoice = useRef(false);
  const [room, setRoom] = useState(null);
  const [boosted, setBoosted] = useState(false);
  const [muted, setMuted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [stageAudioOpen, setStageAudioOpen] = useState(false);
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
    const { inputs } = await enumerateAudioDevices();
    setMicDevices(inputs);
    return inputs;
  };

  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!room || !media?.enumerateDevices) return;
    void refreshMicDevices();
    const onChange = () => { void refreshMicDevices(); };
    media.addEventListener?.('devicechange', onChange);
    return () => { media.removeEventListener?.('devicechange', onChange); };
  }, [room, muted]);

  useEffect(() => {
    if (!stageAudioOpen) return;
    const outside = (event) => {
      if (!stageMenu.current?.contains(event.target) && !stageAudioTrigger.current?.contains(event.target)) {
        setStageAudioOpen(false);
      }
    };
    const escape = (event) => {
      if (event.key !== 'Escape') return;
      setStageAudioOpen(false);
      stageAudioTrigger.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [stageAudioOpen]);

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
          setPreferredMicId(targetDeviceId);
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
    setPreferredMicId(deviceId);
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
    setStageAudioOpen(false);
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
  const handleBoost = async () => {
    if (boosted) return setBoosted(false);
    try {
      await room.startAudio();
      if (roomRef.current === room) setBoosted(true);
    } catch { setFeedback('Tap Enable voice audio, then try again.'); }
  };

  const renderMicPicker = (selectId) => room && (
    <div className="room-voice-mic-picker">
      <div className="room-voice-picker-head">
        <label htmlFor={selectId}>Microphone input</label>
        <button type="button" className="room-voice-refresh" aria-label="Refresh audio devices" onClick={() => void refreshMicDevices()}>
          <RefreshCw size={13} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>
      {micDevices.length > 0 ? (
        <select id={selectId} aria-label="Microphone input device" value={selectedMic} onChange={e => void switchMicDevice(e.target.value)}>
          <option value="">Default microphone</option>
          {micDevices.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>{formatMicOptionLabel(d, i)}</option>
          ))}
        </select>
      ) : (
        <small>No microphone list yet. Unmute or allow mic permission, then tap Refresh.</small>
      )}
      <small>Bluetooth headphones sounding muffled? Pick your built-in mic so music stays crisp stereo.</small>
    </div>
  );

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
        {room && (
          <div className="stage-audio-wrap">
            <button
              ref={stageAudioTrigger}
              type="button"
              className="stage-audio-btn"
              aria-expanded={stageAudioOpen}
              aria-controls={stagePanelId}
              aria-label="Switch audio output and microphone source"
              onClick={() => {
                setStageAudioOpen(open => {
                  const next = !open;
                  if (next) void refreshMicDevices();
                  return next;
                });
              }}
            >
              <Headphones size={14} aria-hidden="true" />
              <span>Audio</span>
            </button>
            {stageAudioOpen && (
              <div id={stagePanelId} ref={stageMenu} className="stage-audio-popover" role="dialog" aria-label="Audio output and microphone sources">
                <div className="stage-audio-head">
                  <strong>Audio &amp; Mic sources</strong>
                  <button type="button" className="stage-audio-close" aria-label="Close audio sources" onClick={() => setStageAudioOpen(false)}>
                    <X size={15} aria-hidden="true" />
                  </button>
                </div>
                {renderMicPicker(`${stagePanelId}-mic`)}
                <VoiceOutput
                  room={room}
                  previousOutput={previousOutput}
                  boosted={boosted}
                  onBoost={handleBoost}
                  label="Audio output"
                  selectLabel="Audio output device"
                />
                {activeMicInfo && (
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
              </div>
            )}
          </div>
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
        {room && micDevices.length > 0 && renderMicPicker(`${panelId}-mic`)}
        {room && asking && <VoiceOutput room={room} previousOutput={previousOutput} boosted={boosted} onBoost={handleBoost} />}
        {voiceDetails}
      </div>
      {room && <Suspense fallback={null}><VoiceAudio room={room} boosted={boosted} /></Suspense>}
    </section>
  );
}
