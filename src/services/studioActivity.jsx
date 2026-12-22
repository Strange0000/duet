import { afterForeground, foreground } from './startup';
import { CommunityScope } from './communityScope';
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useCommunityData, useCommunitySession } from './communityClient';
import { useFeature } from './features';

const ActivityContext = createContext(null);

// The bell, popover and notifications page share one visible-tab poll.
export function StudioActivity({ children }) {
  const session = useCommunitySession({ deferGuest: true });
  const token = session?.access_token;
  const cache = useMemo(() => new Map(), [token, session?.user?.id]);
  const scope = useMemo(() => ({ session, cache }), [session, cache]);
  const feed = useFeature('community');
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
    <ActivityContext.Provider value={{ session, resource, entries, requestActivity }}>{children}</ActivityContext.Provider>
  </CommunityScope.Provider>;
}

export function useStudioActivity() {
  return useContext(ActivityContext);
}
