import { CommunityScope } from '../services/communityScope';
import { clearIntentKey, intentKey } from '../services/idempotency';
import { feedViewer } from '../services/startup';
import { useScreenReady } from '../services/useScreenReady';
import { useDestinationEnabled, useFeature } from '../services/features';
import React, { useEffect, useId, useRef, useState } from 'react';
import { Bell, Bookmark, Camera, ChevronDown, Disc3, Headphones, Heart, MessageCircle, Music2, Search, Share2, Video, X } from 'lucide-react';
import { INITIAL_TRACKS } from '../data/mockTracks';
import { TRENDING_TRACKS } from '../data/trendingTracks';
import { coverArt } from '../utils/coverArt';
import { searchMusicBackend } from '../services/apiClient';
import { communityPhoto, communityRequest, shareCommunityPath, useCommunityData, useCommunitySession, useCommunitySessionLoad } from '../services/communityClient';
import { LoadMore, mergePage } from './LoadMore';
import { MOOD_FILTERS, matchesMood } from '../services/moodFilter';
export { MOOD_FILTERS, matchesMood };
import { CommunityAvatar, profilePath, postLink } from './CommunityIdentity';
export { CommunityAvatar, profilePath, postLink };
import './Community.css';
import LoadingState from './LoadingState';
import { dedupeById } from '../utils/dedupe';

const postPath = (id) => '/posts/' + encodeURIComponent(id);
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const photoTypes = ['image/jpeg', 'image/png', 'image/webp'];

export function ShareControl({ path, label }) {
  const [feedback, setFeedback] = useState(null);
  return <div className="social-share">
    <button type="button" onClick={async () => setFeedback(await shareCommunityPath(path))}><Share2 size={16} aria-hidden="true" /> {label}</button>
    {feedback === '' && <span role="status">Link copied.</span>}
    {feedback && <input aria-label="Copy this link" readOnly value={feedback} onFocus={(event) => event.target.select()} />}
  </div>;
}

