import RoomScreen from './RoomScreen';
import { createPortal } from 'react-dom';
import { listenerColours } from '../utils/listenerProfile';
import React, { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Headphones, Loader2, Mic, MicOff, MonitorUp, PhoneOff, RefreshCw, Volume2, X } from 'lucide-react';
import { isAndroidApp } from '../utils/androidApp';
import { API_URL } from '../services/apiClient';
import {
  canRouteOutput,
  enumerateAudioDevices,
  formatMicOptionLabel,
  formatOutputOptionLabel,
  getAudioPrefs,
  isBluetoothHandsFreeLabel,
  isBluetoothMicLabel,
  pickPreferredBuiltInMic,
  pickPreferredStereoOutput,
  setPreferredMicId,
  setPreferredOutputId,
  useAudioPrefs,
} from '../utils/audioDevices';

const VoiceAudio = lazy(() => import('./VoiceAudio'));

function VoiceOutput({ room, boosted, onBoost, previousOutput, label = 'Speaker', selectLabel = 'Voice output device' }) {
  const [devices, setDevices] = useState([]);
  const { outputId } = useAudioPrefs();
  const [selected, setSelected] = useState(() => outputId || room.getActiveDevice?.('audiooutput') || '');
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState('');
  const media = navigator.mediaDevices;
  const canRoute = canRouteOutput(Boolean(room.options?.webAudioMix));

  useEffect(() => {
    const next = outputId || room.getActiveDevice?.('audiooutput') || '';
    setSelected(prev => (prev === next ? prev : next));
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
      if (failure.name !== 'AbortError') setError('Couldn’t change speaker. Try your device’s audio controls.');
    } finally { setSwitching(false); }
  }

  const speaker = devices.find(d => /\b(loudspeaker|speakerphone|speakers?)\b/i.test(d.label) && !/bluetooth|headset|headphone/i.test(d.label));
  const priorDevice = devices.find(d => d.deviceId === previousOutput.current && d.deviceId !== speaker?.deviceId);
  const earpiece = devices.find(d => /earpiece|phone receiver/i.test(d.label));
  const returnDevice = priorDevice?.deviceId ?? earpiece?.deviceId ?? '';
  const selectedDevice = devices.find(d => d.deviceId === selected) || null;
  const stereoFallback = selectedDevice && isBluetoothHandsFreeLabel(selectedDevice.label)
    ? pickPreferredStereoOutput(devices)
    : null;
  const picker = canRoute && typeof media?.selectAudioOutput === 'function';

  return <div className="room-voice-output room-voice-card">
    <div className="room-voice-card-head">
      <h3><Volume2 size={15} aria-hidden="true" /> {label}</h3>
      {selectedDevice && isBluetoothHandsFreeLabel(selectedDevice.label) && (
        <span className="room-voice-badge" data-tone="warn">Mono HFP</span>
      )}
    </div>
    {devices.length > 0 && <select aria-label={selectLabel} value={selected} disabled={switching} onChange={e => route(e.target.value)}>
      <option value="">System default speaker</option>
      {devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{formatOutputOptionLabel(d, i)}</option>)}
    </select>}
    {stereoFallback && (
      <button type="button" className="room-voice-fix-btn" disabled={switching} onClick={() => route(stereoFallback.deviceId)}>
        <AlertTriangle size={14} aria-hidden="true" />
        <span>Switch to Stereo · {stereoFallback.label || 'Headphones'}</span>
      </button>
    )}
    <div className="room-voice-toggle-row">
      {speaker && <button type="button" className="room-button" role="switch" aria-checked={selected === speaker.deviceId}
        disabled={switching} onClick={() => route(selected === speaker.deviceId ? returnDevice : speaker.deviceId)}>
        Speaker <span>{selected === speaker.deviceId ? 'On' : 'Off'}</span>
      </button>}
      {room.options?.webAudioMix && <button type="button" className="room-button" role="switch" aria-checked={boosted}
        onClick={onBoost}>Boost voices <span>{boosted ? 'On' : 'Off'}</span></button>}
    </div>
    {picker && <button type="button" className="room-button" disabled={switching} onClick={() => route()}>Choose speaker</button>}
    {!picker && !speaker && <p className="room-voice-note">To switch speakers, use your device’s audio controls, if available.</p>}
    {error && <p role="alert" className="room-voice-error">{error}</p>}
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

