import { displayHandle } from './CommunityIdentity';
import LoadingState from './LoadingState';
import { dedupeBy } from '../utils/dedupe';
import React, { useEffect, useState } from 'react';
import { Bookmark, Check, Disc3, Headphones, Send, Users, X } from 'lucide-react';
import { communityRequest, useCommunityData, useCommunitySession, useCommunitySessionLoad } from '../services/communityClient';
import { LoadMore, mergePage } from './LoadMore';
import { useFeature } from '../services/features';
import { CommunityAvatar, profilePath, SongPicker } from './CommunityPage';
import './MusicFriends.css';

// 1.0.33: Friends | Requests | Dedications (Received/Sent/Memories live
// inside Dedications; old ?view=received|sent|saved links still work).
const tabs = [['friends', 'Friends'], ['requests', 'Requests'], ['received', 'Dedications']];
const dedicationViews = [['received', 'Received'], ['sent', 'Sent'], ['saved', 'Memories']];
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
  const [compareTimedOut, setCompareTimedOut] = useState(false);
  useEffect(() => {
    if (data || error) return undefined;
    const timer = setTimeout(() => setCompareTimedOut(true), 8000);
    return () => clearTimeout(timer);
  }, [data, error]);
  if (!data) {
    if (error) return <p role="status">{error}</p>;
    if (compareTimedOut) return <p role="status">Comparison is taking long — it will appear here when ready.</p>;
    return <p role="status">Comparing music…</p>;
  }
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
  const [extra, setExtra] = useState([]);
  const [extraHasMore, setExtraHasMore] = useState(null);
  async function save(item) {
    try {
      await communityRequest('/dedications/' + item.id, token, { method: 'PUT', body: { saved: !item.saved } });
      setExtra((previous) => previous.map((entry) => entry.id === item.id ? { ...entry, saved: !item.saved } : entry));
      refresh();
    } catch (e) { setFailure(e.message); }
  }
  if (!data) return <p role="status">{error || 'Loading dedications…'}</p>;
  const items = mergePage(data.items, extra, (item) => item.id);
  return <div className="mf-mail">
    {id && <a href="/friends?view=received">All received songs</a>}
    {failure && <p role="alert">{failure}</p>}
    {!items.length && <p>{view === 'saved' ? 'Save a dedication to keep it here.' : 'No dedications here yet.'}</p>}
    {items.map(item => {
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
    <LoadMore hasMore={extraHasMore ?? data.hasMore} label="Load more songs" onLoad={async () => {
      const offset = data.items.length + extra.length;
      const page = await communityRequest('/dedications?view=' + view + '&offset=' + offset + '&limit=50', token);
      setExtra((previous) => mergePage(previous, page.items, (item) => item.id));
      setExtraHasMore(page.hasMore);
    }} />
  </div>;
}

function Requests({ token, onAccept }) {
  const { data, error, refresh } = useCommunityData('/friends/requests', token, { pollMs: 15000 });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [extra, setExtra] = useState([]);
  const [extraHasMore, setExtraHasMore] = useState(null);
  async function accept(handle) {
    setBusy(true);
    setFailure('');
    try {
      await communityRequest('/profiles/' + encodeURIComponent(handle) + '/follow', token,
        { method: 'PUT', body: { action: 'follow' } });
      setExtra((previous) => previous.filter((person) => person.handle !== handle));
      refresh();
      onAccept();
    } catch (e) { setFailure(e.message); }
    finally { setBusy(false); }
  }
  if (error) return <p role="alert">{error}</p>;
  const requests = mergePage(data?.requests ?? [], extra, (person) => person.handle);
  if (!requests.length) return null;
  return <section className="mf-requests">
    <h3>Friend requests</h3>
    <p>These listeners follow you. Follow back to become friends.</p>
    {failure && <p role="alert">{failure}</p>}
    <ul>{requests.map(person => <li key={person.handle}>
      <a href={profilePath(person.handle)}>{person.name}{displayHandle(person) ? ` · ${displayHandle(person)}` : ''}</a>
      <button className="studio-app-button" disabled={busy} onClick={() => accept(person.handle)}>Follow back</button>
    </li>)}</ul>
    <LoadMore hasMore={extraHasMore ?? data.hasMore} label="Load more requests" onLoad={async () => {
      const offset = data.requests.length + extra.length;
      const page = await communityRequest('/friends/requests?offset=' + offset + '&limit=100', token);
      setExtra((previous) => mergePage(previous, page.requests, (person) => person.handle));
      setExtraHasMore(page.hasMore);
    }} />
  </section>;
}

export default function MusicFriends({ onStart }) {
  const session = useCommunitySession();
  const sessionLoad = useCommunitySessionLoad();
  const [extraFriends, setExtraFriends] = useState([]);
  const [extraFriendsHasMore, setExtraFriendsHasMore] = useState(null);
  const token = session?.access_token;
  const messaging = useFeature('dedications');
  const live = useFeature('live');
  const feed = useFeature('community');
  const params = new URLSearchParams(location.search);
  const view = messaging && [...tabs, ...dedicationViews].some(([key]) => key === params.get('view')) ? params.get('view') : 'friends';
  const [selected, select] = useState(params.get('with'));
  const { data, error, refresh } = useCommunityData(token ? '/friends' : null, token, { pollMs: 15000 });
  const friends = dedupeBy(mergePage(data?.friends || [], extraFriends, (f) => f.handle), (f) => f.handle).map(f => live ? f : { ...f, room: null }).sort((a,b) => Number(!!b.room) - Number(!!a.room) || a.name.localeCompare(b.name) || a.handle.localeCompare(b.handle));
  const handle = selected || friends[0]?.handle;
  const friend = friends.find(f => f.handle === handle);
  return <main className="social-page mf-page">
    <header><h1>Friends</h1>{feed && <a href="/community">Explore community</a>}</header>
    {!token ? session === undefined ? <p>Loading…</p>
        : sessionLoad.error ? <div role="alert"><p>{sessionLoad.error}</p>
            <button type="button" onClick={() => sessionLoad.retry?.()}>Retry loading account</button></div>
        : <p><a href="/sign-in">Sign in</a> to listen with your friends.</p> : <>
      {messaging && <nav aria-label="Friends sections">{tabs.map(([key,label]) => <a key={key} aria-current={(view === key || (key === 'received' && dedicationViews.some(([v]) => v === view))) ? 'page' : undefined} href={'/friends?view=' + key}>{label}</a>)}</nav>}
      {messaging && dedicationViews.some(([v]) => v === view) && (
        <nav aria-label="Dedications sections" className="mf-subtabs">{dedicationViews.map(([key,label]) => <a key={key} aria-current={view === key ? 'page' : undefined} href={'/friends?view=' + key}>{label}</a>)}</nav>
      )}
      {error && <p role="alert">{error}</p>}
      {view === 'requests' ? <><Requests token={token} onAccept={refresh}/>{!data && !error && <LoadingState label="Loading friends…" onRetry={refresh} />}</>
      : view !== 'friends' ? <Mail {...{ view, token, friends, onStart }} id={params.get('id')}/> :
      <div className="mf-layout">
        <section><Requests token={token} onAccept={refresh}/><h3>Friend activity</h3>
          <p>Follow each other to connect.{live && ' In a public room, open Share invite and choose Show in Friends.'}</p>
          {!data && !error && <LoadingState label="Loading friends…" onRetry={refresh} />}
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
              <small>{f.room ? (f.room.playing ? 'Playing · ' : 'Paused · ') + (f.room.track?.title || f.room.roomName) : (displayHandle(f) || 'Listener')}</small></span>
              {f.room?.playing && <span className="mf-eq" aria-hidden="true"><i/><i/><i/></span>}
            </button>
            {f.room && (f.room.full ? <small>Full</small> : <a href={'/room/' + f.room.roomCode}>{f.room.requireApproval ? 'Ask to join' : 'Join'}</a>)}
          </li>)}</ul>
          <LoadMore hasMore={extraFriendsHasMore ?? data?.hasMore} label="Load more friends" onLoad={async () => {
            const offset = (data?.friends.length ?? 0) + extraFriends.length;
            const page = await communityRequest('/friends?offset=' + offset + '&limit=100', token);
            setExtraFriends((previous) => mergePage(previous, page.friends, (f) => f.handle));
            setExtraFriendsHasMore(page.hasMore);
          }} />
        </section>
        {handle && <Comparison key={handle} {...{ handle, friend, token, onStart, messaging }}/>}
      </div>}
    </>}
  </main>;
}
