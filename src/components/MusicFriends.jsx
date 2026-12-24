import React, { useState } from 'react';
import { Bookmark, Check, Disc3, Headphones, Send, Users, X } from 'lucide-react';
import { communityRequest, useCommunityData, useCommunitySession } from '../services/communityClient';
import { useFeature } from '../services/features';
import { CommunityAvatar, profilePath, SongPicker } from './CommunityPage';
import './MusicFriends.css';

const tabs = [['friends', 'Listening'], ['received', 'Received'], ['sent', 'Sent'], ['saved', 'Memories']];
const clock = seconds => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');

function Play({ onStart, tracks, seconds = 0, friend, token }) {
  const invites = useFeature('invites');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function start() {
    setBusy(true);
    try { await onStart(tracks, seconds, invites && friend?.handle, token); }
    catch (e) { setError(e.message); setBusy(false); }
  }
  return <><button className="studio-app-button" data-variant="primary" disabled={busy} onClick={start}>
    <Headphones size={17} />{busy ? 'Opening room…' : invites && friend ? 'Play & invite ' + friend.name : 'Start private room'}
  </button>{error && <p role="alert">{error}</p>}</>;
}

function Compose({ friend, token, close }) {
  const [song, pick] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');
  async function send(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const [minutes, seconds] = form.get('moment').split(':').map(Number);
    const when = form.get('when');
    setBusy(true);
    try {
      await communityRequest('/dedications', token, { method: 'POST', body: {
        recipient: friend.handle, song, note: form.get('note'), startSec: minutes * 60 + seconds,
        ...(when && { deliverAt: new Date(when).toISOString() }),
      } });
      setSent(when ? 'Scheduled for ' + new Date(when).toLocaleString() : 'Sent to ' + friend.name);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <section className="mf-compose">
    <header><h2>For {friend.name}</h2><button onClick={close} aria-label="Close dedication"><X size={18}/></button></header>
    {sent ? <p role="status"><Check size={18}/> {sent} · <a href="/friends?view=sent">View sent</a></p> :
      !song ? <SongPicker onPick={pick}/> : <form onSubmit={send}>
        <header><strong>{song.title} · {song.artist}</strong><button type="button" onClick={() => pick(null)}>Change</button></header>
        <label>Private note<textarea name="note" rows={3} maxLength={280} placeholder="This part made me think of you…"/></label>
        <label>Start at (m:ss)<input name="moment" required defaultValue="0:00" pattern="[0-9]{1,3}:[0-5][0-9]"/></label>
        <label>Schedule delivery (optional)<input name="when" type="datetime-local"/></label>
        <small>Leave blank to send now, or pick a local time within 30 days.</small>
        {error && <p role="alert">{error}</p>}
        <button className="studio-app-button" data-variant="primary" disabled={busy}>{busy ? 'Sending…' : 'Send dedication'}</button>
      </form>}
  </section>;
}

function Comparison({ handle, friend, token, onStart, messaging }) {
  const feed = useFeature('community');
  const [compose, setCompose] = useState(false);
  const { data, error } = useCommunityData('/taste/' + encodeURIComponent(handle) + (feed ? '' : '?genresOnly=1'), token);
  if (!data) return <p role="status">{error || 'Comparing music…'}</p>;
  const { peer, genres, artists, score, mix, tracks } = data;
  if (compose) return <Compose friend={peer} token={token} close={() => setCompose(false)}/>;
  return <section className="mf-detail">
    <header><a href={profilePath(handle)}><CommunityAvatar profile={peer}/>{peer.name}</a>
      {friend && messaging && <button className="studio-app-button" onClick={() => setCompose(true)}><Send size={16}/> Dedicate a song</button>}</header>
    <div className="mf-score">
      <h2>{score === null ? 'Discover your overlap' : score + '% in common'}</h2>
      {score !== null && <div className="mf-meter"><span style={{ width: score + '%' }}/></div>}
      <p>{[...genres, ...artists, ...tracks.map(t => t.title)].join(' · ') || (score === null ? 'Add favourite genres or share songs to compare.' : 'Different picks so far. Swap a song to get started.')}</p>
      <small>Based on favourite genres{feed && ' and up to 30 recent public song posts each'}.</small>
    </div>
    {mix.length > 0 && <><h3>Your shared mix</h3>
      <ol>{mix.map(track => <li key={track.title + '|' + track.artist}><strong>{track.title}</strong><span>{track.artist}</span></li>)}</ol>
      <Play tracks={mix} {...{ friend, token, onStart }}/></>}
    {!friend && <small>Follow each other to send dedications and share live activity.</small>}
  </section>;
}

function Mail({ view, token, friends, onStart, id }) {
  const { data, error, refresh } = useCommunityData('/dedications?view=' + view + (id ? '&id=' + encodeURIComponent(id) : ''), token, { pollMs: 15000 });
  const [failure, setFailure] = useState('');
  async function save(item) {
    try {
      await communityRequest('/dedications/' + item.id, token, { method: 'PUT', body: { saved: !item.saved } });
      refresh();
    } catch (e) { setFailure(e.message); }
  }
  if (!data) return <p role="status">{error || 'Loading songs…'}</p>;
  return <div className="mf-mail">
    {id && <a href="/friends?view=received">All received songs</a>}
    {failure && <p role="alert">{failure}</p>}
    {!data.items.length && <p>{view === 'saved' ? 'Save a dedication to keep it here.' : 'No dedications here yet.'}</p>}
    {data.items.map(item => {
      const peer = item.sender || item.recipient;
      const scheduled = new Date(item.deliverAt) > new Date();
      return <article key={item.id}>
        <header><a href={profilePath(peer.handle)}><CommunityAvatar profile={peer}/>{item.sender ? 'From ' : 'To '}{peer.name}</a>
          <small>{scheduled && 'Scheduled · '}{new Date(item.deliverAt).toLocaleString()}</small></header>
        <div className="mf-record"><Disc3 aria-hidden="true"/><div><h2>{item.song.title}</h2><p>{item.song.artist} · {clock(item.startSec)}</p></div></div>
        {item.note && <blockquote>{item.note}</blockquote>}
        <footer>{!scheduled && <Play tracks={[item.song]} seconds={item.startSec} friend={friends.find(f => f.handle === peer.handle)} {...{ token, onStart }}/>}
          {item.sender && <button aria-pressed={item.saved} onClick={() => save(item)}><Bookmark size={16} fill={item.saved ? 'currentColor' : 'none'}/>{item.saved ? 'Saved' : 'Save to memories'}</button>}</footer>
      </article>;
    })}
  </div>;
}

function Requests({ token, onAccept }) {
  const { data, error, refresh } = useCommunityData('/friends/requests', token, { pollMs: 15000 });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  async function accept(handle) {
    setBusy(true);
    setFailure('');
    try {
      await communityRequest('/profiles/' + encodeURIComponent(handle) + '/follow', token,
        { method: 'PUT', body: { action: 'follow' } });
      refresh();
      onAccept();
    } catch (e) { setFailure(e.message); }
    finally { setBusy(false); }
  }
  if (error) return <p role="alert">{error}</p>;
  if (!data?.requests?.length) return null;
  return <section className="mf-requests">
    <h3>Friend requests</h3>
    <p>These listeners follow you. Follow back to become friends.</p>
    {failure && <p role="alert">{failure}</p>}
    <ul>{data.requests.map(person => <li key={person.handle}>
      <a href={profilePath(person.handle)}>{person.name} · @{person.username || person.handle}</a>
      <button className="studio-app-button" disabled={busy} onClick={() => accept(person.handle)}>Follow back</button>
    </li>)}</ul>
  </section>;
}

export default function MusicFriends({ onStart }) {
  const session = useCommunitySession();
  const token = session?.access_token;
  const messaging = useFeature('dedications');
  const live = useFeature('live');
  const feed = useFeature('community');
  const params = new URLSearchParams(location.search);
  const view = messaging && tabs.some(([key]) => key === params.get('view')) ? params.get('view') : 'friends';
  const [selected, select] = useState(params.get('with'));
  const { data, error, refresh } = useCommunityData(token ? '/friends' : null, token, { pollMs: 15000 });
  const friends = (data?.friends || []).map(f => live ? f : { ...f, room: null }).sort((a,b) => Number(!!b.room) - Number(!!a.room));
  const handle = selected || friends[0]?.handle;
  const friend = friends.find(f => f.handle === handle);
  return <main className="social-page mf-page">
    <header><h1>Friends</h1>{feed && <a href="/community">Explore community</a>}</header>
    {!token ? session === undefined ? <p>Loading…</p> : <p><a href="/sign-in">Sign in</a> to listen with your friends.</p> : <>
      {messaging && <nav aria-label="Friends sections">{tabs.map(([key,label]) => <a key={key} aria-current={view === key ? 'page' : undefined} href={'/friends?view=' + key}>{label}</a>)}</nav>}
      {error && <p role="alert">{error}</p>}
      {view !== 'friends' ? <Mail {...{ view, token, friends, onStart }} id={params.get('id')}/> :
      <div className="mf-layout">
        <section><Requests token={token} onAccept={refresh}/><h3>Friend activity</h3>
          <p>Follow each other to connect.{live && ' In a public room, open Share invite and choose Show in Friends.'}</p>
          {!data && !error && <p role="status">Loading friends…</p>}
          {data && !friends.length && (
            <div className="duet-empty-state">
              <span className="duet-empty-icon" aria-hidden="true"><Users size={26} /></span>
              <strong>No friends here yet</strong>
              <p>Follow each other to see what friends are playing and join their rooms.</p>
              {feed ? <a className="studio-app-button" data-variant="primary" href="/community">Find your first friend</a>
                : <p>Use Search to find someone by @username and follow them.</p>}
            </div>
          )}
          <ul>{friends.map(f => <li key={f.handle}>
            <button aria-pressed={handle === f.handle} onClick={() => select(f.handle)}>
              <CommunityAvatar profile={f}/><span><strong>{f.name}</strong>
              <small>{f.room ? (f.room.playing ? 'Playing · ' : 'Paused · ') + (f.room.track?.title || f.room.roomName) : '@' + (f.username || f.handle)}</small></span>
              {f.room?.playing && <span className="mf-eq" aria-hidden="true"><i/><i/><i/></span>}
            </button>
            {f.room && (f.room.full ? <small>Full</small> : <a href={'/room/' + f.room.roomCode}>{f.room.requireApproval ? 'Ask to join' : 'Join'}</a>)}
          </li>)}</ul>
        </section>
        {handle && <Comparison key={handle} {...{ handle, friend, token, onStart, messaging }}/>}
      </div>}
    </>}
  </main>;
}