export function FollowControl({ subject, viewer, token, onChange }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const menu = useRef(null);
  const friends = useFeature('friends');
  if (!friends || viewer?.handle === subject.handle) return null;
  if (!viewer) return <a className="studio-app-button" href={token ? '/settings/profile' : '/sign-in'}>Follow</a>;

  async function change(action) {
    setBusy(true);
    setError('');
    try {
      const state = await communityRequest('/profiles/' + encodeURIComponent(subject.handle) + '/follow', token,
        { method: 'PUT', body: { action } });
      onChange(state);
      if (menu.current) menu.current.open = false;
      setConfirm(false);
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }

  return <div className="social-follow">
    {!subject.following ? <button type="button" data-tone="primary" disabled={busy} onClick={() => void change('follow')}>{busy ? 'Following…' : 'Follow'}</button>
      : <details ref={menu} className="social-follow-menu" onToggle={(event) => { if (!event.currentTarget.open) setConfirm(false); }}>
        <summary className="studio-app-button">Following <ChevronDown size={16} aria-hidden="true" /></summary>
        <div className="social-follow-options">
          {confirm ? <>
            <p>Unfollow {subject.name}?</p>
            <button type="button" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
            <button type="button" data-tone="danger" disabled={busy} onClick={() => void change('unfollow')}>{busy ? 'Unfollowing…' : 'Confirm unfollow'}</button>
          </> : <>
            <button type="button" disabled={busy} onClick={() => setConfirm(true)}>Unfollow</button>
            <button type="button" disabled={busy} onClick={() => void change(subject.muted ? 'unmute' : 'mute')}>{subject.muted ? 'Unmute' : 'Mute'}</button>
          </>}
        </div>
      </details>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

function CommunityPost({ post, token, viewer, onFollow, onUpdate, onDelete, onListen, showFollow }) {
  const [reported, setReported] = useState(false);
  const [thread, setThread] = useState(false);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState('');
  const comments = useCommunityData(thread ? postPath(post.id) + '/comments' : null, token);
  const postingEnabled = useFeature('posting');
  const commentId = useId();
  const likeIcon = useRef(null);
  const commentKey = useRef(null); // D3 retry key for this comment draft
  const saveIcon = useRef(null);
  function accent(icon, frames) {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    icon.current?.animate?.(frames, { duration: 260, easing: 'ease-out' });
  }
  async function run(kind, work) {
    if (busy) return;
    setError('');
    setBusy(kind);
    try { await work(); }
    catch (error) { setError(error.message); }
    finally { setBusy(''); }
  }

  return <article className="social-card social-post">
    <header className="social-post-header">
      <a href={profilePath(post.author.handle)} className="social-person">
        <CommunityAvatar profile={post.author} />
        <span><strong>{post.author.name}</strong><time dateTime={post.createdAt}>{date.format(new Date(post.createdAt))}</time></span>
      </a>
      {showFollow && <FollowControl subject={post.author} viewer={viewer} token={token} onChange={(state) => onFollow(post.author.handle, state)} />}
    </header>
    {post.hasVideo && <video className="social-post-video" src={communityPhoto(post.id) + '#t=0.1'} controls playsInline preload="metadata" aria-label={'Video shared by ' + post.author.name} />}
    {post.hasPhoto && <img className="social-post-photo" src={communityPhoto(post.id)} alt={'Photo shared by ' + post.author.name} loading="lazy" decoding="async" />}
    {post.song && <div className="social-song"><Music2 size={18} aria-hidden="true" /><span><strong>{post.song.title}</strong><small>{post.song.artist}</small></span></div>}
    {post.text && <p className="social-caption">{post.text}</p>}
    <div className="social-post-actions">
      {viewer ? <button type="button" aria-pressed={post.liked} disabled={Boolean(busy)} onClick={() => void run('like', async () => {
        const { post: next } = await communityRequest(postPath(post.id) + '/like', token, { method: 'PUT', body: { liked: !post.liked } });
        onUpdate(next);
        if (next.liked) accent(likeIcon, [{ transform: 'scale(.85)' }, { transform: 'scale(1.22)' }, { transform: 'scale(1)' }]);
      })}><Heart ref={likeIcon} size={16} aria-hidden="true" /> Like{post.likeCount ? ' ' + post.likeCount : ''}</button>
        : <a className="studio-app-button" href={token ? '/settings/profile' : '/sign-in'}><Heart size={16} aria-hidden="true" /> Like{post.likeCount ? ' ' + post.likeCount : ''}</a>}
      <button type="button" aria-expanded={thread} onClick={() => setThread(!thread)}><MessageCircle size={16} aria-hidden="true" /> Comment{post.commentCount ? ' ' + post.commentCount : ''}</button>
      <ShareControl path={postLink(post.id)} label="Share" />
      {viewer ? <button type="button" aria-pressed={post.saved} disabled={Boolean(busy)} onClick={() => void run('save', async () => {
        const { saved } = await communityRequest(postPath(post.id) + '/save', token, { method: 'PUT', body: { saved: !post.saved } });
        onUpdate({ ...post, saved });
        if (saved) accent(saveIcon, [{ transform: 'translateY(-3px)' }, { transform: 'translateY(1px)' }, { transform: 'translateY(0)' }]);
      })}><Bookmark ref={saveIcon} size={16} aria-hidden="true" /> {post.saved ? 'Saved' : 'Save'}</button>
        : <a className="studio-app-button" href={token ? '/settings/profile' : '/sign-in'}><Bookmark size={16} aria-hidden="true" /> Save</a>}
      {post.song && <button className="social-listen" type="button" data-tone="primary" title="Start a public listening room" disabled={Boolean(busy)} onClick={() => void run('listen', () => onListen(post.song))}>
        <Headphones size={17} aria-hidden="true" /> {busy === 'listen' ? 'Opening room…' : 'Listen Together'}
      </button>}
    </div>
    {error && <p role="alert" className="social-caption">{error}</p>}
    {viewer && viewer.handle !== post.author.handle && (reported ? <p role="status">Report received.</p> :
      <details className="social-post-owner"><summary>Report post</summary>
        <form onSubmit={event => {
          event.preventDefault();
          const reason = new FormData(event.currentTarget).get('reason');
          void run('report', async () => {
            await communityRequest(postPath(post.id) + '/report', token, { method: 'POST', body: { reason } });
            setReported(true);
          });
        }}>
          <label>Reason<input name="reason" maxLength={500} required /></label>
          <button disabled={Boolean(busy)}>Submit report</button>
        </form>
      </details>)}
    {viewer?.handle === post.author.handle && <details className="social-post-owner">
      <summary>Manage post</summary>
      {confirmDelete ? <>
        <p>Delete this post? This cannot be undone.</p>
        <button type="button" disabled={Boolean(busy)} onClick={() => setConfirmDelete(false)}>Cancel</button>
        <button type="button" data-tone="danger" disabled={Boolean(busy)} onClick={() => void run('delete', async () => {
          await communityRequest(postPath(post.id), token, { method: 'DELETE' });
          onDelete(post.id);
        })}>{busy === 'delete' ? 'Deleting…' : 'Confirm delete'}</button>
      </> : <button type="button" data-tone="danger" disabled={Boolean(busy)} onClick={() => setConfirmDelete(true)}>Delete post</button>}
    </details>}
    {thread && <section className="social-comments" aria-label="Comments">
      {comments.error ? <p role="alert">{comments.error} <button type="button" onClick={comments.refresh}>Retry</button></p>
        : !comments.data ? <p role="status">Loading comments…</p> : comments.data.comments.length
          ? <ul>{comments.data.comments.map((entry) => <li key={entry.id}><a href={profilePath(entry.author.handle)}>{entry.author.name}</a><p>{entry.text}</p></li>)}</ul>
          : <p>No comments yet.</p>}
      {comments.data?.hasMore && <LoadMore hasMore label="Load more comments" onLoad={async () => {
        const offset = comments.data.comments.length;
        const page = await communityRequest(postPath(post.id) + '/comments?offset=' + offset + '&limit=50', token);
        comments.update((previous) => ({
          comments: mergePage(previous.comments, page.comments, (entry) => entry.id),
          hasMore: page.hasMore,
        }));
      }} />}
      {postingEnabled && (viewer ? <form onSubmit={(event) => {
        event.preventDefault();
        if (!comment.trim() || busy) return;
        void run('comment', async () => {
          const { comment: entry, deduplicated } = await communityRequest(postPath(post.id) + '/comments', token, {
            method: 'POST', body: { text: comment }, clientKey: intentKey(commentKey, post.id + '\n' + comment.trim()),
          });
          clearIntentKey(commentKey);
          comments.update((previous) => previous.comments.some((item) => item.id === entry.id)
            ? previous : { ...previous, comments: [entry, ...previous.comments] });
          if (!deduplicated) onUpdate({ ...post, commentCount: post.commentCount + 1 });
          setComment('');
        });
      }}>
        <label className="sr-only" htmlFor={commentId}>Write a comment</label>
        <input id={commentId} value={comment} maxLength={300} placeholder="Write a comment" onChange={(event) => setComment(event.target.value)} />
        <button type="submit" disabled={!comment.trim() || Boolean(busy) || !comments.data}>{busy === 'comment' ? 'Sending…' : 'Send'}</button>
      </form> : <a href="/sign-in">Sign in to comment</a>)}
    </section>}
  </article>;
}

const pickSongs = INITIAL_TRACKS.filter((track) => track.youtubeId || track.spotifyUri).slice(0, 5);

export function SongPicker({ onPick }) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState(pickSongs);
  const [status, setStatus] = useState('');
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  async function search(event) {
    event.preventDefault();
    if (!query.trim()) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setStatus('Searching…');
    try {
      const result = await searchMusicBackend(query.trim(), controller.signal);
      if (controller.signal.aborted) return;
      const playable = (result.items ?? []).filter((track) => track.youtubeId || track.spotifyUri);
      setFound(playable);
      setStatus(playable.length ? '' : 'No playable matches. Try the song and artist name.');
    } catch { if (!controller.signal.aborted) setStatus('Song search is unavailable. You can use one of the Duet picks.'); }
  }

  return <div className="social-song-picker" aria-label="Choose a song">
    <form onSubmit={search}>
      <label className="sr-only" htmlFor="community-song-search">Find a song</label>
      <input id="community-song-search" value={query} maxLength={200} onChange={(event) => setQuery(event.target.value)} placeholder="Song or artist" />
      <button type="submit">Search</button>
    </form>
    {status && <p role="status">{status}</p>}
    <ul>{found.map((track) => <li key={track.id}>
      <button type="button" onClick={() => onPick(track)}><strong>{track.title}</strong><span>{track.artist}</span></button>
    </li>)}</ul>
  </div>;
}

// Some phone file pickers omit the MIME type. The server still checks the file bytes.
function mediaFile(file) {
  const mime = file.type.toLowerCase();
  const known = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4' };
  const type = !mime || mime === 'application/octet-stream' ? known[file.name.split('.').pop().toLowerCase()]
    : mime === 'image/jpg' ? 'image/jpeg' : mime === 'video/x-m4v' ? 'video/mp4' : mime;
  return type && type !== mime ? new File([file], file.name, { type }) : file;
}

function Composer({ viewer, token, onPost, draftRef }) {
  const videoEnabled = useFeature('video');
  const postingEnabled = useFeature('posting');
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState('');
  const [song, setSong] = useState(null);
  const [choosingSong, setChoosingSong] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileInput = useRef(null);
  const postKey = useRef(null); // D3 retry key for this post draft
  const videoInput = useRef(null);
  const reason = busy ? 'Publishing your post…' : !text.trim() && !photo && !song ? 'Add a song, photo, video, or caption to post.' : '';

  useEffect(() => {
    if (!photo) { setPreview(''); return; }
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  if (!postingEnabled) return null;
  if (!viewer) return <div className="social-card social-composer">
    <div className="social-compose-line"><CommunityAvatar /><p>Share a song, photo or video…</p>
      <a className="studio-app-button" href={token ? '/settings/profile' : '/sign-in'}>{token ? 'Set up profile' : 'Sign in to post'}</a>
    </div>
  </div>;

  function attach(event, video) {
    const selected = event.target.files?.[0];
    event.target.value = '';
    if (!selected) return;
    const file = mediaFile(selected);
    if (!file.size || (video ? file.type !== 'video/mp4' : !photoTypes.includes(file.type))) {
      setError(video ? 'Choose a playable MP4 video.' : 'Choose a JPG, PNG, or WebP photo.');
      return;
    }
    const limit = video ? 16 : 8;
    if (file.size > limit * 1024 * 1024) {
      setError('This file is ' + (file.size / 1024 / 1024).toFixed(1) + ' MB. Choose a file up to ' + limit + ' MB.');
      return;
    }
    setPhoto(file);
    setError('');
    draftRef.current?.focus();
  }

  async function submit(event) {
    event.preventDefault();
    if (reason) return;
    setBusy(true);
    setError('');
    try {
      let body = { text, ...(song && { song }) };
      if (photo) {
        body = new FormData();
        body.append('text', text);
        if (song) body.append('song', JSON.stringify(song));
        body.append(photo.type === 'video/mp4' ? 'video' : 'photo', photo);
      }
      const fingerprint = [text, song?.id ?? '', photo ? `${photo.name}:${photo.size}:${photo.lastModified}` : ''].join('\n');
      await communityRequest('/posts', token, { method: 'POST', body, clientKey: intentKey(postKey, fingerprint) });
      clearIntentKey(postKey);
      setText('');
      setPhoto(null);
      setSong(null);
      setChoosingSong(false);
      onPost();
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }

  return <section className="social-card social-composer" aria-label="Create a post">
    <form onSubmit={submit} aria-busy={busy}>
      <div className="social-compose-line">
        <CommunityAvatar profile={viewer} />
        <label className="sr-only" htmlFor="community-draft">Post caption</label>
        <textarea id="community-draft" ref={draftRef} value={text} onChange={(event) => setText(event.target.value)}
          rows={photo ? 3 : 1} maxLength={500} disabled={busy} placeholder={photo ? 'Write a caption…' : 'Share a song, photo or video…'} />
        <button type="submit" data-tone="primary" disabled={Boolean(reason)} aria-describedby={reason ? 'post-disabled-reason' : undefined}>{busy ? 'Posting…' : 'Post'}</button>
      </div>
      {photo && <div className="social-caption-hint"><label htmlFor="community-draft">Caption (optional)</label><span>{text.length}/500</span></div>}
      {reason && <p className="social-muted" id="post-disabled-reason">{reason}</p>}
      {photo && preview && <div className="social-attachment">{photo.type === 'video/mp4' ? <video controls playsInline src={preview} aria-label="Video preview" /> : <img src={preview} alt="Photo preview" />}
        <button type="button" aria-label={photo.type === 'video/mp4' ? 'Remove video' : 'Remove photo'} disabled={busy} onClick={() => setPhoto(null)}><X size={17} /></button>
      </div>}
      {song && <div className="social-song"><Music2 size={18} aria-hidden="true" /><span><strong>{song.title}</strong><small>{song.artist}</small></span>
        <button type="button" aria-label="Remove song" disabled={busy} onClick={() => setSong(null)}><X size={17} /></button></div>}
      <div className="social-compose-tools">
        <input type="file" ref={fileInput} accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" hidden disabled={busy} onChange={event => attach(event, false)} />
        <button type="button" disabled={busy} onClick={() => fileInput.current.click()}><Camera size={17} aria-hidden="true" /> Photo</button>
        <input type="file" ref={videoInput} accept="video/mp4,.mp4" hidden disabled={busy} onChange={event => attach(event, true)} />
        {videoEnabled && <button type="button" disabled={busy} onClick={() => videoInput.current.click()}><Video size={17} aria-hidden="true" /> Video</button>}
        <button type="button" disabled={busy} aria-expanded={choosingSong} onClick={() => setChoosingSong(!choosingSong)}><Music2 size={17} aria-hidden="true" /> Song</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
    {choosingSong && <SongPicker onPick={(track) => { setSong(track); setChoosingSong(false); }} />}
  </section>;
}

export function MorePosts({ resource, path, token }) {
  const sentinel = useRef(null);
  const request = useRef(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const cursor = resource.data.posts.at(-1);

  async function next() {
    if (!cursor || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFailed(false);
    try {
      const query = new URLSearchParams({ pageSize: '10', before: cursor.createdAt, beforeId: cursor.id });
      const page = await communityRequest(path + '&' + query, token, { signal: controller.signal });
      if (controller.signal.aborted) return;
      resource.update(current => {
        if (current.posts.at(-1)?.id !== cursor.id) return current;
        const known = new Set(current.posts.map(post => post.id));
        const more = page.posts.filter(post => !known.has(post.id));
        return { ...current, posts: current.posts.concat(more), hasMore: more.length > 0 && page.hasMore };
      });
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  useEffect(() => () => {
    request.current?.abort();
    request.current = null;
  }, []);
  useEffect(() => {
    if (failed || busy || !cursor || !window.IntersectionObserver || navigator.connection?.saveData) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void next();
    }, { rootMargin: '350px' });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [cursor, busy, failed]);
  return <button ref={sentinel} type="button" className="studio-app-button" disabled={busy} onClick={next}>
    {busy ? 'Loading more posts…' : failed ? 'Retry loading posts' : 'Load more posts'}
  </button>;
}

export function Posts({ resource, token, viewer, onListen, empty, onFollow, showFollow = true, savedOnly = false }) {
  if (resource.error) return <div className="social-empty"><p role="alert">{resource.error}</p><button type="button" onClick={resource.refresh}>Try again</button></div>;
  if (!resource.data) return <LoadingState label="Loading posts…" onRetry={resource.refresh} />;
  if (!resource.data.posts.length) return empty;
  return <div className="social-feed">
    {dedupeById(resource.data.posts).map((post) => <div key={post.id} data-post-id={post.id}><CommunityPost post={post} viewer={viewer} token={token} onListen={onListen} showFollow={showFollow}
      onFollow={(handle, state) => {
        onFollow?.(handle, state);
        resource.update((current) => ({ ...current, posts: current.posts.map((entry) => entry.author.handle === handle
          ? { ...entry, author: { ...entry.author, ...state } } : entry) }));
      }}
      onUpdate={(next) => resource.update((current) => ({ ...current, posts: savedOnly && !next.saved ? current.posts.filter(entry => entry.id !== next.id) : current.posts.map((entry) => entry.id === next.id ? next : entry) }))}
      onDelete={(id) => resource.update((current) => ({ ...current, posts: current.posts.filter((entry) => entry.id !== id) }))}
    /></div>)}
  </div>;
}

const tabs = [['for-you', 'For you'], ['following', 'Following'], ['events', 'Events']];

export default function CommunityPage({ onListen }) {
  const enabled = useDestinationEnabled();
  const messages = useFeature('messages');
  const session = useCommunitySession();
  const sessionLoad = useCommunitySessionLoad();
  const token = session?.access_token;
  const view = React.useContext(CommunityScope)?.view;
  const [tab, setTab] = useState(() => view?.tab || 'for-you');
  useEffect(() => { if (view) view.tab = tab; }, [view, tab]);
  const [activeMood, setActiveMood] = useState('All vibes');
  const postingEnabled = useFeature('posting');
  const [searchOpen, setSearchOpen] = useState(false);
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const term = input.trim();
  useEffect(() => {
    if (!searchOpen || term.length < 2 || term === query) return;
    const timer = setTimeout(() => setQuery(term), 180);
    return () => clearTimeout(timer);
  }, [searchOpen, term, query]);
  const matches = useCommunityData(session !== undefined && searchOpen && query && query === term ? '/search?q=' + encodeURIComponent(query) : null, token);
  const [posted, setPosted] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const [spinError, setSpinError] = useState('');
  const spinInFlight = useRef(false);
  const draftRef = useRef(null);
  async function spinTrack(track) {
    if (spinInFlight.current) return;
    spinInFlight.current = true;
    setSpinning(true);
    setSpinError('');
    try {
      await onListen?.(track);
    } catch (failure) {
      setSpinError(failure?.message || 'Could not open a room for this track. Try again.');
    } finally {
      spinInFlight.current = false;
      setSpinning(false);
    }
  }
  function focusComposer() {
    const field = draftRef.current;
    field?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    field?.focus?.({ preventScroll: true });
  }
  const shared = new URLSearchParams(window.location.search).get('post');
  const path = searchOpen ? null : shared ? postPath(shared) : tab === 'events' ? null : '/posts?feed=' + tab;
  const combined = Boolean(token && path && !shared);
  const posts = useCommunityData(session === undefined || !path ? null : shared ? path :
    path + '&pageSize=10' + (combined ? '&includeViewer=1' : ''), token);
  const summary = feedViewer(token, combined, posts.data, posts.error);
  const fallback = useCommunityData(summary.load ? '/me' : null, token);
  const viewer = summary.load ? fallback : summary;
  useScreenReady(path && !shared ? 'feed' : null, path, Boolean(posts.data));
  const restored = useRef(false);
  React.useLayoutEffect(() => {
    if (!view || shared || searchOpen || !posts.data || restored.current) return;
    restored.current = true;
    if (view.scrollTop) document.documentElement.scrollTop = view.scrollTop;
  }, [view, shared, searchOpen, posts.data]);
  useEffect(() => {
    if (!view || shared || searchOpen) return;
    const save = () => { view.scrollTop = document.documentElement.scrollTop; };
    window.addEventListener('scroll', save, { passive: true });
    return () => window.removeEventListener('scroll', save);
  }, [view, shared, searchOpen]);
  const quickTracks = (TRENDING_TRACKS?.length ? TRENDING_TRACKS : INITIAL_TRACKS).slice(0, 4);
  const moodActive = activeMood !== 'All vibes' && !shared && !searchOpen && tab !== 'events';
  const visiblePosts = moodActive && posts.data
    ? { ...posts, data: { ...posts.data, posts: posts.data.posts.filter((post) => matchesMood(post, activeMood)) } }
    : posts;

  return <main className="social-page community-layout community-redesigned">
    <div className="community-stream">
      <header className="social-page-header community-header">
        <div>
          <h1>{shared ? 'Community post' : 'Feed'}</h1>
          {!shared && <p className="social-header-sub">Songs, vinyl spins, and rooms spinning right now.</p>}
        </div>
        {shared ? <a className="studio-app-button" href="/community">Back to feed</a>
          : <div className="social-profile-actions">
            <button type="button" className="studio-app-button" aria-label="Search Community" aria-expanded={searchOpen}
              onClick={() => { setSearchOpen(!searchOpen); setInput(''); setQuery(''); }}><Search size={17} aria-hidden="true" /> Search</button>
            {messages && <a className="studio-app-button" href="/messages" aria-label="Messages" title="Messages"><MessageCircle size={17} aria-hidden="true" /></a>}
          </div>}
      </header>

      {!session && sessionLoad.error && <div className="social-empty" role="alert">
        <p>{sessionLoad.error}</p>
        <button type="button" onClick={() => sessionLoad.retry?.()}>Retry loading account</button>
      </div>}
      {!shared && !searchOpen && (
        <div className="community-mood-strip" role="group" aria-label="Filter vibe">
          {MOOD_FILTERS.map((mood) => (
            <button
              key={mood}
              type="button"
              className="community-mood-chip"
              aria-pressed={activeMood === mood}
              onClick={() => setActiveMood(mood)}
            >
              {mood}
            </button>
          ))}
        </div>
      )}

      {searchOpen ? <>
        <form className="social-search" role="search" onSubmit={event => {
          event.preventDefault();
          if (term && term !== '@') setQuery(term);
        }}>
          <label>Find people or posts<input name="query" type="search" value={input} onChange={event => {
            setInput(event.target.value);
            if (event.target.value.trim() !== query) setQuery('');
          }} placeholder="Name, @username or post text" maxLength={80} autoFocus /></label>
          <button type="submit" data-tone="primary">Search</button>
        </form>
        {term && !query && <p role="status">{term.length < 2 ? 'Type more or press Search.' : 'Searching…'}</p>}
        {query && query === term && <>
          {matches.data && <section aria-labelledby="people-results">
            <h2 id="people-results">People</h2>
            {matches.data.people.length ? <ul className="social-inbox-list">{matches.data.people.map(person => <li key={person.handle}>
              <a className="social-inbox-row" href={profilePath(person.handle)}>
                <CommunityAvatar profile={person} /><span><strong>{person.name}</strong>{person.username && <span>@{person.username}</span>}</span>
              </a></li>)}</ul> : <p>No matching people.</p>}
          </section>}
          <section aria-labelledby="post-results">
            <h2 id="post-results">Posts</h2>
            <Posts resource={matches} viewer={viewer.data?.profile} token={token} onListen={onListen} empty={<p>No matching posts.</p>} />
          </section>
        </>}
      </> : <>
      {!shared && <>
        {viewer.error && <p role="alert">{viewer.error} <button type="button" onClick={viewer.refresh}>Retry</button></p>}
        {session === undefined || (token && !viewer.data && !viewer.error) ? <p role="status">Loading your profile…</p>
          : <Composer viewer={viewer.data?.profile} token={token} draftRef={draftRef} onPost={() => {
            setTab('for-you'); posts.refresh(); setPosted(true);
          }} />}
        <nav aria-label="Community feed" className="social-tabs community-tabs">
          {tabs.map(([value, label]) => <button type="button" key={value} aria-pressed={tab === value} onClick={() => { setTab(value); setPosted(false); }}>{label}</button>)}
        </nav>
      </>}
      {posted && <p className="social-notice" role="status">Post published.</p>}
      {!shared && tab === 'events' ? <p className="social-empty">Find upcoming listening parties in <a className="home-link" href="/scheduled">Scheduled rooms</a>.</p>
        : <Posts resource={visiblePosts} token={token} viewer={viewer.data?.profile} onListen={onListen}
          onFollow={(_handle, state) => { if (state.muted || tab === 'following') posts.refresh(); }}
          empty={moodActive ? <div className="social-empty community-empty-cta duet-empty-state">
            <Disc3 size={28} aria-hidden="true" />
            <div>
              <strong>No {activeMood} posts loaded yet</strong>
              <p>{posts.data?.hasMore ? 'Load more posts to keep looking for this vibe.' : 'Nothing in this feed matches this vibe yet.'}</p>
            </div>
            <button type="button" onClick={() => setActiveMood('All vibes')}>Show all vibes</button>
          </div> : <div className="social-empty community-empty-cta duet-empty-state">
            <Disc3 size={28} aria-hidden="true" />
            <div>
              <strong>{tab === 'following' ? 'No posts from people you follow yet' : 'Start the listening thread'}</strong>
              <p>{tab === 'following' ? 'Follow a few listeners to fill this feed with their latest spins.' : 'Drop a track, photo, or room invite — your friends can jump straight into sync.'}</p>
            </div>
            {postingEnabled && (viewer.data?.profile ? <button type="button" data-tone="primary" onClick={focusComposer}>Create your first post</button>
              : <a className="studio-app-button" data-variant="primary" href={token ? '/settings/profile' : '/sign-in'}>Sign in to post</a>)}
          </div>} />}
      {!shared && !searchOpen && posts.data?.hasMore && <MorePosts
        key={tab + ':' + (session?.user?.id || 'guest')} resource={posts} path={path} token={token} />}
    </>}
    </div>

    <aside className="community-discovery" aria-label="Music discovery">
      <section className="feed-room-entry">
        <div className="feed-room-entry-head">
          <Headphones size={22} aria-hidden="true" />
          <h2>Listen together</h2>
        </div>
        <p>Spin a track in real time with up to six friends.</p>
        <a className="studio-app-button" data-variant="primary" href="/studio/create">Create a room</a>
        <a className="studio-app-button" href="/studio/join">Join by code</a>
      </section>

      <section className="community-quick-spin" aria-label="Quick spin tracks">
        <div className="community-quick-head">
          <h3>Spin right now</h3>
        {spinning && <p role="status">Opening your room…</p>}
        {spinError && <p role="alert">{spinError}</p>}
          {enabled('/tracks') && <a href="/tracks">All tracks</a>}
        </div>
        <ul>
          {quickTracks.map((track) => (
            <li key={track.id}>
              <button
                type="button"
                className="community-quick-row"
                disabled={spinning}
                aria-busy={spinning}
                onClick={() => void spinTrack(track)}
                title={`Start a room with ${track.title}`}
              >
                <img src={coverArt(track.coverImage)} alt="" width="40" height="40" loading="lazy" />
                <span>
                  <strong>{track.title}</strong>
                  <small>{track.artist}</small>
                </span>
                <Headphones size={15} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  </main>;
}
