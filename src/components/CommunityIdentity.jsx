import React from 'react';
import { Disc3 } from 'lucide-react';
import { ListenerAvatar } from './ListenerProfile';

export const profilePath = (handle) => '/profile/' + encodeURIComponent(handle);
export const postLink = (id) => '/community?post=' + encodeURIComponent(id);

export function CommunityAvatar({ profile }) {
  return <span className="social-avatar" aria-hidden="true">
    {profile?.avatar ? <ListenerAvatar avatar={profile.avatar} /> : profile?.name?.trim()[0]?.toUpperCase() || <Disc3 size={20} />}
  </span>;
}

