import React, {useState, useEffect, useRef} from 'react';
import { X, Download, Share2, Minus, AudioLines } from 'lucide-react';
import { useCommunitySession, communityRequest } from '../services/communityClient';
import { note } from './pitch';
import { capture, resample } from './capture';
import { remember, recent, discard, library } from './history';
import './recorder.css';

function Report({ take, token }) {
  const [result, setResult] = useState('');
  const [tip, setTip] = useState('');
  const worker = useRef();
  const timer = useRef();
  useEffect(() => () => { worker.current?.terminate(); clearTimeout(timer.current); }, []);
  const stats = take.report;
  if (!stats) return <p>Sing a sustained note closer to the mic for a range estimate.</p>;
  async function analyze() {
    setResult('Listening locally…');
    const done = message => {
      worker.current?.terminate();
      clearTimeout(timer.current);
      setResult(message);
    };
    const failed = () => done('Local AI unavailable. Your live pitch report is still here.');
    try {
      worker.current = new Worker(new URL('./analysis.worker.js', import.meta.url), {type:'module'});
      worker.current.onerror = failed;
      worker.current.onmessage = ({data}) => {
        if (!data) return failed();
        done(data.length ? 'AI detected ' + data.map(note).join(' · ') : 'No clear notes detected in the excerpt.');
      };
      timer.current = setTimeout(failed, 45000);
      const samples = await resample(take);
      worker.current.postMessage(samples,[samples.buffer]);
    } catch { failed(); }
  }
  async function coach() {
    setTip('Preparing a suggestion…');
    try {
      const {tip} = await communityRequest('/vocal-coach', token, {method:'POST',body:stats,signal:AbortSignal.timeout(12000)});
      if (!tip) throw new Error();
      setTip(tip);
    } catch { setTip('Online coach unavailable. Try the local exercise above.'); }
  }
  return <section>
    <strong>Vocal range · {note(stats.low)} – {note(stats.high)}</strong>
    <p>{stats.stability}% steady transitions between samples. Melody changes affect this measure. It does not grade accuracy.</p>
    <p>{stats.stability < 65 ? 'Try holding one comfortable note for four beats, then repeat softly.' : 'Sing three nearby notes slowly, keeping the volume even.'}</p>
    {Boolean(take.excerpt?.length) && <><button onClick={analyze} disabled={Boolean(result)}>Analyze notes on device</button>
      <p role="status">{result || 'Basic Pitch checks up to 3 seconds of your voice locally.'}</p></>}
    {token && <details><summary>Optional Gemini coach</summary>
      <p>Send only your two range limits and steadiness percentage to Google. Free tier data may be used to improve its products.</p>
      <button disabled={Boolean(tip)} onClick={coach}>Send stats for one tip</button><p role="status">{tip}</p>
    </details>}
  </section>;
}

function Take({take, token, saved, save, remove, retry}) {
  const [url, setUrl] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const link = URL.createObjectURL(take.blob);
    setUrl(link);
    return () => URL.revokeObjectURL(link);
  }, [take]);
  const ext = take.blob.type.includes('mp4') ? 'm4a' : take.blob.type.includes('ogg') ? 'ogg' : 'webm';
  const filename = 'Duet-' + take.date + '.' + ext;
  async function share() {
    try {
      const files = [new File([take.blob], filename, {type:take.blob.type.split(';')[0]})];
      if (!navigator.canShare?.({files})) throw new Error();
      await navigator.share({files});
    } catch (e) { if (e.name !== 'AbortError') setError('Download the file to share it on this device.'); }
  }
  return <>
    <strong>{take.mixed ? 'Voice + backing' : 'Voice only'} · {new Date(take.date).toLocaleTimeString()}</strong>
    <audio controls src={url || undefined} />
    <div className="take-row">
      <a href={url} download={filename}><Download size={15}/> Download</a>
      {navigator.share && <button onClick={share}><Share2 size={15}/> Share</button>}
      {token && !saved && <button onClick={save}>Save on device</button>}
      <button onClick={retry}>New take</button>
      <button onClick={() => confirm ? remove() : setConfirm(true)}>{confirm ? 'Confirm delete' : 'Delete'}</button>
      {confirm && <button onClick={() => setConfirm(false)}>Cancel</button>}
    </div>
    {error && <p>{error}</p>}
    <Report take={take} token={token}/>
  </>;
}