function isLowQualityBtMic(info) {
  if (!info) return false;
  if (isBluetoothHandsFreeLabel(info.label) || isBluetoothMicLabel(info.label)) return true;
  return Boolean(info.sampleRate && info.sampleRate <= 16000);
}


const VOICE_PREFS_KEY = 'duet.voicePrefs.v1';
function loadVoicePrefs() {
  try { return JSON.parse(localStorage.getItem(VOICE_PREFS_KEY) || '{}') || {}; } catch { return {}; }
}

// Speaker chime test + mic level/record test. Works on web and desktop.
// All timers, tracks, contexts and playback are tracked and torn down on
// unmount and on panel close (active=false) — previously the 3s mic-test
// timeout kept the mic live and called setState after the panel closed.
function AudioTest({ micId, outputId, active = true }) {
  const [level, setLevel] = useState(0);
  const [testing, setTesting] = useState('');
  const [note, setNote] = useState('');
  const resources = useRef({ timers: new Set(), stream: null, ctx: null, raf: 0, recorder: null, audio: null, url: null });
  const generation = useRef(0);

  function stopAll() {
    generation.current += 1;
    const r = resources.current;
    r.timers.forEach((timer) => clearTimeout(timer));
    r.timers.clear();
    cancelAnimationFrame(r.raf);
    if (r.recorder && r.recorder.state !== 'inactive') {
      r.recorder.onstop = null;
      r.recorder.ondataavailable = null;
      try { r.recorder.stop(); } catch { /* already stopped */ }
    }
    r.recorder = null;
    r.stream?.getTracks().forEach((track) => track.stop());
    r.stream = null;
    if (r.ctx) void r.ctx.close().catch(() => {});
    r.ctx = null;
    if (r.audio) { r.audio.onended = null; r.audio.pause(); r.audio = null; }
    if (r.url) { URL.revokeObjectURL(r.url); r.url = null; }
  }

  // Unmount and panel-close teardown.
  useEffect(() => () => stopAll(), []);
  useEffect(() => {
    if (!active) { stopAll(); setLevel(0); setTesting(''); }
  }, [active]);

  function later(fn, ms) {
    const timer = setTimeout(() => {
      resources.current.timers.delete(timer);
      fn();
    }, ms);
    resources.current.timers.add(timer);
    return timer;
  }

  async function testSpeaker() {
    stopAll();
    const gen = generation.current;
    setNote('');
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      resources.current.ctx = ctx;
      if (outputId && typeof ctx.setSinkId === 'function') await ctx.setSinkId(outputId).catch(() => {});
      if (gen !== generation.current) return;
      const notes = [523.25, 659.25, 783.99];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.18);
        gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + i * 0.18 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.32);
        osc.connect(gain).connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.18);
        osc.stop(ctx.currentTime + i * 0.18 + 0.36);
      });
      setNote('Playing test chime on the selected speaker…');
      later(() => {
        if (resources.current.ctx === ctx) resources.current.ctx = null;
        void ctx.close().catch(() => {});
      }, 1200);
    } catch { if (gen === generation.current) setNote('Could not play the test sound. Check speaker permission/device.'); }
  }

  async function testMic() {
    if (testing) return;
    stopAll();
    const gen = generation.current;
    setTesting('mic');
    setNote('Speak now — recording 3 seconds…');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: micId ? { deviceId: { exact: micId } } : true,
      });
    } catch {
      if (gen === generation.current) {
        setTesting('');
        setLevel(0);
        setNote('Microphone test failed. Allow mic permission and check the selected mic.');
      }
      return;
    }
    // Panel closed / unmounted while permission was pending: release the mic.
    if (gen !== generation.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    const r = resources.current;
    r.stream = stream;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    r.ctx = ctx;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      if (gen !== generation.current) return;
      analyser.getByteTimeDomainData(data);
      let peak = 0;
      data.forEach((v) => { peak = Math.max(peak, Math.abs(v - 128) / 128); });
      setLevel(Math.min(1, peak * 1.6));
      r.raf = requestAnimationFrame(tick);
    };
    tick();
    const recorder = typeof MediaRecorder !== 'undefined' ? new MediaRecorder(stream) : null;
    const chunks = [];
    r.recorder = recorder;
    if (recorder) {
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.start();
    }
    later(() => {
      if (gen !== generation.current) return;
      cancelAnimationFrame(r.raf);
      setLevel(0);
      const finish = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (r.stream === stream) r.stream = null;
        if (r.ctx === ctx) r.ctx = null;
        void ctx.close().catch(() => {});
        setTesting('');
      };
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = () => {
          if (gen !== generation.current) return;
          r.recorder = null;
          const url = URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
          const audio = new Audio(url);
          r.url = url;
          r.audio = audio;
          if (outputId && typeof audio.setSinkId === 'function') void audio.setSinkId(outputId).catch(() => {});
          setNote('Playing back your mic test…');
          audio.onended = () => {
            URL.revokeObjectURL(url);
            if (r.url === url) r.url = null;
            if (r.audio === audio) r.audio = null;
            setNote('Mic test done. That is how friends hear you.');
          };
          void audio.play().catch(() => { if (gen === generation.current) setNote('Recorded, but playback was blocked.'); });
          finish();
        };
        recorder.stop();
      } else {
        setNote('Mic level test done.');
        finish();
      }
    }, 3000);
  }

  return <div className="room-voice-card room-voice-test">
    <div className="room-voice-card-head"><h3>Test speaker &amp; mic</h3></div>
    <div className="room-voice-toggle-row">
      <button type="button" className="room-button" onClick={() => void testSpeaker()}>Test speaker</button>
      <button type="button" className="room-button" disabled={testing === 'mic'} onClick={() => void testMic()}>
        {testing === 'mic' ? 'Recording…' : 'Test mic'}
      </button>
    </div>
    <div className="room-voice-level" aria-label="Microphone level">
      <i style={{ width: `${Math.round(level * 100)}%` }} />
    </div>
    {note && <p className="room-voice-note" role="status">{note}</p>}
  </div>;
}

