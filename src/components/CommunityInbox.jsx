import { useFeature } from '../services/features';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bell, MessageCircle, Send } from 'lucide-react';
import { communityRequest, useCommunityData, useCommunitySession } from '../services/communityClient';
import { CommunityAvatar, postLink, profilePath } from './CommunityPage';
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

function Thread({ handle, token }) {
  const messagingEnabled = useFeature('messages');
  const path = '/inbox/' + encodeURIComponent(handle);
  const resource = useCommunityData(path, token, { pollMs: 15_000 });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const seen = useRef(null);
  const messages = resource.data?.messages;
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

  if (!resource.data) return <ServiceStatus resource={resource} hasToken />;
  const { peer, canSend } = resource.data;

  async function send(event) {
    event.preventDefault();
    const draft = text.trim();
    if (!draft || busy) return;
    setBusy(true);
    setError('');
    try {
      const { message } = await communityRequest(path, token, { method: 'POST', body: { text: draft } });
      resource.update(current => current.messages.some(item => item.id === message.id)
        ? current : { ...current, messages: [...current.messages, message].slice(-50) });
      setText('');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  return <section className="social-card social-thread" aria-label="Conversation">
    <header className="social-inbox-header">
      <a className="studio-app-button" href="/messages" aria-label="Back to messages"><ArrowLeft size={18} aria-hidden="true" /></a>
      <a className="social-person" href={profilePath(peer.handle)}><CommunityAvatar profile={peer} /><strong>{peer.name}</strong></a>
      <button type="button" onClick={resource.refresh} disabled={busy}>Refresh</button>
    </header>
    {messages.length ? <ol className="social-thread-messages" aria-label="Messages">
      {messages.map((message) => <li key={message.id} data-mine={message.mine}>
        <p>{message.text}</p><time dateTime={message.createdAt}>{formatDate.format(new Date(message.createdAt))}</time>
      </li>)}
    </ol> : <p className="social-thread-empty">No messages yet.</p>}
    {!messagingEnabled ? <p className="social-thread-empty">Sending messages is currently disabled.</p> : canSend ? <form className="social-message-form" onSubmit={send}>
      <label><span className="sr-only">Message</span><textarea required maxLength={1000} rows={2} value={text} disabled={busy}
        placeholder="Write a message" onChange={(event) => setText(event.target.value)} /></label>
      <button type="submit" data-tone="primary" disabled={busy || !text.trim()} aria-label="Send message"><Send size={18} aria-hidden="true" /></button>
    </form> : <p className="social-thread-empty"><a href={profilePath(peer.handle)}>Follow {peer.name}</a> to start a conversation.</p>}
    {error && <p role="alert" className="social-thread-empty">{error}</p>}
  </section>;
}

function Inbox({ token }) {
  const feed = useFeature('community');
  const resource = useCommunityData('/inbox', token, { pollMs: 15_000 });
  if (!resource.data) return <ServiceStatus resource={resource} hasToken />;
  const { threads } = resource.data;
  return <>
    <div className="social-inbox-toolbar"><button type="button" onClick={resource.refresh}>Refresh</button></div>
    {threads.length ? <ul className="social-inbox-list">
      {threads.map(({ peer, last, unread }) => <li key={peer.handle}>
        <a className="social-inbox-row" href={messagePath(peer.handle)} data-unread={unread}>
          <CommunityAvatar profile={peer} />
          <span><strong>{peer.name}</strong><span>{last.mine && 'You: '}{last.text}</span></span>
          {unread && <small>Unread</small>}
        </a>
      </li>)}
    </ul> : <div className="social-empty"><p>No conversations yet.</p>{feed ? <a className="studio-app-button" href="/community">Find listeners</a> : <p>Use Search to find a listener by username.</p>}</div>}
  </>;
}

function Activity({ token }) {
  const feed = useFeature('community');
  const invites = useFeature('invites');
  const friends = useFeature('friends');
  const dedications = useFeature('dedications');
  const resource = useCommunityData('/activity', token, { pollMs: 15_000 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!resource.data) return <ServiceStatus resource={resource} hasToken />;
  const entries = resource.data.entries.filter(item => {
    if (item.postId) return feed;
    if (item.type === 'roomInvite') return invites;
    if (item.type === 'follow') return friends;
    if (item.type === 'dedication') return friends && dedications;
    return true;
  });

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
  const session = useCommunitySession();
  if (session === undefined) return <p role="status">Loading…</p>;
  if (!session) return <p><a href="/sign-in">Sign in</a> to see your notifications.</p>;
  return <Activity token={session.access_token} />;
}

export default function CommunityInbox({ activity }) {
  const friends = useFeature('friends');
  const messages = useFeature('messages');
  const dedications = useFeature('dedications');
  const session = useCommunitySession();
  const handle = activity ? null : new URLSearchParams(location.search).get('to');
  const title = activity ? 'Notifications' : 'Messages';
  const alternate = activity ? { href: '/messages', label: 'Messages', Icon: MessageCircle }
    : { href: '/notifications', label: 'Notifications', Icon: Bell };
  return <main className="social-page">
    <header className="social-page-header"><h1>{title}</h1>
      {!activity && friends && dedications && <a className="studio-app-button" href="/friends?view=received">Dedications</a>}
      {(!activity || messages) && <a className="studio-app-button" href={alternate.href} aria-label={alternate.label} title={alternate.label}><alternate.Icon size={18} aria-hidden="true" /></a>}
    </header>
    {session === undefined ? <p role="status">Loading…</p>
      : !session ? <div className="social-empty"><p>Sign in to see your {title.toLowerCase()}.</p>
        <a className="studio-app-button" href="/sign-in">Sign in</a></div>
      : activity ? <Activity key={session.user.id} token={session.access_token} />
        : handle ? <Thread key={session.user.id + handle} handle={handle} token={session.access_token} />
          : <Inbox key={session.user.id} token={session.access_token} />}
  </main>;
}
