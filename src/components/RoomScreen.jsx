import React, {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {MonitorUp, MonitorOff, Maximize, Minus} from 'lucide-react';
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
  const current = useRef(null);
  const panel = useRef(null);
  const supported = Boolean(navigator.mediaDevices?.getDisplayMedia);
  const live = state === 'live';
  const active = screens.find(s=>s.id===selected) || screens[0];

  function release(track) {
    track.stop();
    void room.localParticipant.unpublishTrack(track).catch(()=>{});
  }
  function stop() {
    const session = current.current;
    current.current = null;
    if (session?.track) {
      session.track.mediaStreamTrack.removeEventListener('ended',stop);
      release(session.track);
    }
    setState('idle');
  }
  useEffect(() => {
    function refresh() {
      const next = [];
      for (const participant of room.remoteParticipants?.values() || []) {
        const pub = participant.getTrackPublication('screen_share');
        if (pub?.track && !pub.isMuted) next.push({track:pub.track,id:participant.identity,name:participant.name || 'Listener'});
      }
      setScreens(next);
      if (!next.length) minimize(false);
    }
    function interrupted() {
      stop();
      setScreens([]);
    }
    const events = ['trackSubscribed','trackUnsubscribed','participantDisconnected','trackMuted','trackUnmuted','reconnected'];
    const lost = ['reconnecting','signalReconnecting','disconnected'];
    events.forEach(e=>room.on(e,refresh));
    lost.forEach(e=>room.on(e,interrupted));
    window.addEventListener('pagehide',stop);
    refresh();
    return () => {
      events.forEach(e=>room.off?.(e,refresh));
      lost.forEach(e=>room.off?.(e,interrupted));
      window.removeEventListener('pagehide',stop);
      stop();
    };
  },[room]);
  async function start() {
    if (current.current) return;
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
      track.mediaStreamTrack.addEventListener('ended',stop,{once:true});
      setState('publishing');
      await room.localParticipant.publishTrack(track,{
        source:'screen_share',simulcast:false,screenShareEncoding:{maxBitrate:2200000,maxFramerate:30},
      });
      if (current.current!==session) { release(track); return; }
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
    aria-label="Share screen" title="Share screen with the room (video only)" onClick={start}>
    <MonitorUp size={18}/>
  </button>;
  return <>
    {state==='idle' && (stageNode ? createPortal(control,stageNode) : control)}
    {createPortal(<>
      {state!=='idle' && <button type="button" className="screen-stop" onClick={stop}>
        <MonitorOff size={17}/>{live ? 'Sharing screen · Stop' : 'Cancel screen share'}
      </button>}
      {error && <div className="screen-alert" role="alert">{error}<button onClick={()=>setError('')}>Dismiss</button></div>}
      {active && <aside className="screen-view" ref={panel} data-compact={compact} aria-label="Room screen share">
        <div>
          {screens.length>1 ? <select aria-label="Choose shared screen" value={active.id} onChange={e=>select(e.target.value)}>
            {screens.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}
          </select> : <strong>{active.name} is sharing</strong>}
          {!compact && document.fullscreenEnabled && <button aria-label="Toggle full screen" onClick={()=>{
            const request = document.fullscreenElement ? document.exitFullscreen() : panel.current.requestFullscreen();
            request?.catch(()=>setError('Full screen unavailable. Use the video controls.'));
          }}><Maximize size={16}/></button>}
          <button aria-label={compact?'Show screen':'Minimize screen'} onClick={()=>{
            if (document.fullscreenElement===panel.current) void document.exitFullscreen();
            minimize(!compact);
          }}>{compact?'Watch':<Minus size={16}/>}</button>
        </div>
        {!compact && <ScreenVideo track={active.track}/>}
      </aside>}
    </>,stageNode || document.body)}
  </>;
}
