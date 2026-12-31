import { InboxPlaceholder } from './InboxPlaceholder';
import { useScreenReady } from '../services/useScreenReady';
import { useStudioActivity } from '../services/studioActivity';
import { useFeature } from '../services/features';
import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bell, CalendarDays, Disc3, Headphones, Heart, ImagePlus, MessageCircle, Radio, RefreshCw, Reply, Search, Send, UserPlus, X } from 'lucide-react';
import { communityRequest, useCommunityData, useCommunitySession, useCommunitySessionLoad } from '../services/communityClient';
import { API_URL } from '../services/apiClient';
import { clearIntentKey, intentKey } from '../services/idempotency';
import { LoadMore, mergePage } from './LoadMore';
import { CommunityAvatar, displayHandle, postLink, profilePath } from './CommunityIdentity';
import ChatMediaAttachment, { CHAT_MEDIA_ACCEPT, DM_IMAGE_MAX_BYTES, DM_VIDEO_MAX_BYTES, MediaDraftBar, ReplyDraftBar, ReplyQuote, validateChatMediaFile } from './ChatMediaAttachment';
import './Community.css';
import './AndroidNotifications.css';
import { isAndroidApp } from '../utils/androidApp';
import { groupNotificationsByDay, relativeNotificationTime } from '../services/androidNotifications';

const formatDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' });
const messagePath = (handle) => '/messages?to=' + encodeURIComponent(handle);
const activityText = { dedication: 'dedicated a song to you', announcement: 'announcement', roomInvite: 'invited you to a listening room', follow: 'followed you', like: 'liked your post', comment: 'commented on your post' };

