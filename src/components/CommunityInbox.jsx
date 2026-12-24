import { InboxPlaceholder } from './InboxPlaceholder';
import { useScreenReady } from '../services/useScreenReady';
import { useStudioActivity } from '../services/studioActivity';
import { useFeature } from '../services/features';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Headphones, MessageCircle, RefreshCw, Search, Send, X } from 'lucide-react';
import { communityRequest, useCommunityData, useCommunitySession } from '../services/communityClient';
import { CommunityAvatar, postLink, profilePath } from './CommunityIdentity';
import './Community.css';

const formatDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' });
const messagePath = (handle) => '/messages?to=' + encodeURIComponent(handle);
const activityText = { dedication: 'dedicated a song to you', announcement: 'announcement', roomInvite: 'invited you to a listening room', follow: 'followed you', like: 'liked your post', comment: 'commented on your post' };

function ServiceStatus({ resource, hasToken }) {
  return <div className="social-empty">
    {resource.error ? <>
      <p role="alert">{resource.error}</p>
      <button type="button" onClick={resource.refresh}>Try again</button>
      {hasToken && <a href="/profile" className="studio-app-button">View profile</a>}
    </> : <p role="status">Loading…</p>}
  </div>;
}

function Thread({ handle, token, change }) {
  const messagingEnabled = useFeature('messages');
  const path = '/inbox/' + encodeURIComponent(handle);
  const resource = useCommunityData(path, token, { pollMs: 15_000, change });
  const drafts = useStudioActivity()?.drafts;
  const [text, setText] = useState(() => drafts?.get(path) || '');
  function edit(value) {
    setText(value);
    if (!drafts) return;
    drafts.delete(path);
    if (value) {
      if (drafts.size >= 10) drafts.delete(drafts.keys().next().value);
      drafts.set(path, value);
    }
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const seen = useRef(null);
  const [sending, setSending] = useState(null);
  const list = useRef(null);
  const followBottom = useRef(true);
  const messages = resource.data?.messages;
  useScreenReady('thread', path, Boolean(messages));
  useEffect(() => {
    const element = list.current;
    if (element && followBottom.current) element.scrollTop = element.scrollHeight;
  }, [messages?.at(-1)?.id, sending]);
  const lastUnread = messages?.findLast((message) => !message.mine && !message.readAt)?.id;

  useEffect(() => {
    if (!lastUnread) return;
    function markVisible() {
      if (document.hidden || seen.current === lastUnread) return;
      seen.current = lastUnread;
      void communityRequest(path + '/read', token, { method: 'PUT', body: { through: lastUnread } })
        .catch(() => { if (seen.current === lastUnread) seen.current = null; });
    }
    markVisible();
    document.addEventListener('visibilitychange', markVisible);
    return () => document.removeEventListener('visibilitychange', markVisible);
  }, [messages, lastUnread, path, token]);

  if (!resource.data?.peer || !Array.isArray(resource.data.messages)) return <ServiceStatus resource={resource} hasToken />;
  const { peer, canSend } = resource.data;

  async function send(event) {
    event.preventDefault();
    const draft = text.trim();
    if (!draft || busy) return;
    followBottom.current = true;
    setBusy(true);
    setSending({ text: draft, previous: messages.at(-1)?.id });
    edit('');
    setError('');
    try {
      const { message } = await communityRequest(path, token, { method: 'POST', body: { text: draft } });
      resource.update(current => current.messages.some(item => item.id === message.id)
        ? current : { ...current, messages: [...current.messages, message].slice(-50) });
    } catch (failure) {
      if (!drafts?.has(path)) edit(draft);
      setError(failure.message);
    } finally {
      setSending(null);
      setBusy(false);
    }
  }

  return <section className="social-card social-thread" aria-label="Conversation">
    <header className="social-inbox-header">
      <a className="studio-app-button social-thread-back" href="/messages" aria-label="Back to messages"><ArrowLeft size={18} aria-hidden="true" /></a>
      <a className="social-person" href={profilePath(peer.handle)}>
        <CommunityAvatar profile={peer} />
        <span><strong>{peer.name}</strong><small>@{peer.handle}</small></span>
      </a>
      <button type="button" onClick={resource.refresh} disabled={busy} aria-label="Refresh conversation" title="Refresh">
        <RefreshCw size={16} aria-hidden="true" />
      </button>
    </header>
    {messages.length || sending ? <ol ref={list} className="social-thread-messages" aria-label="Messages"
      onScroll={event => {
        const el = event.currentTarget;
        followBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
      }}>
      {messages.map((message) => <li key={message.id} data-mine={message.mine}>
        <p>{message.text}</p><time dateTime={message.createdAt}>{formatDate.format(new Date(message.createdAt))}</time>
      </li>)}
      {sending && !messages.slice(messages.findIndex(m => m.id === sending.previous) + 1)
        .some(m => m.mine && m.text === sending.text) && (
        <li data-mine="true" aria-busy="true"><p>{sending.text}</p><small role="status">Sending…</small></li>
      )}
    </ol> : <div className="social-thread-empty">
      <p>No messages yet. Say hello or drop a song to listen together.</p>
    </div>}
    {!messagingEnabled ? <p className="social-thread-empty">Sending messages is currently disabled.</p> : canSend ? <form className="social-message-form" onSubmit={send}>
      <label><span className="sr-only">Message</span><textarea required maxLength={1000} rows={1} value={text} disabled={busy}
        placeholder="Write a message…" onChange={(event) => edit(event.target.value)} /></label>
      <button type="submit" data-tone="primary" disabled={busy || !text.trim()} aria-label="Send message"><Send size={17} aria-hidden="true" /></button>
    </form> : <p className="social-thread-empty"><a href={profilePath(peer.handle)}>Follow {peer.name}</a> to start a conversation.</p>}
    {error && <p role="alert" className="social-thread-empty">{error}</p>}
  </section>;
}

function FriendPicker({ token }) {
  const dialog = useRef(null);
  const field = useRef(null);
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const term = input.trim().replace(/^@/, '').toLowerCase();
  const [ready, setReady] = useState(false);
  const fetched = useRef(0);
  useEffect(() => {
    function prepare() {
      const net = navigator.connection;
      if (!document.hidden && !net?.saveData && !/2g/.test(net?.effectiveType)) setReady(true);
    }
    window.addEventListener('duet:rows', prepare);
    return () => window.removeEventListener('duet:rows', prepare);
  }, []);
  const list = useCommunityData(open || ready ? '/friends/picker' : null, token);
  useEffect(() => { if (list.data) fetched.current = Date.now(); }, [list.data]);
  const more = open && list.data?.more && term;
  useEffect(() => {
    if (!more) return;
    const timer = setTimeout(() => setQuery(term), 180);
    return () => clearTimeout(timer);
  }, [more, term]);
  const extra = useCommunityData(more && query === term ? '/friends/picker?q=' + encodeURIComponent(term) : null, token);
  const matches = extra.data?.friends ?? (list.data?.friends || []).filter(friend =>
    [friend.name, friend.username, friend.handle].some(value => value?.toLowerCase().includes(term)));
  const failure = list.error ? list : extra.error ? extra : null;
  return <>
    <button type="button" className="studio-app-button" data-variant="primary" aria-haspopup="dialog"
      onClick={() => {
        setOpen(true);
        dialog.current.showModal();
        field.current.focus();
        if (ready && list.data && Date.now() - fetched.current > 15000) list.refresh();
      }}><Search size={17} aria-hidden="true" /> Search friends</button>
    <dialog className="duet-friend-picker" ref={dialog} aria-label="New message"
      onClose={() => { setOpen(false); setInput(''); setQuery(''); }}>
      <header><h2>New message</h2>
        <button type="button" aria-label="Close friend search" onClick={() => dialog.current.close()}><X size={20} /></button>
      </header>
      <label><Search size={17} aria-hidden="true" />
        <input ref={field} type="search" maxLength={80} aria-label="Search friends" placeholder="Name or @username"
          autoCapitalize="none" autoCorrect="off" value={input} onChange={event => setInput(event.target.value)} />
      </label>
      {open && (failure ? <p role="alert">{failure.error} <button onClick={failure.refresh}>Retry</button></p>
        : matches.length ? <ul className="social-inbox-list">{matches.map(friend =>
          <li key={friend.handle}><a className="social-inbox-row" href={messagePath(friend.handle)}
            onClick={() => dialog.current.close()}>
            <CommunityAvatar profile={friend} />
            <span><strong>{friend.name}</strong><small>@{friend.username || friend.handle}</small></span>
            <MessageCircle size={17} aria-hidden="true" />
          </a></li>)}</ul>
        : <p role="status">{!list.data || (more && !extra.data) ? 'Finding friends…'
          : term ? 'No matching friends.' : 'People you follow who follow you back will appear here.'}</p>)}
    </dialog>
  </>;
}

function InboxList({ token, activeHandle, change }) {
  const feed = useFeature('community');
  const resource = useCommunityData('/inbox', token, { pollMs: 15_000, change });
  useScreenReady('inbox', token, Boolean(resource.data));
  const [filter, setFilter] = useState('');
  if (!resource.data) return resource.error ? <ServiceStatus resource={resource} hasToken /> : <InboxPlaceholder />;
  const { threads } = resource.data;
  const term = filter.trim().toLowerCase();
  const visible = term
    ? threads.filter(({ peer, last }) => peer.name.toLowerCase().includes(term) || (last.text || '').toLowerCase().includes(term))
    : threads;

  return <div className="social-inbox-pane">
    <div className="social-inbox-filter">
      <label className="social-inbox-search">
        <Search size={15} aria-hidden="true" />
        <input
          type="search"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Filter conversations"
          aria-label="Filter conversations"
        />
      </label>
      <button type="button" onClick={resource.refresh} aria-label="Refresh messages" title="Refresh">
        <RefreshCw size={15} aria-hidden="true" />
      </button>
    </div>
    {visible.length ? <ul className="social-inbox-list">
      {visible.map(({ peer, last, unread }) => <li key={peer.handle}>
        <a
          className="social-inbox-row"
          href={messagePath(peer.handle)}
          data-unread={unread}
          aria-current={activeHandle === peer.handle ? 'true' : undefined}
        >
          <CommunityAvatar profile={peer} />
          <span><strong>{peer.name}</strong><span>{last.mine && 'You: '}{last.text}</span></span>
          {unread && <small>Unread</small>}
        </a>
      </li>)}
    </ul> : <div className="social-empty">
      <p>{term ? 'No conversations match your filter.' : 'No conversations yet.'}</p>
      {feed ? <a className="studio-app-button" href="/community">Find listeners</a> : <p>Use Search friends to start a conversation.</p>}
    </div>}
  </div>;
}

function Activity({ token, entries, resource }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // /activity returns { entries } (see studioActivity/server), not a thread's
  // { peer, messages } — guarding on the latter left this stuck on Loading….
  if (!Array.isArray(resource.data?.entries)) return <ServiceStatus resource={resource} hasToken />;

  async function changeActivity(clear) {
    const through = entries[0]?.createdAt;
    if (!through || busy) return;
    setBusy(true);
    setError('');
    try {
      await communityRequest(clear ? '/activity' : '/activity/read', token, { method: clear ? 'DELETE' : 'PUT', body: { through } });
      resource.refresh();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return <>
    <div className="social-inbox-toolbar">
      {entries.some((entry) => entry.unread) && <button type="button" onClick={() => changeActivity(false)} disabled={busy}>Mark all as read</button>}
      <button type="button" disabled={!entries.length || busy} onClick={() => changeActivity(true)}>Clear notifications</button>
      <button type="button" onClick={resource.refresh} disabled={busy}>Refresh</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {entries.length ? <ul className="social-inbox-list">
      {entries.map(({ id, actor, type, text, createdAt, postId, roomCode, unread }) => <li key={id}>
        <a className="social-inbox-row" href={type === 'dedication' ? '/friends?view=received&id=' + encodeURIComponent(id) : type === 'announcement' ? '/studio' : type === 'roomInvite' ? '/room/' + encodeURIComponent(roomCode) : postId ? postLink(postId) : profilePath(actor.handle)} data-unread={unread}>
          <CommunityAvatar profile={actor} />
          <span><span><strong>{actor.name}</strong> {activityText[type]}</span>{text && <span>{text}</span>}
            <time dateTime={createdAt}>{formatDate.format(new Date(createdAt))}</time>
          </span>
          {unread && <small>New</small>}
        </a>
      </li>)}
    </ul> : <p className="social-empty">You’re all caught up.</p>}
  </>;
}

export function NotificationList() {
  const { session, resource, entries, requestActivity } = useStudioActivity();
  useEffect(() => { requestActivity?.(true); }, [requestActivity]);
  if (session === undefined) return <p role="status">Loading…</p>;
  if (!session) return <p><a href="/sign-in">Sign in</a> to see your notifications.</p>;
  return <Activity key={session.user.id} token={session.access_token} resource={resource} entries={entries} />;
}

export default function CommunityInbox({ activity }) {
  const friends = useFeature('friends');
  const messages = useFeature('messages');
  const dedications = useFeature('dedications');
  const session = useCommunitySession();
  const change = useStudioActivity()?.inboxChange ?? 0;
  const handle = activity ? null : new URLSearchParams(location.search).get('to');
  const title = activity ? 'Notifications' : 'Messages';

  return <main className={activity ? 'social-page' : 'social-page social-chat-page'}>
    <header className="social-page-header">
      <div>
        <h1>{title}</h1>
        <p className="social-header-sub">
          {activity ? 'Replies, invites, and song dedications in one place.' : 'Direct conversations with the listeners you follow.'}
        </p>
      </div>
      <div className="social-profile-actions">
        {!activity && messages && friends && session?.access_token &&
          <FriendPicker key={session.user.id} token={session.access_token} />}
        {!activity && friends && dedications && <a className="studio-app-button" href="/friends?view=received">Dedications</a>}
        {activity && messages && <a className="studio-app-button" href="/messages"><MessageCircle size={17} aria-hidden="true" /> Messages</a>}
      </div>
    </header>

    {session === undefined ? <InboxPlaceholder />
      : !session ? <div className="social-empty chat-signed-out">
          <MessageCircle size={28} aria-hidden="true" />
          <div>
            <strong>Sign in to open {title.toLowerCase()}</strong>
            <p>Connect with friends, send track links, and receive room invites across devices.</p>
          </div>
          <a className="studio-app-button" data-variant="primary" href="/sign-in">Sign in</a>
        </div>
      : activity ? <NotificationList />
        : handle ? <Thread change={change} key={session.user.id + ':' + handle} handle={handle} token={session.access_token} />
          : <div className="social-chat-shell">
              <InboxList change={change} key={session.user.id} token={session.access_token} activeHandle={handle} />
              <section className="social-card social-chat-placeholder" aria-label="Select a conversation">
                <Headphones size={30} aria-hidden="true" />
                <h2>Pick a conversation</h2>
                <p>Select a listener from the left to read messages, share a track, or invite them into a synced room.</p>
                <div className="social-profile-actions">
                  <a className="studio-app-button" data-variant="primary" href="/studio/create">Start a room</a>
                  <a className="studio-app-button" href="/community">Explore feed</a>
                </div>
              </section>
            </div>}
  </main>;
}
