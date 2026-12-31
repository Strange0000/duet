import { io } from 'socket.io-client';
import { SOCKET_URL } from './apiClient';
import { useStudioWarm } from './useStudioWarm';
import { allowBackground, cancelRead, cancelWarm, warmRead } from './nextScreen';
import { onAccountProfileSaved } from './accountClient';
import { afterForeground, foreground } from './startup';
import { CommunityScope } from './communityScope';
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { isDesktopApp, notifyDesktop } from '../desktop/desktop.js';
import { isAndroidApp } from '../utils/androidApp';
import { communityRequest, useCommunityData, useCommunitySession } from './communityClient';
import { useFeature } from './features';
import { postAndroidNotification } from './androidNotifications';
import { createPushRegistration } from './pushRegistration';

const ActivityContext = createContext(null);

// The bell, popover and notifications page share one visible-tab poll.
export function StudioActivity({ children, page }) {
  // Standalone shells (including invite flows) still work without an outer owner.
  const existing = useStudioActivity();
  return existing ? children : <ActivityOwner page={page}>{children}</ActivityOwner>;
}

function ActivityOwner({ children, page }) {
  const session = useCommunitySession({ deferGuest: true });
  const token = session?.access_token;
  // FCM push (Android): register this install's Firebase ID with the
  // backend while signed in; unregister on sign-out. Guests register
  // nothing. Native token refresh arrives as duet:native-push-token.
  const pushRegistration = useRef(null);
  if (!pushRegistration.current) pushRegistration.current = createPushRegistration();
  useEffect(() => {
    void pushRegistration.current.update(token, session?.user?.id);
  }, [token, session?.user?.id]);
  useEffect(() => {
    if (!isAndroidApp()) return undefined;
    const onToken = (event) => { void pushRegistration.current.handleNativeToken(event.detail?.token); };
    const onFocus = () => { void pushRegistration.current.retry(); };
    window.addEventListener('duet:native-push-token', onToken);
    window.addEventListener('focus', onFocus);
    window.addEventListener('duet:notification-prefs', onFocus);
    return () => {
      window.removeEventListener('duet:native-push-token', onToken);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('duet:notification-prefs', onFocus);
    };
  }, []);
  const cache = useMemo(() => new Map(), [token, session?.user?.id]);
  const drafts = useMemo(() => new Map(), [cache]);
  const view = useMemo(() => ({}), [cache]);
  const scope = useMemo(() => ({ session, cache, view }), [session, cache, view]);
  const feed = useFeature('community');
  const messages = useFeature('messages');
  useStudioWarm(page, cache, token, messages, feed);
  useEffect(() => onAccountProfileSaved(id => {
    if (id !== session?.user?.id) return;
    cancelWarm(cache);
    cache.clear();
  }), [cache, session?.user?.id]);
  const [inboxChange, setChange] = useState(0);
  const live = Boolean(token && messages && (page === '/messages' ||
    (['/studio','/community','/profile'].includes(page) && !navigator.connection?.saveData &&
      !/2g/.test(navigator.connection?.effectiveType))));
  useEffect(() => {
    if (!live) return;
    const socket = io((SOCKET_URL || location.origin) + '/inbox', {
      auth: { token }, transports: ['websocket'], reconnectionAttempts: 4, forceNew: true,
    });
    let timer;
    function reload() {
      if (timer || document.hidden) return;
      timer = setTimeout(() => {
        timer = null;
        cancelRead(cache, '/inbox');
        if (location.pathname.replace(/\/+$/, '') === '/messages') {
          setChange(n => n + 1);
        } else if (allowBackground()) {
          warmRead(cache, '/inbox', signal => communityRequest('/inbox', token, { signal }), true);
        }
      }, 150);
    }
    let connected = false;
    socket.on('connect', () => {
      if (connected) reload();
      connected = true;
    });
    socket.on('changed', reload);
    socket.on('disconnect', reason => {
      if (reason === 'io server disconnect' && !document.hidden) socket.connect();
    });
    const resume = () => {
      if (document.hidden) return;
      if (!socket.active) socket.connect();
      if (location.pathname.replace(/\/+$/, '') !== '/messages') reload();
    };
    document.addEventListener('visibilitychange', resume);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [live, token, cache]);
  const invites = useFeature('invites');
  const friends = useFeature('friends');
  const dedications = useFeature('dedications');
  const [active, requestActivity] = useState(() => !foreground());
  useEffect(() => {
    if (!active && token) return afterForeground(() => requestActivity(true));
  }, [active, token]);
  const resource = useCommunityData(active && token ? '/activity' : null, token, { pollMs: 30000 });
  const entries = resource.data?.entries?.filter(item => {
    if (item.postId) return feed;
    if (item.type === 'roomInvite') return invites;
    if (item.type === 'follow') return friends;
    if (item.type === 'dedication') return friends && dedications;
    return true;
  }) ?? [];
  const seenActivityIds = useRef(null);
  const activityOwner = useRef(null);
  useEffect(() => {
    if ((!isDesktopApp && !isAndroidApp()) || !resource.data) return;
    const unread = entries.filter(entry => entry.unread);
    // Seed from the first loaded snapshot (never the empty loading state,
    // which would toast every pre-existing unread item) and reseed when the
    // signed-in account changes.
    if (seenActivityIds.current === null || activityOwner.current !== session?.user?.id) {
      activityOwner.current = session?.user?.id;
      seenActivityIds.current = new Set(unread.map(entry => entry.id));
      return;
    }
    for (const entry of unread) {
      if (seenActivityIds.current.has(entry.id)) continue;
      seenActivityIds.current.add(entry.id);
      if (document.hidden || !document.hasFocus()) {
        if (isAndroidApp()) {
          // follow / like / comment / dedication / room invite / announcement
          postAndroidNotification(entry.type, {
            actorName: entry.actor?.name, handle: entry.actor?.handle,
            avatar: entry.actor?.avatar, text: entry.text, postId: entry.postId,
            roomCode: entry.roomCode, entryId: entry.id, createdAt: entry.createdAt,
            title: entry.type === 'roomInvite' ? `${entry.actor?.name || 'Someone'} invited you to a room` : undefined,
            body: entry.roomCode ? `Room ${entry.roomCode} · tap to join` : entry.text,
            route: entry.type === 'roomInvite' && entry.roomCode ? `/room/${entry.roomCode}` : undefined,
          });
          continue;
        }
        const actor = entry.actor?.name || 'Someone';
        const text = entry.text || ({
          roomInvite: 'invited you to a listening room',
          dedication: 'dedicated a song to you',
          follow: 'followed you',
          like: 'liked your post',
          comment: 'commented on your post',
          announcement: 'sent an announcement',
        }[entry.type] || 'sent you an update');
        void notifyDesktop(actor, text, {
          type: entry.type || 'activity',
          avatar: entry.actor?.avatar,
          roomCode: entry.roomCode || null,
          context: entry.roomCode ? `Room ${entry.roomCode}` : (entry.actor?.handle ? `@${entry.actor.handle}` : null),
          route: entry.type === 'roomInvite' && entry.roomCode ? `/room/${entry.roomCode}` : '/notifications',
        });
      }
    }
  }, [entries, resource.data, session?.user?.id]);
  // DM desktop toasts. CommunityInbox only polls /inbox while the messages
  // page is open, so the tray needs its own desktop-only poll here (web:
  // path is null, no fetch, behaviour unchanged). visiblePoll slows this to
  // 60s while hidden in the desktop shell.
  const inbox = useCommunityData(
    (isDesktopApp || isAndroidApp()) && active && token && messages ? '/inbox' : null, token, { pollMs: 30000 });
  const inboxThreads = inbox.data?.threads;
  const seenMessageIds = useRef(null);
  const inboxOwner = useRef(null);
  useEffect(() => {
    if ((!isDesktopApp && !isAndroidApp()) || !Array.isArray(inboxThreads)) return;
    const incoming = inboxThreads.filter(thread =>
      thread.unread && thread.last && !thread.last.mine && thread.last.id);
    if (seenMessageIds.current === null || inboxOwner.current !== session?.user?.id) {
      inboxOwner.current = session?.user?.id;
      seenMessageIds.current = new Set(incoming.map(thread => thread.last.id));
      return;
    }
    const fresh = incoming.filter(thread => !seenMessageIds.current.has(thread.last.id));
    for (const thread of fresh) seenMessageIds.current.add(thread.last.id);
    if (!fresh.length || (!document.hidden && document.hasFocus())) return;
    if (isAndroidApp()) {
      for (const thread of fresh) {
        postAndroidNotification('message', {
          name: thread.peer?.name, handle: thread.peer?.handle,
          avatar: thread.peer?.avatar, text: String(thread.last.text || 'Sent you a message'),
          messageId: thread.last.id,
        });
      }
      return;
    }
    if (fresh.length > 2) {
      void notifyDesktop('Duet messages', `${fresh.length} new messages waiting for you`, { type: 'dm', route: '/messages' });
      return;
    }
    for (const thread of fresh) {
      const name = thread.peer?.name || 'Someone';
      const text = String(thread.last.text || 'Sent you a message');
      void notifyDesktop(name, text.length > 120 ? `${text.slice(0, 117)}…` : text, {
        type: 'dm', avatar: thread.peer?.avatar,
        context: thread.peer?.handle ? `@${thread.peer.handle}` : null, route: '/messages',
      });
    }
  }, [inboxThreads, session?.user?.id]);
  const refreshActivityRef = useRef(resource.refresh);
  refreshActivityRef.current = resource.refresh;
  // Lock-screen/bar account actions: DM reply, follow back, tap-marks-read.
  useEffect(() => {
    if (!isAndroidApp() || !token) return undefined;
    const onAction = (event) => {
      const action = event.detail ?? {};
      const data = action.data ?? {};
      if (action.id === 'reply-dm' && data.handle && action.replyText?.trim()) {
        void communityRequest('/inbox/' + encodeURIComponent(data.handle), token,
          { method: 'POST', body: { text: action.replyText.trim() } }).catch(() => {});
      }
      if (action.id === 'follow-back' && data.handle) {
        void communityRequest('/profiles/' + encodeURIComponent(data.handle) + '/follow', token,
          { method: 'PUT', body: { action: 'follow' } }).catch(() => {});
      }
      const markRead = data.markRead;
      if (markRead?.kind === 'activity' && markRead.entryId && markRead.createdAt) {
        // Tapping one notification marks only that entry read, never
        // every older one (the old through-watermark did).
        void communityRequest('/activity/read', token,
          { method: 'PUT', body: { entryId: markRead.entryId, createdAt: markRead.createdAt } })
          .then(() => refreshActivityRef.current?.()).catch(() => {});
      }
      if (markRead?.kind === 'dm' && markRead.handle && markRead.through) {
        void communityRequest('/inbox/' + encodeURIComponent(markRead.handle) + '/read', token,
          { method: 'PUT', body: { through: markRead.through } }).catch(() => {});
      }
    };
    window.addEventListener('duet:notification-account-action', onAction);
    return () => window.removeEventListener('duet:notification-account-action', onAction);
  }, [token]);
  const dmUnread = Array.isArray(inboxThreads)
    ? inboxThreads.filter((thread) => thread.unread).length : 0;
  // Mark ALL read (bell): activity + every unread DM thread, optimistic
  // so the badge clears immediately; backend PUTs persist it.
  async function markAllRead() {
    if (!token) return;
    const through = resource.data?.entries?.[0]?.createdAt ?? entries[0]?.createdAt;
    resource.update?.((current) => ({
      ...current,
      entries: (current.entries || []).map((entry) => ({ ...entry, unread: false })),
    }));
    inbox.update?.((current) => ({
      ...current,
      threads: (current.threads || []).map((thread) => ({ ...thread, unread: false })),
    }));
    const jobs = [];
    if (through) jobs.push(communityRequest('/activity/read', token, { method: 'PUT', body: { through } }));
    for (const thread of (inboxThreads || []).filter((item) => item.unread && item.peer?.handle && item.last?.id)) {
      jobs.push(communityRequest('/inbox/' + encodeURIComponent(thread.peer.handle) + '/read', token,
        { method: 'PUT', body: { through: thread.last.id } }));
    }
    try {
      await Promise.allSettled(jobs);
    } finally {
      resource.refresh?.();
      inbox.refresh?.();
    }
  }
  return <CommunityScope.Provider value={scope}>
    <ActivityContext.Provider value={{ session, resource, entries, requestActivity, inboxChange, drafts, dmUnread, markAllRead }}>{children}</ActivityContext.Provider>
  </CommunityScope.Provider>;
}

export function useStudioActivity() {
  return useContext(ActivityContext);
}
