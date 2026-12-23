import { io } from 'socket.io-client';
import { SOCKET_URL } from './apiClient';
import { useStudioWarm } from './useStudioWarm';
import { allowBackground, cancelRead, cancelWarm, warmRead } from './nextScreen';
import { onAccountProfileSaved } from './accountClient';
import { afterForeground, foreground } from './startup';
import { CommunityScope } from './communityScope';
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { communityRequest, useCommunityData, useCommunitySession } from './communityClient';
import { useFeature } from './features';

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
  return <CommunityScope.Provider value={scope}>
    <ActivityContext.Provider value={{ session, resource, entries, requestActivity, inboxChange, drafts }}>{children}</ActivityContext.Provider>
  </CommunityScope.Provider>;
}

export function useStudioActivity() {
  return useContext(ActivityContext);
}