// Merge a fresh page over known rows (fresh copy wins, e.g. readAt /
// unread), keeping rows the poll's first page has shifted past. Without
// retaining them, load-older offsets count dropped rows as loaded and
// skip them permanently. A first page disjoint from and newer than
// everything known means a possible gap (>= one page of new rows
// between polls): reset to the fresh page so offsets stay contiguous
// and load-older can walk down without skipping the gap.
export function mergeKnownPage(known, page, { pruneWindow = false } = {}) {
  if (!Array.isArray(page)) return known;
  if (!known.length) return page;
  if (!page.length) return pruneWindow ? [] : known;
  const pageIds = new Set(page.map((item) => item.id));
  const overlaps = known.some((item) => pageIds.has(item.id));
  const knownNewest = Math.max(...known.map((item) => new Date(item.createdAt).getTime()));
  const pageOldest = Math.min(...page.map((item) => new Date(item.createdAt).getTime()));
  if (!overlaps && pageOldest > knownNewest) return page;
  const kept = pruneWindow
    ? known.filter((item) => pageIds.has(item.id)
        || new Date(item.createdAt).getTime() < pageOldest)
    : known;
  const byId = new Map(kept.map((item) => [item.id, item]));
  for (const item of page) byId.set(item.id, item);
  return [...byId.values()];
}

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
  const [replyTo, setReplyTo] = useState(null);
  const [mediaDraft, setMediaDraft] = useState(null);
  const [highlightedId, setHighlightedId] = useState(null);
  const fileRef = useRef(null);
  const composerRef = useRef(null);
  const seen = useRef(null);
  const [sending, setSending] = useState(null);
  const list = useRef(null);
  const sendKey = useRef(null); // D3: same key on retry of this draft
  const followBottom = useRef(true);
  useEffect(() => () => {
    if (mediaDraft?.previewUrl) URL.revokeObjectURL(mediaDraft.previewUrl);
  }, [mediaDraft?.previewUrl]);
  const messages = resource.data?.messages;
  // Retain every seen message: merging only older+latest dropped the
  // message a poll shifted out of the latest page, and the load-older
  // offset then counted it as loaded and skipped it for good.
  const [known, setKnown] = useState([]);
  const knownRef = useRef([]);
  const [olderHasMore, setOlderHasMore] = useState(null);
  useEffect(() => { knownRef.current = known; }, [known]);
  useEffect(() => {
    if (!Array.isArray(messages)) return;
    const previous = knownRef.current;
    const merged = mergeKnownPage(previous, messages);
    // Disjoint newer page = possible gap; older pages must reload.
    if (previous.length && merged === messages) setOlderHasMore(null);
    knownRef.current = merged;
    setKnown(merged);
  }, [messages]);
  const allMessages = messages
    ? [...mergeKnownPage(known, messages)]
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt) || a.id.localeCompare(b.id))
    : messages;
  useScreenReady('thread', path, Boolean(messages));
  useEffect(() => {
    const element = list.current;
    if (element && followBottom.current) element.scrollTop = element.scrollHeight;
  }, [messages?.at(-1)?.id, sending]);
  const lastUnread = allMessages?.findLast((message) => !message.mine && !message.readAt)?.id;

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

  function handlePickMedia(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const checked = validateChatMediaFile(file, {
      imageMaxBytes: DM_IMAGE_MAX_BYTES,
      videoMaxBytes: DM_VIDEO_MAX_BYTES,
    });
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    setError('');
    setMediaDraft((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return { file, kind: checked.kind, previewUrl: URL.createObjectURL(file) };
    });
  }

  function jumpToMessage(id) {
    const el = list.current?.querySelector(`[data-msg-id="${CSS.escape(id)}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedId(id);
    setTimeout(() => setHighlightedId((curr) => (curr === id ? null : curr)), 1400);
  }

  async function send(event) {
    event.preventDefault();
    const draft = text.trim();
    const attached = mediaDraft;
    const replying = replyTo;
    if ((!draft && !attached) || busy) return;
    followBottom.current = true;
    setBusy(true);
    setSending({ text: draft, replyTo: replying, mediaKind: attached?.kind, previous: messages.at(-1)?.id });
    edit('');
    setReplyTo(null);
    setMediaDraft(null);
    setError('');
    try {
      let body;
      const keyInput = path + '\n' + draft + (replying ? '\n' + replying.id : '') + (attached ? '\n' + attached.file.name + ':' + attached.file.size : '');
      if (attached) {
        const form = new FormData();
        form.append('text', draft);
        if (replying?.id) form.append('replyToId', replying.id);
        form.append('media', attached.file);
        body = form;
      } else {
        body = { text: draft, ...(replying?.id && { replyToId: replying.id }) };
      }
      const { message } = await communityRequest(path, token, {
        method: 'POST', body, clientKey: intentKey(sendKey, keyInput),
      });
      clearIntentKey(sendKey);
      if (attached?.previewUrl) URL.revokeObjectURL(attached.previewUrl);
      resource.update(current => current.messages.some(item => item.id === message.id)
        ? current : { ...current, messages: [...current.messages, message] });
    } catch (failure) {
      if (!drafts?.has(path)) edit(draft);
      if (replying) setReplyTo(replying);
      if (attached) setMediaDraft(attached);
      setError(failure.message);
    } finally {
      setSending(null);
      setBusy(false);
      // F: keep keyboard/focus in the composer after sending.
      composerRef.current?.focus();
    }
  }

  return <section className="social-card social-thread" aria-label="Conversation">
    <header className="social-inbox-header">
      <a className="studio-app-button social-thread-back" href="/messages" aria-label="Back to messages"><ArrowLeft size={18} aria-hidden="true" /></a>
      <a className="social-person" href={profilePath(peer.handle)}>
        <CommunityAvatar profile={peer} />
        <span><strong>{peer.name}</strong>{displayHandle(peer) && <small>{displayHandle(peer)}</small>}</span>
      </a>
      <button type="button" onClick={resource.refresh} disabled={busy} aria-label="Refresh conversation" title="Refresh">
        <RefreshCw size={16} aria-hidden="true" />
      </button>
    </header>
    <LoadMore hasMore={olderHasMore ?? resource.data.hasMore} label="Load older messages" onLoad={async () => {
      const page = await communityRequest(path + '?offset=' + allMessages.length + '&limit=50', token);
      setKnown((previous) => mergeKnownPage(previous, page.messages));
      setOlderHasMore(page.hasMore);
    }} />
    {allMessages.length || sending ? <ol ref={list} className="social-thread-messages" aria-label="Messages"
      onScroll={event => {
        const el = event.currentTarget;
        followBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
      }}>
      {allMessages.map((message) => (
        <li key={message.id} data-msg-id={message.id} data-mine={message.mine} data-highlight={highlightedId === message.id || undefined}>
          {message.replyTo && <ReplyQuote reply={message.replyTo} onJump={jumpToMessage} />}
          {message.media && (
            <ChatMediaAttachment
              url={`${API_URL}/api/community/inbox/media/${encodeURIComponent(message.media.id)}`}
              token={token}
              kind={message.media.kind}
              expiredText="Attachment unavailable."
            />
          )}
          {message.text && <p>{message.text}</p>}
          <div className="chat-msg-footer">
            <time dateTime={message.createdAt}>{formatDate.format(new Date(message.createdAt))}</time>
            {messagingEnabled && canSend && (
              <button
                type="button"
                className="chat-reply-trigger"
                aria-label={`Reply to ${message.mine ? 'your message' : peer.name}`}
                onClick={() => setReplyTo({
                  id: message.id,
                  senderName: message.mine ? 'You' : peer.name,
                  text: message.text,
                  mediaKind: message.media?.kind || null,
                })}
              >
                <Reply size={13} aria-hidden="true" /> Reply
              </button>
            )}
          </div>
        </li>
      ))}
      {sending && !allMessages.slice(allMessages.findIndex(m => m.id === sending.previous) + 1)
        .some(m => m.mine && m.text === sending.text) && (
        <li data-mine="true" aria-busy="true">
          {sending.replyTo && <ReplyQuote reply={sending.replyTo} />}
          {sending.text && <p>{sending.text}</p>}
          {sending.mediaKind && <small>Uploading {sending.mediaKind}…</small>}
          <small role="status">Sending…</small>
        </li>
      )}
    </ol> : <div className="social-thread-empty">
      <p>No messages yet. Say hello or drop a song to listen together.</p>
    </div>}
    {!messagingEnabled ? <p className="social-thread-empty">Sending messages is currently disabled.</p> : canSend ? <>
      <ReplyDraftBar replyTo={replyTo} onClear={() => setReplyTo(null)} />
      <MediaDraftBar draft={mediaDraft} onClear={() => setMediaDraft((prev) => {
        if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
        return null;
      })} />
      <form className="social-message-form" onSubmit={send}>
        <input ref={fileRef} type="file" accept={CHAT_MEDIA_ACCEPT} hidden onChange={handlePickMedia} aria-label="Attach image or video" />
        <button type="button" className="chat-attach-btn" disabled={busy} onClick={() => fileRef.current?.click()} aria-label="Attach image or video" title="Attach image or video">
          <ImagePlus size={18} aria-hidden="true" />
        </button>
        <label><span className="sr-only">Message</span><textarea ref={composerRef} maxLength={1000} rows={1} value={text}
          placeholder="Write a message…" onChange={(event) => edit(event.target.value)} /></label>
        <button type="submit" data-tone="primary" disabled={busy || (!text.trim() && !mediaDraft)} aria-label="Send message"><Send size={17} aria-hidden="true" /></button>
      </form>
    </> : <p className="social-thread-empty"><a href={profilePath(peer.handle)}>Follow {peer.name}</a> to start a conversation.</p>}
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
            <span><strong>{friend.name}</strong>{displayHandle(friend) && <small>{displayHandle(friend)}</small>}</span>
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
  const [extra, setExtra] = useState([]);
  const [extraHasMore, setExtraHasMore] = useState(null);
  if (!resource.data) return resource.error ? <ServiceStatus resource={resource} hasToken /> : <InboxPlaceholder />;
  // 1.0.33 list stability: stable sort (last activity + handle tiebreak)
  // so polls never reorder/flicker rows whose data did not change.
  const threads = mergePage(resource.data.threads, extra, (thread) => thread.peer.handle)
    .sort((a, b) => new Date(b.last?.createdAt || 0) - new Date(a.last?.createdAt || 0)
      || a.peer.handle.localeCompare(b.peer.handle));
  const term = filter.trim().toLowerCase();
  const visible = term
    ? threads.filter(({ peer, last }) => peer.name.toLowerCase().includes(term) || (last.text || '').toLowerCase().includes(term))
    : threads;

  const unreadCount = threads.filter((thread) => thread.unread).length;
  return <div className="social-inbox-pane">
    {unreadCount > 0 && <p role="status">{unreadCount} unread {unreadCount === 1 ? 'conversation' : 'conversations'}</p>}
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
          {last.createdAt && <time dateTime={last.createdAt}>{relativeNotificationTime(last.createdAt)}</time>}
          {unread && <span className="duet-unread-dot" aria-label="Unread" />}
        </a>
      </li>)}
    </ul> : <div className="social-empty">
      <p>{term ? 'No conversations match your filter.' : 'No conversations yet.'}</p>
      {feed ? <a className="studio-app-button" href="/community">Find listeners</a> : <p>Use Search friends to start a conversation.</p>}
    </div>}
    <LoadMore hasMore={extraHasMore ?? resource.data.hasMore} label="Load more conversations" onLoad={async () => {
      const page = await communityRequest('/inbox?offset=' + threads.length + '&limit=50', token);
      setExtra((previous) => mergePage(previous, page.threads, (thread) => thread.peer.handle));
      setExtraHasMore(page.hasMore);
    }} />
  </div>;
}

function Activity({ token, entries, resource }) {
  const { dmUnread, markAllRead } = useStudioActivity() || {};
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState('');
  const [known, setKnown] = useState([]);
  const [extraHasMore, setExtraHasMore] = useState(null);
  const feed = useFeature('community');
  const friends = useFeature('friends');
  const invites = useFeature('invites');
  const dedications = useFeature('dedications');
  // Retain every seen entry (unfiltered, so the load-more offset counts
  // server rows, not feature-filtered ones): merging only first page +
  // extra dropped the entry a poll shifted out, and the offset then
  // skipped it permanently.
  const firstPage = resource.data?.entries;
  const knownRef = useRef([]);
  useEffect(() => { knownRef.current = known; }, [known]);
  useEffect(() => {
    if (!Array.isArray(firstPage)) return;
    const previous = knownRef.current;
    const merged = mergeKnownPage(previous, firstPage, { pruneWindow: true });
    if (previous.length && merged === firstPage) setExtraHasMore(null);
    knownRef.current = merged;
    setKnown(merged);
  }, [firstPage]);
  // Same feature filtering studioActivity applies to the first page.
  const visible = (item) => {
    if (item.postId) return feed;
    if (item.type === 'roomInvite') return invites;
    if (item.type === 'follow') return friends;
    if (item.type === 'dedication') return friends && dedications;
    return true;
  };
  const knownEntries = Array.isArray(firstPage)
    ? mergeKnownPage(known, firstPage, { pruneWindow: true }) : known;
  const allEntries = knownEntries.filter(visible)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)
      || String(b.id).localeCompare(String(a.id)));
  // /activity returns { entries } (see studioActivity/server), not a thread's
  // { peer, messages } — guarding on the latter left this stuck on Loading….
  if (!Array.isArray(resource.data?.entries)) return <ServiceStatus resource={resource} hasToken />;

  async function changeActivity(clear) {
    const through = allEntries[0]?.createdAt;
    if (busy || (clear && !through)) return;
    setBusy(true);
    setError('');
    try {
      if (clear) {
        await communityRequest('/activity', token, { method: 'DELETE', body: { through } });
        setKnown([]); setExtraHasMore(false);
        resource.refresh();
      } else {
        // Mark all read: activity + DM notifications, badge clears now.
        setKnown((previous) => previous.map((entry) => ({ ...entry, unread: false })));
        resource.update?.((current) => ({
          ...current,
          entries: (current.entries || []).map((entry) => ({ ...entry, unread: false })),
        }));
        if (markAllRead) await markAllRead();
        else if (through) {
          await communityRequest('/activity/read', token, { method: 'PUT', body: { through } });
          resource.refresh();
        }
      }
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  function markRead(entry) {
    if (!entry.unread) return;
    // Only the tapped entry: the old through-watermark marked every
    // older notification read too. Mark-all-read stays separate
    // (changeActivity / studioActivity.markAllRead).
    const mark = (list) => list.map((item) => (
      item.id === entry.id && item.createdAt === entry.createdAt
        ? { ...item, unread: false } : item));
    resource.update?.((current) => ({ ...current, entries: mark(current.entries || []) }));
    setKnown((previous) => mark(previous));
    void communityRequest('/activity/read', token, { method: 'PUT',
      body: { entryId: entry.id, createdAt: entry.createdAt } })
      .then(() => resource.refresh())
      .catch((failure) => setError(failure.message));
  }
  const entryHref = ({ type, postId, roomCode, actor, id }) => type === 'dedication' ? '/friends?view=received&id=' + encodeURIComponent(id) : type === 'announcement' ? '/studio' : type === 'roomInvite' ? '/room/' + encodeURIComponent(roomCode) : postId ? postLink(postId) : profilePath(actor.handle);
  const unreadCount = allEntries.filter((entry) => entry.unread).length + (dmUnread || 0);

  // Android bell panel per the approved notification design: Today/Earlier,
  // unread dot + tint, photo + name + detail + time, mark all read,
  // "All caught up" empty state. Toggles live on the separate
  // Notification Settings screen, not in the bell panel.
  if (isAndroidApp()) {
    const BadgeIcon = (type) => {
      switch (type) {
        case 'like': return Heart;
        case 'comment': return MessageCircle;
        case 'follow': return UserPlus;
        case 'roomInvite': return Radio;
        case 'dedication': return Disc3;
        case 'event': return CalendarDays;
        default: return Bell;
      }
    };
    return <div className="duet-android-notifications">
      <div className="duet-notif-toolbar">
        {unreadCount > 0 && <span className="duet-notif-count" aria-label={`${unreadCount} unread`}>{unreadCount}</span>}
        {unreadCount > 0 && <button type="button" onClick={() => changeActivity(false)} disabled={busy}>Mark all read</button>}
      </div>
      {error && <p role="alert">{error}</p>}
      {allEntries.length ? groupNotificationsByDay(allEntries).map((group) => (
        <section key={group.label} aria-label={group.label}>
          <h3 className="duet-notif-group-label">{group.label}</h3>
          <ul className="duet-notif-list">
            {group.entries.map((entry) => {
              const Icon = BadgeIcon(entry.type);
              return (
                <li key={entry.id}>
                  <a className="duet-notif-row" href={entryHref(entry)} data-unread={entry.unread} onClick={() => markRead(entry)}>
                    <span className="duet-notif-avatar-wrap">
                      <CommunityAvatar profile={entry.actor} />
                      <span className="duet-notif-type-badge" data-kind={entry.type} aria-hidden="true">
                        <Icon size={10} strokeWidth={2.4} />
                      </span>
                    </span>
                    <span className="duet-notif-copy">
                      <strong>{entry.actor.name} {activityText[entry.type] || 'sent you an update'}</strong>
                      {entry.text && <span>{entry.text}</span>}
                      {entry.roomCode && <span>Room {entry.roomCode}</span>}
                      <time dateTime={entry.createdAt}>{relativeNotificationTime(entry.createdAt)}</time>
                    </span>
                    {entry.unread && <span className="duet-notif-dot" aria-label="Unread" />}
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      )) : (
        <div className="duet-notif-empty">
          <span className="duet-notif-bell" aria-hidden="true"><Bell size={32} strokeWidth={1.8} /></span>
          <h3>All caught up</h3>
          <p>Join requests, chat messages and karaoke turns will show up here.</p>
          <a href="/studio/create">Create a room</a>
        </div>
      )}
      <LoadMore hasMore={extraHasMore ?? resource.data.hasMore} label="Load more notifications" onLoad={async () => {
        const page = await communityRequest('/activity?offset=' + knownEntries.length + '&limit=50', token);
        setKnown((previous) => mergeKnownPage(previous, page.entries));
        setExtraHasMore(page.hasMore);
      }} />
      <a className="duet-notif-settings-link" href="/settings/notifications">
        Notification settings →
      </a>
    </div>;
  }

  return <>
    <div className="social-inbox-toolbar">
      {unreadCount > 0 && <button type="button" onClick={() => changeActivity(false)} disabled={busy}>Mark all read</button>}
      {confirmClear ? <>
        <span>Clear all notifications?</span>
        <button type="button" disabled={busy} onClick={() => setConfirmClear(false)}>Cancel</button>
        <button type="button" data-tone="danger" disabled={!allEntries.length || busy}
          onClick={() => { setConfirmClear(false); void changeActivity(true); }}>Confirm clear</button>
      </> : <button type="button" disabled={!allEntries.length || busy} onClick={() => setConfirmClear(true)}>Clear notifications</button>}
      <button type="button" onClick={resource.refresh} disabled={busy}>Refresh</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {allEntries.length ? <ul className="social-inbox-list">
      {allEntries.map(({ id, actor, type, text, createdAt, postId, roomCode, unread }) => <li key={id}>
        <a className="social-inbox-row" onClick={() => markRead({ id, createdAt, unread })} href={type === 'dedication' ? '/friends?view=received&id=' + encodeURIComponent(id) : type === 'announcement' ? '/studio' : type === 'roomInvite' ? '/room/' + encodeURIComponent(roomCode) : postId ? postLink(postId) : profilePath(actor.handle)} data-unread={unread}>
          <CommunityAvatar profile={actor} />
          <span><span><strong>{actor.name}</strong> {activityText[type]}</span>{text && <span>{text}</span>}
            <time dateTime={createdAt}>{formatDate.format(new Date(createdAt))}</time>
          </span>
          {unread && <small>New</small>}
        </a>
      </li>)}
    </ul> : <p className="social-empty">You’re all caught up.</p>}
    <LoadMore hasMore={extraHasMore ?? resource.data.hasMore} label="Load more notifications" onLoad={async () => {
      const page = await communityRequest('/activity?offset=' + knownEntries.length + '&limit=50', token);
      setKnown((previous) => mergeKnownPage(previous, page.entries));
      setExtraHasMore(page.hasMore);
    }} />
  </>;
}

export function NotificationList() {
  const { session, resource, entries, requestActivity } = useStudioActivity();
  const sessionLoad = useCommunitySessionLoad();
  useEffect(() => { requestActivity?.(true); }, [requestActivity]);
  if (session === undefined) return <p role="status">Loading…</p>;
  if (!session && sessionLoad.error) return <div className="social-empty" role="alert">
    <p>{sessionLoad.error}</p>
    <button type="button" onClick={() => sessionLoad.retry?.()}>Retry loading account</button>
  </div>;
  if (!session) return <p><a href="/sign-in">Sign in</a> to see your notifications.</p>;
  return <Activity key={session.user.id} token={session.access_token} resource={resource} entries={entries} />;
}

export default function CommunityInbox({ activity }) {
  const friends = useFeature('friends');
  const messages = useFeature('messages');
  const dedications = useFeature('dedications');
  const session = useCommunitySession();
  const sessionLoad = useCommunitySessionLoad();
  const change = useStudioActivity()?.inboxChange ?? 0;
  const handle = activity ? null : new URLSearchParams(location.search).get('to');
  const title = activity ? 'Notifications' : 'Messages';

  const conversationOpen = !activity && Boolean(handle);
  return <main className={activity ? 'social-page'
    : `social-page social-chat-page${conversationOpen ? ' duet-dm-conversation' : ''}`}>
    {!conversationOpen && <header className="social-page-header">
      <div>
        <h1>{title}</h1>
        <p className="social-header-sub">
          {activity ? 'Replies, invites, and song dedications in one place.' : 'Direct conversations with the listeners you follow.'}
        </p>
      </div>
      <div className="social-profile-actions">
        {!activity && messages && friends && session?.access_token &&
          <FriendPicker key={session.user.id} token={session.access_token} />}
        {/* 1.0.33: Dedications live in Friends, not Inbox. */}
        {activity && messages && <a className="studio-app-button" href="/messages"><MessageCircle size={17} aria-hidden="true" /> Messages</a>}
      </div>
    </header>}

    {session === undefined ? <InboxPlaceholder />
      : !session && sessionLoad.error ? <div className="social-empty" role="alert">
          <p>{sessionLoad.error}</p>
          <button type="button" onClick={() => sessionLoad.retry?.()}>Retry loading account</button>
        </div>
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
