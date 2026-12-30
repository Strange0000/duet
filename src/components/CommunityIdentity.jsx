import React from 'react';
import { Disc3 } from 'lucide-react';
import { ListenerAvatar } from './ListenerProfile';

// Never show raw listener-UUID handles (@listener-4267c70034e3...):
// display name + real username when set, otherwise name only.
export function displayHandle(profile) {
  const raw = profile?.username || profile?.handle || '';
  if (!raw || /^listener-[0-9a-f]{16,}$/i.test(raw)) return null;
  return '@' + raw;
}

export const profilePath = (handle) => '/profile/' + encodeURIComponent(handle);
export const postLink = (id) => '/community?post=' + encodeURIComponent(id);

export function CommunityAvatar({ profile }) {
  return <span className="social-avatar" aria-hidden="true">
    {profile?.avatar ? <ListenerAvatar avatar={profile.avatar} /> : profile?.name?.trim()[0]?.toUpperCase() || <Disc3 size={20} />}
  </span>;
}