function Desk({owner,token,impulse,roomPlaying,close}) {
  const [phase,status] = useState('Ready');
  const [file,setFile] = useState(null);
  const [error,fail] = useState('');
  const [mix,setMix] = useState({vocal:1,beat:.55,effect:.1});
  const [compact,setCompact] = useState(false);
  const [reading,setReading] = useState('');
  const [saved,setSaved] = useState([]);
  const [take,setTake] = useState(null);
  const canvas = useRef();
  const engine = useRef();
  const active = phase !== 'Ready';
  const running = ['Recording','Paused'].includes(phase);
  const history = [...recent(owner), ...saved.filter(t => !recent(owner).some(other => other.id === t.id))];
  const blocked = Boolean(file && roomPlaying);
  function storage(action,item) {
    return library(owner,action,item).then(items => {
      setSaved(items);
      if (action === 'delete') { discard(owner,item.id); setTake(null); }
    }).catch(() => fail('Device storage unavailable. Use Download to keep your take.'));
  }
  useEffect(() => {
    if (owner) storage('list');
    const stop = () => engine.current?.stop();
    window.addEventListener('pagehide',stop);
    return () => { window.removeEventListener('pagehide',stop); stop(); };
  }, []);
  useEffect(() => {
    if (blocked && active) { engine.current?.stop(); fail('Room playback started. Your local mix stopped.'); }
  }, [blocked,active]);
  useEffect(() => {
    function escape(e) {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (active) setCompact(c => !c);
      else close();
    }
    window.addEventListener('keydown',escape,true);
    return () => window.removeEventListener('keydown',escape,true);
  }, [active,close]);
  function meter(data,midi,ms) {
    const g = canvas.current?.getContext('2d');
    if (!g) return;
    g.clearRect(0,0,440,52);
    g.strokeStyle = '#dcacff';
    g.lineWidth = 2;
    g.beginPath();
    for (let i=0;i<440;i++) g.lineTo(i,26+Math.min(24,Math.max(-24,data[i*4]*75)));
    g.stroke();
    const secs = Math.floor(ms/1000);
    setReading(Math.floor(secs/60)+':'+String(secs%60).padStart(2,'0')+' · '+(midi == null ? '—' : note(midi)));
  }
  function check() {
    fail('');
    status('Connecting');
    try {
      engine.current = capture({file,impulse,mix,meter,status,fail,finish: item => {
        remember(owner,item);
        setTake(item);
        setCompact(false);
        status('Ready');
      }});
    } catch { status('Ready'); fail('Recording needs a browser with microphone and Web Audio support.'); }
  }
  return <aside className="take-desk" data-mini={compact && active} aria-label="Recording studio" onClick={e => e.stopPropagation()}>
    <div className="take-row">
      <AudioLines size={18}/><strong aria-live="polite">{active ? phase : take ? 'Your take' : 'Recording studio'}</strong>
      {active && <output>{reading}</output>}
      <button className="take-edge" aria-label={active ? 'Toggle compact controls' : 'Close recorder'} onClick={() => active ? setCompact(!compact) : close()}>{active ? compact ? '+' : <Minus size={17}/> : <X size={17}/>}</button>
    </div>
    {take ? <Take key={take.id} take={take} token={token} saved={saved.some(t => t.id === take.id)}
      save={() => storage('save',take)} retry={() => {setTake(null);fail('');}}
      remove={() => { if (saved.some(t => t.id === take.id)) storage('delete',take); else {discard(owner,take.id);setTake(null);} }}/>
    : <>
      <div hidden={compact && active}>
        {!active && <><p>Wear headphones. Only your mic and a file you have permission to use can be recorded. Room streams stay out of the mix.</p>
          <label className="take-file">{file ? file.name : '+ Choose backing audio'}<input type="file" accept="audio/*" onChange={e => setFile(e.target.files[0] || null)}/></label>
          {file && <button onClick={() => setFile(null)}>Remove backing</button>}</>}
        <p>{file ? 'Voice + local backing' : 'Voice only'} · 10 min limit · No upload</p>
        {blocked && <p>Pause room playback before using a local backing track, or choose voice only.</p>}
        {Object.entries({vocal:'Voice',beat:'Backing',effect:'Echo / reverb'}).map(([key,label]) => key === 'beat' && !file ? null :
          <label key={key}>{label}<input type="range" min="0" max={key === 'vocal' ? 1.5 : 1} step=".05" value={mix[key]} onChange={e => {
            const next = {...mix,[key]:Number(e.target.value)};
            setMix(next); if (active) engine.current?.levels(next);
          }}/>{Math.round(100*mix[key])}%</label>)}
      </div>
      {active && <canvas width="440" height="52" ref={canvas} aria-label="Microphone waveform"/>}
      <div className="take-row">
        {!active && <button className="take-main" disabled={blocked || !globalThis.MediaRecorder || !navigator.mediaDevices?.getUserMedia} onClick={check}>Check microphone</button>}
        {phase === 'Check mic' && <button className="take-main" onClick={() => engine.current.begin()}>Record in 3s</button>}
        {running && <button onClick={() => engine.current.pause()}>{phase === 'Paused' ? 'Resume' : 'Pause'}</button>}
        {active && <button className="take-stop" disabled={phase === 'Finishing'} onClick={() => engine.current.stop()}>{running ? 'Stop' : 'Cancel'}</button>}
      </div>
      {(!globalThis.MediaRecorder || !navigator.mediaDevices?.getUserMedia) && <p>Recording is unavailable in this browser.</p>}
    </>}
    {error && <p role="alert">{error}</p>}
    {!active && <><p>The latest 3 drafts stay in this tab until reload. {owner ? 'Saved takes stay in this browser for your account.' : 'Download to keep a take.'}</p>
      {history.length > 0 && <details><summary>My takes ({history.length})</summary>{history.map(t => <button key={t.id} onClick={() => setTake(t)}>{new Date(t.date).toLocaleString()} · {saved.some(s => s.id === t.id) ? 'Saved' : 'Draft'}</button>)}</details>}</>}
  </aside>;
}

export default function Recorder(props) {
  const session = useCommunitySession();
  if (session === undefined) return <aside className="take-desk">Checking account… <button onClick={props.close}>Close</button></aside>;
  const owner = session?.user?.id || null;
  return <Desk key={owner || 'guest'} owner={owner} token={session?.access_token} {...props}/>;
}
