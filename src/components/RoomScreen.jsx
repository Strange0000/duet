import React, {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Volume2, VolumeX, MonitorUp, MonitorOff, Maximize, Minus, PictureInPicture2, ArrowUpDown} from 'lucide-react';
import './RoomScreen.css';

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
  const [sound, setSound] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    if (node.showModal) node.showModal();
    else node.open = true;
    return () => node.close?.();
  }, []);
  return <dialog className="screen-options" ref={dialog} aria-labelledby="share-title" onCancel={cancel}>
    <MonitorUp size={28}/>
    <h2 id="share-title">Share your screen</h2>
    <p>Everyone connected to room voice can see what you choose. Share only content you have permission to show.</p>
    <label><input type="checkbox" checked={sound} onChange={e=>setSound(e.target.checked)}/> Include tab audio</label>
    <p>{sound ? 'Choose a browser tab and allow tab audio in the next window. If unavailable, only video will be shared.' : 'Video only. Your microphone settings stay the same.'}</p>
    <footer><button onClick={cancel}>Cancel</button><button className="screen-choose" onClick={()=>start(sound)}>Choose screen</button></footer>
  </dialog>;
}

function ScreenSound({track, room, muted, setMuted}) {
  const ref = useRef(null);
  const [blocked,setBlocked] = useState(false);

  useEffect(()=>{
    if (muted) return;
    const el = ref.current;
    let disposed = false;
    track.attach(el);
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
  const [offline,setOffline] = useState(false);
  const [top,setTop] = useState(false);
  const [popped,setPopped] = useState(false);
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
    if (session.track) {
      session.track.mediaStreamTrack.removeEventListener('ended',session.ended);
      session.track.stop();
      // LiveKit waits for an in-flight publish before unpublishing the track.
      if (!unpublished) void room.localParticipant.unpublishTrack(session.track).catch(()=>{});
    }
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
      if (session?.track && session.track === pub.track) finish(session,true);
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
    if (room.state && room.state!=='connected') lost(); else restored();
    return () => {
      disposed = true;
      for (const [name,fn] of Object.entries(handlers)) room.off?.(name,fn);
      window.removeEventListener('pagehide',stop);
      stop();
    };
  },[room]);

  useEffect(() => {
    for (const screen of screens) screen.pub.setEnabled?.(!compact && screen === active);
  },[screens,active,compact]);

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

  async function start(sound) {
    setOptions(false);
    if (current.current || interrupted.current) return;
    const session = {};
    current.current = session;
    setError('');
    setState('choosing');
    try {
      const tracks = await room.localParticipant.createScreenTracks({
        audio:sound, selfBrowserSurface:'exclude',systemAudio:'exclude',contentHint:'motion',
        resolution:{width:1280,height:720,frameRate:30},
      });
      const track = tracks.find(t=>t.kind==='video');
      if (current.current!==session || !track || track.mediaStreamTrack.readyState==='ended') {
        tracks.forEach(t=>t.stop());
        if (current.current!==session) return;
        throw new Error();
      }
      // Browser capture hints can be ignored. Never broadcast window or system audio.
      const tab = track.mediaStreamTrack.getSettings?.().displaySurface === 'browser';
      const audio = sound && tab && tracks.find(t=>t.kind==='audio' && t.mediaStreamTrack.readyState!=='ended');
      for (const other of tracks) if (other!==track && other!==audio) other.stop();
      session.track = track;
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
      if (sound && !session.audio) setError('Sharing video only. To include sound, share a tab with tab audio enabled.');
      setState('live');
    } catch (e) {
      if (current.current!==session) return;
      stop();
      if (e.name!=='AbortError') setError(e.name==='NotAllowedError'
        ? 'Screen sharing cancelled or blocked. Check browser permissions.'
        : 'Unable to share. Rejoin the room and try again.');
    }
  }

  const control = supported && <button type="button" className="room-button room-tool-icon screen-start"
    disabled={offline} aria-label="Share screen" title="Share screen" onClick={()=>setOptions(true)}>
    <MonitorUp size={18}/>
  </button>;
  return <>
    {options && createPortal(<ShareOptions cancel={()=>setOptions(false)} start={start}/>,document.body)}
    {state==='idle' && (stageNode ? createPortal(control,stageNode) : control)}
    {createPortal(<>
      {state!=='idle' && <button type="button" className="screen-stop" onClick={stop}>
        <MonitorOff size={17}/>{live ? (withSound?'Sharing with sound · Stop':'Video only · Stop') : 'Cancel screen share'}
      </button>}
      {error && <div className="screen-alert" role="alert">{error}<button onClick={()=>setError('')}>Dismiss</button></div>}
    </>,stageNode || document.body)}
    {active && createPortal(<aside className="screen-view" ref={panel} data-compact={compact} data-top={top} data-popped={popped} aria-label="Room screen share">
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
