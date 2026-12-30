import React, {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {applySinkId, useAudioPrefs} from '../utils/audioDevices';
import {
  AppWindow,
  ArrowUpDown,
  Check,
  Maximize,
  Minus,
  Monitor,
  MonitorOff,
  MonitorUp,
  PanelsTopLeft,
  PictureInPicture2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import './RoomScreen.css';
import { isDesktopApp } from '../desktop/desktop.js';
import { createScreenCanvasTrack, isDataSaverOn, nativeScreenShareBridge } from '../utils/androidScreenShare';

const SHARE_SOURCES = [
  {
    id: 'tab',
    label: 'Browser tab',
    description: 'Best for videos, music & lyrics',
    badge: 'Tab audio',
    audioMode: 'tab',
    supportsAudio: true,
    icon: AppWindow,
    tip: 'In the next window, pick your tab and enable “Share tab audio”.',
  },
  {
    id: 'window',
    label: 'App window',
    description: 'Share one open app cleanly',
    badge: 'Video only',
    audioMode: 'none',
    supportsAudio: false,
    icon: PanelsTopLeft,
    tip: 'Browsers cannot isolate a single app’s audio. Use a Browser tab or Entire screen for sound.',
  },
  {
    id: 'screen',
    label: 'Entire screen',
    description: 'Show your full display',
    badge: 'System audio',
    audioMode: 'system',
    supportsAudio: true,
    icon: Monitor,
    tip: 'In the next window, pick your display and check “Share system audio”. Wear headphones or mute Duet tab playback to avoid echo.',
  },
];

function ScreenVideo({track}) {
  const ref = useRef(null);
  useEffect(() => {
    const video = ref.current;
    track.attach(video);
    return () => { track.detach(video); };
  }, [track]);
  return <video ref={ref} playsInline autoPlay muted controls aria-label="Shared screen"/>;
}

function ShareOptions({cancel, start}) {
  const dialog = useRef(null);
  const [source, setSource] = useState('tab');
  const [sound, setSound] = useState(false);
  const activeSource = SHARE_SOURCES.find(item => item.id === source) || SHARE_SOURCES[0];
  const systemAudio = activeSource.id === 'screen' && sound;

  useEffect(() => {
    const node = dialog.current;
    if (node.showModal) node.showModal();
    else node.open = true;
    return () => node.close?.();
  }, []);

  function chooseSource(id) {
    setSource(id);
    // Reset audio opt-in when changing source so system audio is always deliberate.
    setSound(false);
  }

  function toggleSound(checked) {
    setSound(checked);
    if (checked && source === 'window') setSource('tab');
  }

  return <dialog className="screen-options" ref={dialog} aria-labelledby="share-title" onCancel={cancel}>
    <header className="screen-options-header">
      <span className="screen-options-badge" aria-hidden="true"><MonitorUp size={20}/></span>
      <div className="screen-options-heading">
        <h2 id="share-title">Share your screen</h2>
        <p>Visible to everyone connected to room voice.</p>
      </div>
      <button type="button" className="screen-options-close" aria-label="Close share options" onClick={cancel}>
        <X size={18} aria-hidden="true"/>
      </button>
    </header>

    <section className="screen-options-section" aria-labelledby="share-source-label">
      <div className="screen-options-label-row">
        <span id="share-source-label">What are you sharing?</span>
        <small>Guides the next picker</small>
      </div>
      <div className="screen-source-grid" role="radiogroup" aria-labelledby="share-source-label">
        {SHARE_SOURCES.map(item => {
          const Icon = item.icon;
          const selected = source === item.id;
          return <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={selected}
            className="screen-source-card"
            data-selected={selected || undefined}
            onClick={() => chooseSource(item.id)}
          >
            <span className="screen-source-icon" aria-hidden="true"><Icon size={18}/></span>
            <span className="screen-source-copy">
              <strong>{item.label}</strong>
              <small>{item.description}</small>
            </span>
            <span className="screen-source-meta">
              <span className="screen-source-tag" data-audio={item.audioMode === 'none' ? undefined : item.audioMode}>{item.badge}</span>
              <span className="screen-source-check" aria-hidden="true">{selected && <Check size={12}/>}</span>
            </span>
          </button>;
        })}
      </div>
    </section>

    <section className="screen-options-section" aria-label="Audio sharing">
      <label className="screen-audio-card" data-enabled={sound || undefined} data-system={systemAudio || undefined} data-disabled={!activeSource.supportsAudio || undefined}>
        <span className="screen-audio-icon" aria-hidden="true">
          {sound ? <Volume2 size={18}/> : <VolumeX size={18}/>}
        </span>
        <span className="screen-audio-copy">
          <strong>{activeSource.id === 'screen' ? 'Include system audio' : 'Include tab audio'}</strong>
          <small>
            {systemAudio
              ? 'Includes all computer sound (Chrome/Edge). Wear headphones to prevent echo.'
              : sound
                ? 'Streams tab sound in sync. Your mic stays separate.'
                : activeSource.id === 'screen'
                  ? 'Video only right now. Turn on to share full system audio (Chrome/Edge).'
                  : activeSource.supportsAudio
                    ? 'Video only right now. Turn on to share tab sound.'
                    : 'Not isolated for single app windows. Turn on to switch to Browser tab audio.'}
          </small>
        </span>
        <span className="screen-toggle-wrap">
          <input
            type="checkbox"
            checked={sound}
            onChange={e => toggleSound(e.target.checked)}
            aria-label={activeSource.id === 'screen' ? 'Include system audio' : 'Include tab audio'}
          />
          <span className="screen-toggle-track" aria-hidden="true"><span className="screen-toggle-thumb"/></span>
        </span>
      </label>
    </section>

    <div className="screen-options-summary" role="status" data-warning={systemAudio || undefined}>
      <div className="screen-summary-pills">
        <span>{activeSource.label}</span>
        <span>{systemAudio ? 'With system audio' : sound ? 'With tab audio' : 'Video only'}</span>
        <span>720p · 30fps</span>
      </div>
      <p>{sound ? activeSource.tip : activeSource.supportsAudio ? 'Video only. Your microphone settings stay the same.' : activeSource.tip}</p>
    </div>

    <footer>
      <button type="button" onClick={cancel}>Cancel</button>
      <button type="button" className="screen-choose" onClick={() => start(sound, { allowSystemAudio: systemAudio })}>
        <MonitorUp size={16} aria-hidden="true"/>
        <span>Choose screen</span>
      </button>
    </footer>
  </dialog>;
}

function ScreenSound({track, room, muted, setMuted}) {
  const ref = useRef(null);
  const [blocked,setBlocked] = useState(false);
  const { outputId } = useAudioPrefs();

  useEffect(()=>{
    if (muted || !ref.current) return;
    void applySinkId(ref.current, outputId);
  },[muted, outputId]);

  useEffect(()=>{
    if (muted) return;
    const el = ref.current;
    let disposed = false;
    track.attach(el);
    void applySinkId(el, outputId);
    el.play()?.catch(()=>{ if (!disposed) setBlocked(true); });
    return ()=>{ disposed=true; track.detach(el); };
  },[track,muted]);
  const quiet = muted || blocked || room.canPlaybackAudio === false;
  return <>
    <audio hidden ref={ref} autoPlay onPlaying={()=>setBlocked(false)}/>
    <button type="button" aria-label={quiet?'Enable screen sound':'Mute screen sound'} onClick={async()=>{
      if (quiet) {
        try {
          await room.startAudio();
          if (!ref.current) return;
          if (!muted) await ref.current.play();
          setBlocked(false);
          setMuted(false);
        } catch { setBlocked(true); }
      } else {
        // Detaching also disconnects the LiveKit Web Audio graph.
        setMuted(true);
      }
    }}>{quiet?<VolumeX size={17}/>:<Volume2 size={17}/>}</button>
  </>;
}

function DesktopScreenTile({screen, room, focused, onFocus, onStop}) {
  const [muted, setMuted] = useState(false);
  const tile = useRef(null);
  return <section className="duet-screen-tile" ref={tile} data-focused={focused || undefined}>
    <div className="duet-screen-head">
      <strong>{screen.local ? 'You are sharing' : `${screen.name} is sharing`}</strong>
      <span>{screen.local ? 'Your screen' : screen.audio ? 'With sound' : 'Video only'}</span>
      {!screen.local && screen.audio && <ScreenSound muted={muted} setMuted={setMuted} track={screen.audio} room={room}/>}
      <button type="button" onClick={onFocus}>{focused ? 'Focused' : 'Focus'}</button>
      <button type="button" aria-label={`Full screen ${screen.name}`} onClick={() => tile.current?.requestFullscreen?.().catch(() => {})}>
        <Maximize size={15}/>
      </button>
      {screen.local && <button type="button" onClick={onStop}>Stop</button>}
    </div>
    <ScreenVideo track={screen.track}/>
  </section>;
}

export default function RoomScreen({room, stageNode, screenNode}) {
  const [screenMuted,setScreenMuted] = useState(false);
  const [options,setOptions] = useState(false);
  const [withSound,setWithSound] = useState(false);
  const target = stageNode || screenNode || document.body;
  const [screens,setScreens] = useState([]);
  const [selected,select] = useState('');
  const [compact,minimize] = useState(false);
  const [state,setState] = useState('idle');
  const [error,setError] = useState('');
  // Alerts (incl. Android screen-share unavailable) auto-dismiss:
  // the banner used to sit over the room until manually dismissed.
  useEffect(() => {
    if (!error) return undefined;
    const timer = setTimeout(() => setError(''), 4000);
    return () => clearTimeout(timer);
  }, [error]);
  const [offline,setOffline] = useState(false);
  const [top,setTop] = useState(false);
  const [popped,setPopped] = useState(false);
  const [localTrack,setLocalTrack] = useState(null);
  const [desktopMode,setDesktopMode] = useState('split');
  const [focusedId,setFocusedId] = useState('');
  const current = useRef(null);
  const interrupted = useRef(false);
  const panel = useRef(null);
  const supported = Boolean(navigator.mediaDevices?.getDisplayMedia);
  const live = state === 'live';
  const active = screens.find(s=>s.id===selected) || screens[0];

  const canPop = document.pictureInPictureEnabled && HTMLVideoElement.prototype.requestPictureInPicture;

  async function popOut() {
    const video = panel.current?.querySelector('video');
    if (!video) return;
    try {
      if (document.pictureInPictureElement===video) await document.exitPictureInPicture();
      else await video.requestPictureInPicture();
    } catch { setError('Pop-out unavailable. Wait for playback or use the floating viewer.'); }
  }

  function releaseSound(session, unpublished = false) {
    const audio = session.audio;
    if (!audio) return;
    session.audio = null;
    audio.mediaStreamTrack.removeEventListener('ended',session.audioEnded);
    audio.stop();
    if (!unpublished && session.audioStarted) void room.localParticipant.unpublishTrack(audio).catch(()=>{});
    setWithSound(false);
  }

  function finish(session, unpublished = false) {
    if (!session || current.current !== session) return;
    current.current = null;
    releaseSound(session);
    if (session.android) {
      // Stop native capture (app stop, room leave, unmount, revoke).
      // Idempotent in native; also unblocks a consent-dialog wait.
      session.expectingNative = false;
      session.nativeResolve?.({ok:false,cancelled:true});
      if (typeof window !== 'undefined' && window.__duetScreenFrame === session.frameHandler) {
        delete window.__duetScreenFrame;
      }
      try { nativeScreenShareBridge()?.stopScreenShare(); } catch { /* bridge gone */ }
    }
    if (session.track) {
      session.track.mediaStreamTrack.removeEventListener('ended',session.ended);
      session.track.stop();
      // LiveKit waits for an in-flight publish before unpublishing the track.
      // Android publishes the canvas MediaStreamTrack directly.
      if (!unpublished) void room.localParticipant.unpublishTrack(session.publishTarget || session.track).catch(()=>{});
    }
    setLocalTrack(null);
    setState('idle');
  }
  const stop = () => finish(current.current);

  useEffect(() => {
    let disposed = false;
    function refresh() {
      if (disposed || interrupted.current) return;
      const next = [];
      for (const participant of room.remoteParticipants?.values() || []) {
        const pub = participant.getTrackPublication('screen_share');
        if (pub?.track && !pub.isMuted && pub.track.mediaStreamTrack?.readyState !== 'ended') {
          const sound = participant.getTrackPublication('screen_share_audio');
          const audio = !sound?.isMuted && sound?.track?.kind==='audio' ? sound.track : null;
          next.push({audio,pub,track:pub.track,id:participant.identity,name:participant.name || 'Listener'});
        }
      }
      setScreens(next);
      if (!next.length) { minimize(false); select(''); }
    }
    function lost() {
      interrupted.current = true;
      setOffline(true);
      setOptions(false);
      stop();
      setScreens([]);
    }
    function restored() {
      interrupted.current = false;
      setOffline(false);
      refresh();
    }
    function revoked(pub) {
      const session = current.current;
      if (session?.track && (session.track === pub.track
        || session.track.mediaStreamTrack === pub.track?.mediaStreamTrack)) finish(session,true);
      else if (session?.audio && session.audio===pub.track) releaseSound(session,true);
    }
    // LiveKit emits unsubscribe before clearing publication.track.
    const afterRemoval = () => queueMicrotask(refresh);
    const handlers = {
      trackSubscribed:refresh, trackUnsubscribed:afterRemoval, trackUnpublished:afterRemoval,
      participantDisconnected:afterRemoval, trackMuted:refresh, trackUnmuted:refresh,
      localTrackUnpublished:revoked, reconnected:restored,
      reconnecting:lost, signalReconnecting:lost, disconnected:lost,
    };
    for (const [name,fn] of Object.entries(handlers)) room.on(name,fn);
    window.addEventListener('pagehide',stop);
    // Native Android capture events: notification Stop / system revoke
    // must unpublish here; a late consent approval after the user
    // cancelled in-app must not leave capture running orphaned.
    const onNativeScreenShare = (event) => {
      const detail = event.detail || {};
      const session = current.current;
      if (detail.state === 'stopped' && session?.android) finish(session);
      else if (detail.state === 'started' && !session?.expectingNative) {
        try { nativeScreenShareBridge()?.stopScreenShare(); } catch { /* ignore */ }
      }
    };
    window.addEventListener('duet:native-screen-share', onNativeScreenShare);
    if (room.state && room.state!=='connected') lost(); else restored();
    return () => {
      disposed = true;
      for (const [name,fn] of Object.entries(handlers)) room.off?.(name,fn);
      window.removeEventListener('pagehide',stop);
      window.removeEventListener('duet:native-screen-share', onNativeScreenShare);
      stop();
    };
  },[room]);

  useEffect(() => {
    for (const screen of screens) {
      screen.pub.setEnabled?.(isDesktopApp ? desktopMode !== 'hidden' : (!compact && screen === active));
    }
  },[screens,active,compact,desktopMode]);

  useEffect(() => {
    const video = panel.current?.querySelector('video');
    setPopped(false);
    if (!video) return;
    const enter = () => setPopped(true);
    const leave = () => setPopped(false);
    video.addEventListener('enterpictureinpicture',enter);
    video.addEventListener('leavepictureinpicture',leave);
    return () => {
      video.removeEventListener('enterpictureinpicture',enter);
      video.removeEventListener('leavepictureinpicture',leave);
      if (document.pictureInPictureElement === video) void document.exitPictureInPicture().catch(()=>{});
    };
  },[active?.track,compact,target]);

  async function start(sound, { allowSystemAudio = false } = {}) {
    setOptions(false);
    if (current.current || interrupted.current) return;
    const session = {};
    current.current = session;
    setError('');
    setState('choosing');
    try {
      const tracks = await room.localParticipant.createScreenTracks({
        audio:sound, selfBrowserSurface:'exclude',systemAudio:allowSystemAudio ? 'include' : 'exclude',contentHint:'motion',
        resolution:{width:1280,height:720,frameRate:30},
      });
      const track = tracks.find(t=>t.kind==='video');
      if (current.current!==session || !track || track.mediaStreamTrack.readyState==='ended') {
        tracks.forEach(t=>t.stop());
        if (current.current!==session) return;
        throw new Error();
      }
      // Browser capture hints can be ignored. Broadcast tab audio by default,
      // and monitor/system audio only when explicitly opted in for Entire screen.
      const surface = track.mediaStreamTrack.getSettings?.().displaySurface;
      const allowAudio = surface === 'browser' || (allowSystemAudio && surface === 'monitor');
      const audio = sound && allowAudio && tracks.find(t=>t.kind==='audio' && t.mediaStreamTrack.readyState!=='ended');
      for (const other of tracks) if (other!==track && other!==audio) other.stop();
      session.track = track;
      setLocalTrack(track);
      session.audio = audio;
      session.audioEnded = () => releaseSound(session);
      if (audio) audio.mediaStreamTrack.addEventListener('ended',session.audioEnded,{once:true});
      session.ended = () => finish(session);
      track.mediaStreamTrack.addEventListener('ended',session.ended,{once:true});
      setState('publishing');
      await room.localParticipant.publishTrack(track,{
        source:'screen_share',simulcast:false,screenShareEncoding:{maxBitrate:2200000,maxFramerate:30},
      });
      if (current.current!==session) return;
      if (session.audio) {
        session.audioStarted = true;
        try {
          await room.localParticipant.publishTrack(audio,{source:'screen_share_audio'});
        } catch {
          releaseSound(session);
        }
        if (current.current!==session) return;
      }
      setWithSound(Boolean(session.audio));
      if (sound && !session.audio) {
        setError(allowSystemAudio
          ? 'Sharing video only. Check “Share system audio” in Chrome/Edge when choosing your entire screen.'
          : 'Sharing video only. To include sound, share a tab with tab audio enabled.');
      }
      setState('live');
    } catch (e) {
      if (current.current!==session) return;
      stop();
      if (e.name!=='AbortError') setError(e.name==='NotAllowedError'
        ? 'Screen sharing cancelled or blocked. Check browser permissions.'
        : 'Unable to share. Rejoin the room and try again.');
    }
  }

  const desktopScreens = [
    ...screens.map(screen => ({...screen, local:false})),
    ...(localTrack ? [{id:'local-screen', name:'You', track:localTrack, audio:null, local:true}] : []),
  ];
  const focusedScreen = desktopScreens.find(screen => screen.id === focusedId) || desktopScreens[0];
  // Real Android screen share: native MediaProjection capture ->
  // JPEG frames over the bridge -> canvas track -> same LiveKit
  // screen_share publication web uses, so viewers need no changes.
  async function startAndroid(bridge) {
    if (current.current || interrupted.current) return;
    const session = {android:true, expectingNative:true, dataSaver:isDataSaverOn()};
    current.current = session;
    setError('');
    setState('choosing');
    const started = await new Promise((resolve) => {
      session.nativeResolve = resolve;
      session.nativeListener = (event) => {
        const detail = event.detail || {};
        if (detail.state === 'started') resolve({ok:true, width:detail.width, height:detail.height});
        else if (detail.state === 'denied') resolve({ok:false, denied:true});
        else if (detail.state === 'error') resolve({ok:false, message:detail.message});
      };
      window.addEventListener('duet:native-screen-share', session.nativeListener);
      try { bridge.startScreenShare(session.dataSaver); }
      catch { resolve({ok:false}); }
    });
    window.removeEventListener('duet:native-screen-share', session.nativeListener);
    session.expectingNative = false;
    if (current.current !== session) {
      // Cancelled while the consent dialog was open; native capture
      // (if it just started) is stopped by the orphan guard / here.
      try { bridge.stopScreenShare(); } catch { /* ignore */ }
      return;
    }
    if (!started.ok) {
      current.current = null;
      setState('idle');
      if (!started.cancelled) {
        setError(started.denied
          ? 'Screen sharing cancelled. Tap share and allow the system dialog to share your screen.'
          : started.message || 'Unable to share. Rejoin voice and try again.');
      }
      return;
    }
    try {
      const canvasTrack = createScreenCanvasTrack({width:started.width, height:started.height});
      session.canvasTrack = canvasTrack;
      session.frameHandler = (base64) => canvasTrack.drawFrame(base64);
      window.__duetScreenFrame = session.frameHandler;
      const mediaStreamTrack = canvasTrack.mediaStreamTrack;
      if (!mediaStreamTrack) throw new Error('No canvas track');
      session.track = {kind:'video', mediaStreamTrack, stop:() => canvasTrack.stop()};
      session.publishTarget = mediaStreamTrack;
      session.ended = () => finish(session);
      mediaStreamTrack.addEventListener?.('ended', session.ended, {once:true});
      setLocalTrack(session.track);
      setState('publishing');
      await room.localParticipant.publishTrack(mediaStreamTrack, {
        source:'screen_share', simulcast:false,
        screenShareEncoding:{
          maxBitrate:session.dataSaver ? 600000 : 1500000,
          maxFramerate:session.dataSaver ? 8 : 15,
        },
      });
      if (current.current !== session) return;
      setWithSound(false);
      setState('live');
    } catch {
      if (current.current === session) {
        finish(session);
        setError('Unable to share. Rejoin voice and try again.');
      }
    }
  }

  const androidBridge = nativeScreenShareBridge();
  const requestShare = () => {
    if (supported) { setOptions(true); return; }
    if (androidBridge) { void startAndroid(androidBridge); return; }
    // No getDisplayMedia and no native bridge (older app / browser):
    // keep the option visible and say so plainly.
    setError('Screen sharing is not available here — join from a browser, PC, or the updated Android app to share.');
  };
  useEffect(() => {
    const onRequest = () => requestShare();
    window.addEventListener('duet:screen-share-request', onRequest);
    return () => window.removeEventListener('duet:screen-share-request', onRequest);
  });
  const sharing = state !== 'idle';
  const control = <button type="button" className="room-button room-tool-icon screen-start"
    data-screen-state={state}
    disabled={offline}
    aria-label={live ? 'Stop sharing screen' : sharing ? 'Cancel screen share' : 'Share screen'}
    title={live ? 'Sharing your screen · Stop' : sharing ? 'Starting screen share…' : 'Share screen'}
    onClick={() => { if (sharing) stop(); else requestShare(); }}>
    {live ? <MonitorOff size={18}/> : <MonitorUp size={18}/>}
  </button>;
  return <>
    {options && createPortal(<ShareOptions cancel={()=>setOptions(false)} start={start}/>,document.body)}
    {(state==='idle' || androidBridge) && (stageNode ? createPortal(control,stageNode) : control)}
    {createPortal(<>
      {state!=='idle' && <button type="button" className="screen-stop" onClick={stop}>
        <MonitorOff size={17}/>{live ? (withSound?'Sharing with sound · Stop':androidBridge?'Sharing your screen · Stop':'Video only · Stop') : 'Cancel screen share'}
      </button>}
      {error && <div className="screen-alert" role="alert">{error}<button onClick={()=>setError('')}>Dismiss</button></div>}
    </>,stageNode || document.body)}
{isDesktopApp && desktopScreens.length > 0 && createPortal(
      <aside className="screen-view duet-desktop-screens" aria-label="Shared screens">
        <div className="duet-screen-toolbar">
          <strong>{desktopScreens.length} screen{desktopScreens.length === 1 ? '' : 's'} sharing</strong>
          <button type="button" aria-pressed={desktopMode === 'split'} onClick={() => setDesktopMode('split')}>Split view</button>
          <button type="button" aria-pressed={desktopMode === 'focus'} onClick={() => setDesktopMode('focus')}>Focus</button>
          <button type="button" aria-pressed={desktopMode === 'hidden'} onClick={() => setDesktopMode(desktopMode === 'hidden' ? 'split' : 'hidden')}>
            {desktopMode === 'hidden' ? 'Show screens' : 'Hide screens'}
          </button>
        </div>
        <div className="duet-screen-grid" data-mode={desktopMode} data-count={Math.min(desktopScreens.length, 4)}
          style={{'--duet-screen-columns': desktopScreens.length === 1 ? 1 : 2}}>
          {desktopScreens.map(screen => <DesktopScreenTile
            key={screen.id}
            screen={screen}
            room={room}
            focused={desktopMode === 'focus' && focusedScreen?.id === screen.id}
            onFocus={() => { setFocusedId(screen.id); setDesktopMode('focus'); }}
            onStop={stop}
          />)}
        </div>
      </aside>, target)}
    {!isDesktopApp && active && createPortal(<aside className="screen-view" ref={panel} data-compact={compact} data-top={top} data-popped={popped} aria-label="Room screen share">
        <div>
          {screens.length>1 ? <select aria-label="Choose shared screen" value={active.id} onChange={e=>select(e.target.value)}>
            {screens.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}
          </select> : <strong>{active.name} is sharing</strong>}
          {!compact && active.audio && <ScreenSound muted={screenMuted} setMuted={setScreenMuted} key={active.id} track={active.audio} room={room}/>}
          {target!==screenNode && <button type="button" aria-label={top?'Move viewer down':'Move viewer up'} onClick={()=>setTop(!top)}><ArrowUpDown size={15}/></button>}
          {!compact && canPop && <button type="button" aria-label={popped?'Return video':'Pop out screen'} title="Picture in picture" onClick={popOut}>
            <PictureInPicture2 size={17}/>
          </button>}
          {!compact && !popped && document.fullscreenEnabled && <button aria-label="Toggle full screen" onClick={()=>{
            const request = document.fullscreenElement ? document.exitFullscreen() : panel.current.requestFullscreen();
            request?.catch(()=>setError('Full screen unavailable. Use the video controls.'));
          }}><Maximize size={16}/></button>}
          <button aria-label={compact?'Show screen':'Minimize screen'} onClick={()=>{
            if (document.fullscreenElement===panel.current) void document.exitFullscreen().catch(()=>{});
            minimize(!compact);
          }}>{compact?'Watch':<Minus size={16}/>}</button>
        </div>
        {popped && <button className="screen-return" onClick={popOut}>Return video to Duet</button>}
        {!compact && <ScreenVideo track={active.track}/>}
        {live && <button className="screen-fullscreen-stop" onClick={stop}>Stop sharing my screen</button>}
    </aside>,target)}
  </>;
}
