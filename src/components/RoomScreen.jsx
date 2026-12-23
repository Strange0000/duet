import React, {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {MonitorUp, MonitorOff, Maximize, Minus, PictureInPicture2, ArrowUpDown} from 'lucide-react';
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

export default function RoomScreen({room, stageNode}) {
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

  function finish(session, unpublished = false) {
    if (!session || current.current !== session) return;
    current.current = null;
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
          next.push({pub,track:pub.track,id:participant.identity,name:participant.name || 'Listener'});
        }
      }
      setScreens(next);
      if (!next.length) { minimize(false); select(''); }
    }
    function lost() {
      interrupted.current = true;
      setOffline(true);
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
  },[active?.track,compact,stageNode]);

  async function start() {
    if (current.current || interrupted.current) return;
    const session = {};
    current.current = session;
    setError('');
    setState('choosing');
    try {
      const tracks = await room.localParticipant.createScreenTracks({
        audio:false, selfBrowserSurface:'exclude',systemAudio:'exclude',contentHint:'motion',
        resolution:{width:1280,height:720,frameRate:30},
      });
      const track = tracks.find(t=>t.kind==='video');
      for (const other of tracks) if (other!==track) other.stop();
      if (current.current!==session) { track?.stop(); return; }
      if (!track || track.mediaStreamTrack.readyState==='ended') throw new Error();
      session.track = track;
      session.ended = () => finish(session);
      track.mediaStreamTrack.addEventListener('ended',session.ended,{once:true});
      setState('publishing');
      await room.localParticipant.publishTrack(track,{
        source:'screen_share',simulcast:false,screenShareEncoding:{maxBitrate:2200000,maxFramerate:30},
      });
      if (current.current!==session) return;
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
    disabled={offline} aria-label="Share screen" title="Share screen with the room (video only)" onClick={start}>
    <MonitorUp size={18}/>
  </button>;
  return <>
    {state==='idle' && (stageNode ? createPortal(control,stageNode) : control)}
    {createPortal(<>
      {state!=='idle' && <button type="button" className="screen-stop" onClick={stop}>
        <MonitorOff size={17}/>{live ? 'Sharing screen · Stop' : 'Cancel screen share'}
      </button>}
      {error && <div className="screen-alert" role="alert">{error}<button onClick={()=>setError('')}>Dismiss</button></div>}
      {active && <aside className="screen-view" ref={panel} data-compact={compact} data-top={top} data-popped={popped} aria-label="Room screen share">
        <div>
          {screens.length>1 ? <select aria-label="Choose shared screen" value={active.id} onChange={e=>select(e.target.value)}>
            {screens.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}
          </select> : <strong>{active.name} is sharing</strong>}
          <button type="button" aria-label={top?'Move viewer down':'Move viewer up'} onClick={()=>setTop(!top)}><ArrowUpDown size={15}/></button>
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
      </aside>}
    </>,stageNode || document.body)}
  </>;
}