export default function RoomVoice({ session, participants, onDucking, onMicState, onSpeakingChange, screenNode, dockNode, stageNode, karaoke = false, connected = true }) {
  const roomRef = useRef(null);
  const stageMic = useRef(null);
  const micDirtyRef = useRef(false);
  // Batch B: latest user mic intent. A restartTrack finishing after the
  // user muted must not silently re-unmute (privacy).
  const micIntentRef = useRef(false);
  const userPickedMicRef = useRef(Boolean(getAudioPrefs().micId));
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
  const pendingScreenShare = useRef(false);
  const [room, setRoom] = useState(null);
  const [boosted, setBoosted] = useState(() => Boolean(loadVoicePrefs().boosted));
  const [muted, setMuted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [stageAudioOpen, setStageAudioOpen] = useState(false);
  const [speakers, setSpeakers] = useState([]);
  const [feedback, setFeedback] = useState('');
  const [rawVocal, setRawVocal] = useState(() => Boolean(loadVoicePrefs().headphones));
  const [micDevices, setMicDevices] = useState([]);
  const [selectedMic, setSelectedMic] = useState(() => getAudioPrefs().micId || '');
  const [activeMicInfo, setActiveMicInfo] = useState(null);
  const [showDiag, setShowDiag] = useState(false);

  const builtInMic = pickPreferredBuiltInMic(micDevices);
  const activeMicIsBt = isLowQualityBtMic(activeMicInfo);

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
    const escape = (event) => {
      if (event.key !== 'Escape') return;
      setStageAudioOpen(false);
      stageAudioTrigger.current?.focus();
    };
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('keydown', escape); };
  }, [stageAudioOpen]);

  // Screen share tapped before voice joined: join first (listen-only,
  // mic stays off), then open the share flow once RoomScreen mounts.
  useEffect(() => {
    if (!room || !pendingScreenShare.current) return undefined;
    pendingScreenShare.current = false;
    const timer = setTimeout(() => {
      window.dispatchEvent(new CustomEvent('duet:screen-share-request'));
    }, 350);
    return () => clearTimeout(timer);
  }, [room]);

  // Both listeners keep their own music mix for the entire shared performance.
  const duck = !karaoke && speakers.length > 0;
  useEffect(() => { onDucking(duck); }, [duck, onDucking]);

  // Speaking indicator (people line + Lobby): LiveKit active-speaker
  // identities are room participant ids (see voiceTokens). Report them
  // up; clearing on unmount keeps a stale "speaking" ring off screen.
  useEffect(() => { onSpeakingChange?.(speakers); }, [speakers, onSpeakingChange]);
  useEffect(() => () => onSpeakingChange?.([]), [onSpeakingChange]);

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

  function buildCaptureOptions({ raw = rawVocal, deviceId = selectedMic, exact = false } = {}) {
    const deviceConstraint = deviceId
      ? (exact ? { exact: deviceId } : deviceId)
      : undefined;
    return {
      echoCancellation: !raw,
      noiseSuppression: false,
      autoGainControl: false,
      sampleRate: { ideal: 48000 },
      channelCount: { ideal: 1 },
      ...(deviceConstraint ? { deviceId: deviceConstraint } : {}),
    };
  }

  function syncRoomCaptureDefaults(current, options) {
    if (current?.options?.audioCaptureDefaults) {
      Object.assign(current.options.audioCaptureDefaults, options);
    }
  }

  async function applyLiveMicOptions(current, options, { retryLooseOnConstraintError = true } = {}) {
    const pub = getMicPublication(current);
    const audioTrack = pub?.audioTrack || pub?.track;
    if (!audioTrack?.restartTrack) return false;
    try {
      await audioTrack.restartTrack(options);
    } catch (err) {
      if (retryLooseOnConstraintError && (err?.name === 'OverconstrainedError' || err?.name === 'NotFoundError') && options.deviceId) {
        const looseDeviceId = typeof options.deviceId === 'object' ? options.deviceId.exact : options.deviceId;
        const loose = { ...options, deviceId: { ideal: looseDeviceId } };
        await audioTrack.restartTrack(loose);
      } else {
        throw err;
      }
    }
    syncRoomCaptureDefaults(current, options);
    if (micIntentRef.current) {
      if (pub.isMuted && pub.unmute) await pub.unmute();
    } else if (!pub.isMuted && pub.mute) {
      await pub.mute();
    }
    return true;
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
      const savedMic = getAudioPrefs().micId;
      // Keep element-based output selection where Web Audio cannot switch devices.
      const webAudioMix = Boolean(window.AudioContext && (window.AudioContext.prototype.setSinkId || !HTMLMediaElement.prototype.setSinkId));
      const connectingRoom = new Room({
        webAudioMix,
        audioCaptureDefaults: {
          echoCancellation: true,
          noiseSuppression: false,
          autoGainControl: false,
          sampleRate: { ideal: 48000 },
          channelCount: { ideal: 1 },
          ...(savedMic ? { deviceId: savedMic } : {}),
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
        // Never a silent dead tap: show the error sheet on Android.
        if (isAndroidApp()) setAsking(true);
      }
    } finally {
      if (!attempt.signal.aborted) setBusy(false);
    }
  }

  async function setMicrophone(current, enabled, fromStage = false) {
    micIntentRef.current = enabled;
    if (fromStage && enabled) stageMic.current = current;
    if (!enabled) stageMic.current = null;
    setChanging(true);
    try {
      let targetDeviceId = selectedMic;
      let autoSwitchedNotice = '';
      if (enabled && !targetDeviceId && !userPickedMicRef.current) {
        // Pre-flight Bluetooth HFP guard (works when mic permission was already granted).
        const inputs = micDevices.length ? micDevices : await refreshMicDevices();
        const def = inputs.find(d => d.deviceId === 'default') || inputs[0];
        const fallback = pickPreferredBuiltInMic(inputs);
        if (def && isBluetoothMicLabel(def.label) && fallback) {
          targetDeviceId = fallback.deviceId;
          setSelectedMic(targetDeviceId);
          setPreferredMicId(targetDeviceId);
          autoSwitchedNotice = `Using ${fallback.label || 'built-in mic'} so Bluetooth stays stereo.`;
        }
      }
      const captureOptions = enabled ? buildCaptureOptions({ deviceId: targetDeviceId }) : undefined;
      if (enabled && captureOptions) syncRoomCaptureDefaults(current, captureOptions);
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
        try {
          await current.localParticipant.setMicrophoneEnabled(enabled, captureOptions, enabled ? {
            dtx: false, red: true, audioPreset: { maxBitrate: 96000 },
          } : undefined);
        } catch (err) {
          // Saved deviceId may have been unplugged — fall back to default mic cleanly.
          if (enabled && targetDeviceId && (err?.name === 'OverconstrainedError' || err?.name === 'NotFoundError')) {
            setSelectedMic('');
            setPreferredMicId('');
            targetDeviceId = '';
            const fallbackOpts = buildCaptureOptions({ deviceId: '' });
            await current.localParticipant.setMicrophoneEnabled(true, fallbackOpts, {
              dtx: false, red: true, audioPreset: { maxBitrate: 96000 },
            });
          } else {
            throw err;
          }
        }
      }
      if (fromStage && enabled && stageMic.current !== current) {
        await current.localParticipant.setMicrophoneEnabled(false);
      }
      if (roomRef.current === current) {
        const nowLive = current.localParticipant.isMicrophoneEnabled === true;
        setMuted(!nowLive);
        onMicState?.(nowLive);
        if (nowLive) {
          let liveInfo = readMicInfo(current);
          const freshInputs = await refreshMicDevices();
          // Post-permission Bluetooth HFP guard: browsers hide device labels until
          // AFTER the first getUserMedia() call. If Windows/macOS opened a Bluetooth
          // headset mic (or <= 16 kHz HFP), immediately restart onto the built-in mic!
          if (!userPickedMicRef.current && isLowQualityBtMic(liveInfo)) {
            const fallback = pickPreferredBuiltInMic(freshInputs);
            if (fallback && fallback.deviceId !== liveInfo?.deviceId) {
              try {
                const exactOpts = buildCaptureOptions({ deviceId: fallback.deviceId, exact: true });
                const switched = await applyLiveMicOptions(current, exactOpts);
                if (switched) {
                  setSelectedMic(fallback.deviceId);
                  setPreferredMicId(fallback.deviceId);
                  liveInfo = readMicInfo(current);
                  autoSwitchedNotice = `Switched mic to ${fallback.label || 'built-in mic'} so Bluetooth stays clear stereo.`;
                }
              } catch { /* Keep current mic and let the user switch manually. */ }
            }
          }
          setActiveMicInfo(liveInfo);
          setFeedback(autoSwitchedNotice);
        } else {
          setFeedback('');
        }
      }
    } catch {
      if (roomRef.current !== current) return;
      if (!enabled || (fromStage && stageMic.current !== current)) resetVoice();
      setFeedback('Microphone unavailable. Check permissions or rejoin voice.');
      if (isAndroidApp()) setAsking(true);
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
      setFeedback(next ? 'Headphones mode ON — wear headphones.' : 'Echo guard ON for speakers.');
    } catch {
      micDirtyRef.current = true;
      setFeedback('Couldn’t restart mic with new mode. Try muting and unmuting.');
    } finally {
      setChanging(false);
    }
  }

  async function switchMicDevice(deviceId) {
    userPickedMicRef.current = Boolean(deviceId);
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
      const options = buildCaptureOptions({ deviceId, exact: Boolean(deviceId) });
      const restarted = await applyLiveMicOptions(current, options);
      if (!restarted && current.switchActiveDevice) {
        await current.switchActiveDevice('audioinput', deviceId);
      }
      micDirtyRef.current = false;
      const liveInfo = readMicInfo(current);
      setActiveMicInfo(liveInfo);
      setFeedback(
        isLowQualityBtMic(liveInfo)
          ? 'Warning: Bluetooth mic lowers music quality. Pick a built-in/USB mic.'
          : 'Mic switched — Bluetooth music stays stereo.'
      );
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

  const handleBoost = async () => {
    if (boosted) return setBoosted(false);
    try {
      await room.startAudio();
      if (roomRef.current === room) setBoosted(true);
    } catch { setFeedback('Tap Enable voice audio, then try again.'); }
  };

  const saveVoicePrefs = () => {
    try {
      localStorage.setItem(VOICE_PREFS_KEY, JSON.stringify({
        micId: selectedMic, outputId: getAudioPrefs().outputId,
        boosted, headphones: rawVocal, savedAt: Date.now(),
      }));
      setPreferredMicId(selectedMic);
      setFeedback('Speaker & mic choices saved. They will apply next time you join voice.');
    } catch { setFeedback('Could not save choices on this device.'); }
  };
  const renderAudioTools = (active = true) => room && <>
    <AudioTest micId={selectedMic} outputId={getAudioPrefs().outputId} active={active} />
    <button type="button" className="room-button room-voice-save" onClick={saveVoicePrefs}>Save speaker &amp; mic choices</button>
  </>;

  const renderMicCard = (selectId) => room && (
    <div className="room-voice-mic-picker room-voice-card">
      <div className="room-voice-card-head">
        <label htmlFor={selectId}><Mic size={15} aria-hidden="true" /> Microphone</label>
        <button type="button" className="room-voice-refresh" aria-label="Refresh audio devices" onClick={() => void refreshMicDevices()}>
          <RefreshCw size={12} aria-hidden="true" />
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
        <small className="room-voice-note">Allow microphone permission (or unmute once) to list your mics, then tap Refresh.</small>
      )}
      {activeMicIsBt && builtInMic && (
        <button type="button" className="room-voice-fix-btn" disabled={changing} onClick={() => void switchMicDevice(builtInMic.deviceId)}>
          <AlertTriangle size={14} aria-hidden="true" />
          <span>Fix Bluetooth · Use {builtInMic.label || 'built-in mic'}</span>
        </button>
      )}
      <small className="room-voice-note">With Bluetooth headphones, use your laptop or USB mic so music stays crisp stereo.</small>
    </div>
  );

  const renderDiag = () => activeMicInfo && (
    <div className="room-voice-diag">
      <button type="button" className="room-voice-diag-toggle" aria-expanded={showDiag} onClick={() => setShowDiag(v => !v)}>
        {showDiag ? 'Hide technical details' : 'Technical details'}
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
  );

  const voiceDetails = <>
    {!busy && !room && <div className="room-voice-join-block">
      <p className="room-voice-note">Listen to the room, or turn on your mic to speak and sing.</p>
      <div className="room-voice-action-grid">
        <button type="button" className="room-button" disabled={!connected} onClick={() => join(true)}>Join with mic</button>
        <button type="button" className="room-button" disabled={!connected} onClick={() => join(false)}>Listen only</button>
      </div>
    </div>}
    {busy && <p className="room-voice-note" role="status">Joining voice…</p>}
    {room && muted && <p className="room-voice-muted" role="status">You are muted</p>}
    {feedback && <p className="room-voice-feedback" role="status">{feedback}</p>}
    {speakers.length > 0 && <ul className="room-voice-speakers" aria-label="Speaking now">
      {participants.filter(({ id }) => speakers.includes(id)).map(({ id, name, color }) => (
        <li key={id}><span className="room-speaking-dot" style={{ backgroundColor: listenerColours[color] }} aria-hidden="true" />{name} is speaking</li>
      ))}
    </ul>}
    {room && renderDiag()}
  </>;

  const statusText = !room ? 'Off' : muted ? 'Muted' : 'Live';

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
            title="Turn on with wired headphones or built-in mic for clean singing"
            onClick={() => void toggleRawVocal()}
          >
            <Headphones size={14} aria-hidden="true" />
            <span>{rawVocal ? 'Headphones ON' : 'Headphones'}</span>
          </button>
        )}
        {room && (
          <button
            ref={stageAudioTrigger}
            type="button"
            className="stage-audio-btn"
            aria-expanded={stageAudioOpen}
            aria-controls={stagePanelId}
            aria-label="Choose speaker and microphone"
            onClick={() => {
              setStageAudioOpen(open => {
                const next = !open;
                if (next) void refreshMicDevices();
                return next;
              });
            }}
          >
            <Volume2 size={14} aria-hidden="true" />
            <span>Speaker &amp; Mic</span>
          </button>
        )}
        {room && !muted && activeMicIsBt && builtInMic && (
          <button
            type="button"
            className="stage-bt-fix"
            disabled={changing}
            onClick={() => void switchMicDevice(builtInMic.deviceId)}
          >
            <AlertTriangle size={13} aria-hidden="true" />
            <span>Fix Bluetooth</span>
          </button>
        )}
      </>, stageNode)}
      {stageAudioOpen && room && createPortal(
        <div
          className="stage-audio-backdrop"
          onPointerDown={(e) => { if (e.target === e.currentTarget) setStageAudioOpen(false); }}
        >
          <div id={stagePanelId} ref={stageMenu} className="stage-audio-popover" role="dialog" aria-modal="true" aria-label="Speaker and microphone settings">
            <div className="stage-audio-head">
              <div>
                <strong>Speaker &amp; Mic</strong>
                <span className="room-voice-status" data-state={!room ? 'off' : muted ? 'muted' : 'live'}>{statusText}</span>
              </div>
              <button type="button" className="stage-audio-close" aria-label="Close speaker and mic settings" onClick={() => setStageAudioOpen(false)}>
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="room-voice-action-grid">
              <button type="button" className="room-button" disabled={changing} onClick={() => void setMicrophone(room, muted, true)}>
                {muted ? <MicOff size={14} aria-hidden="true" /> : <Mic size={14} aria-hidden="true" />}
                <span>{muted ? 'Unmute mic' : 'Mute mic'}</span>
              </button>
              <button type="button" className="room-button" aria-pressed={rawVocal} disabled={changing} onClick={() => void toggleRawVocal()}>
                <Headphones size={14} aria-hidden="true" />
                <span>{rawVocal ? 'Headphones: On' : 'Headphones: Off'}</span>
              </button>
            </div>
            <VoiceOutput
              room={room}
              previousOutput={previousOutput}
              boosted={boosted}
              onBoost={handleBoost}
              label="Speaker (output)"
              selectLabel="Audio output device"
            />
            {renderMicCard(`${stagePanelId}-mic`)}
            {renderAudioTools()}
            {feedback && <p className="room-voice-feedback" role="status">{feedback}</p>}
            {renderDiag()}
          </div>
        </div>,
        document.body
      )}
      {dockNode && room && !muted && createPortal(
        <button type="button" className="dock-mic" aria-label="Mute live microphone" disabled={changing} onClick={()=>setMicrophone(room,false)}>
          <Mic size={14}/> Live
        </button>,dockNode)}
      {room && <RoomScreen room={room} screenNode={screenNode} stageNode={stageNode}/>}
      {!room && isAndroidApp() && (
        // Single screen-share entry point (top bar). RoomScreen only
        // mounts after voice joins, so before that tapping share joins
        // voice first (mic stays off) and then opens the native
        // screen-share consent dialog. No duplicate ••• row.
        <button type="button" className="room-button room-tool-icon screen-start"
          data-screen-state={busy ? 'choosing' : 'idle'}
          aria-label="Share screen" title="Share screen"
          onClick={() => {
            if (!connected) {
              setFeedback('Reconnecting — screen share will work once the room reconnects.');
              setAsking(true);
              return;
            }
            pendingScreenShare.current = true;
            setFeedback('Joining voice, then screen share will open…');
            // Voice may already be auto-joining; don't restart it.
            if (!busy) void join(false);
          }}>
          <MonitorUp size={18} aria-hidden="true" />
        </button>
      )}
      <button ref={trigger} className="room-button room-tool-icon room-mic-btn" type="button" aria-busy={busy || changing}
        data-mic-state={busy || changing ? 'joining' : !room ? 'off' : muted ? 'muted' : 'live'}
        aria-pressed={Boolean(room && !muted)}
        aria-label={isAndroidApp()
          ? (busy || changing ? 'Joining voice' : !room ? 'Join voice with mic' : muted ? 'Unmute mic' : 'Mute mic')
          : 'Mic'}
        title={isAndroidApp() ? 'Tap: mic on/off · Long-press: Speaker & Mic settings' : 'Speaker & Mic settings'}
        aria-controls={panelId} aria-expanded={asking}
        onContextMenu={(event) => { if (isAndroidApp()) { event.preventDefault(); setAsking(true); } }}
        onClick={() => {
          // Android (1.0.5 bug): the tap only toggled a popover that
          // the header's overflow:hidden clipped away — a dead tap.
          // Now tap = join voice / unmute / mute directly, with busy
          // + live states on the button itself. Long-press opens the
          // Speaker & Mic sheet (fixed bottom sheet, see CSS).
          if (!isAndroidApp()) { setAsking((open) => !open); return; }
          if (busy || changing) return;
          if (!connected) { setFeedback('Reconnecting — mic will work once the room reconnects.'); setAsking(true); return; }
          if (!room) void join(true);
          else void setMicrophone(room, muted);
        }}>
        {busy || changing
          ? <Loader2 size={18} aria-hidden="true" className="motion-safe:animate-spin" />
          : !room || muted ? <MicOff size={18} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
      </button>
      {!room && !busy && <span className="sr-only">Voice is off</span>}
      <div id={panelId} className="room-voice-popover" hidden={!asking}>
        <div className="room-voice-head">
          <div className="room-voice-title-row">
            <h2>Speaker &amp; Mic</h2>
            <span className="room-voice-status" data-state={!room ? 'off' : muted ? 'muted' : 'live'}>{statusText}</span>
          </div>
          <button type="button" className="room-voice-close" aria-label="Close speaker and mic panel" onClick={() => setAsking(false)}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {room && <div className="room-voice-action-grid">
          <button type="button" className="room-button" onClick={() => setMicrophone(room, muted)}>
            {muted ? <MicOff size={14} aria-hidden="true" /> : <Mic size={14} aria-hidden="true" />}
            <span>{muted ? 'Unmute mic' : 'Mute mic'}</span>
          </button>
          <button type="button" className="room-button" aria-pressed={rawVocal} onClick={() => void toggleRawVocal()}>
            <Headphones size={14} aria-hidden="true" />
            <span>{rawVocal ? 'Headphones: On' : 'Headphones: Off'}</span>
          </button>
        </div>}
        {room && asking && <VoiceOutput room={room} previousOutput={previousOutput} boosted={boosted} onBoost={handleBoost} />}
        {room && micDevices.length > 0 && renderMicCard(`${panelId}-mic`)}
        {renderAudioTools(asking)}
        {voiceDetails}
        {room && <button type="button" className="room-button room-voice-leave" data-tone="danger" onClick={() => { leftVoice.current = true; resetVoice(); }}>
          <PhoneOff size={15} aria-hidden="true" /> Leave Voice
        </button>}
      </div>
      {room && <Suspense fallback={null}><VoiceAudio room={room} boosted={boosted} /></Suspense>}
    </section>
  );
}
