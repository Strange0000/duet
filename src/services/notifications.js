import { createContext } from 'react';
import { useCommunitySession, useCommunityData } from './communityClient';
import { useFeature } from './features';

export const NotificationContext = createContext(null);

export function useNotifications() {
  const session = useCommunitySession();
  const token = session?.access_token;
  const feed = useFeature('community');
  const invites = useFeature('invites');
  const friends = useFeature('friends');
  const dedications = useFeature('dedications');
  const resource = useCommunityData(token ? '/activity' : null, token, { pollMs: 15_000 });
  const entries = resource.data?.entries.filter(item => {
    if (item.postId) return feed;
    if (item.type === 'roomInvite') return invites;
    if (item.type === 'follow') return friends;
    if (item.type === 'dedication') return friends && dedications;
    return true;
  }) ?? [];
  return { session, resource, entries, unread: entries.filter(item => item.unread).length };
}
