import { CommunityInbox, CommunityPage, CommunityProfile } from './studioPages';
import { useEffect, useState } from 'react';

export const destinations = {
  '/community': CommunityPage.preload,
  '/messages': CommunityInbox.preload,
  '/notifications': CommunityInbox.preload,
  '/friends': () => import('../components/MusicFriends'),
  '/profile': CommunityProfile.preload,
  '/history': () => import('../components/ListeningHistory'),
  '/scheduled': () => import('../components/ScheduledParties'),
  '/recap': () => import('../components/MonthlyRecap'),
  '/tracks': () => import('../components/LandingPage'),
  '/live': () => import('../components/LandingPage'),
  '/settings': () => import('../components/ListeningHistory'),
  '/studio/create': () => import('../components/LandingPage'),
  '/studio/join': () => import('../components/LandingPage'),
  '/studio': () => import('../components/LandingPage'),
};

function destination(event) {
  const link = event.target?.closest?.('.studio-application a[href]');
  if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin || url.hash || url.href === location.href) return;
  const route = /^\/profile\/[a-z0-9-]+$/.test(url.pathname) ? '/profile' : url.pathname;
  if (!Object.hasOwn(destinations, route)) return;
  return { url, load: destinations[route] };
}

// Leave authentication callbacks, invites, room membership and external links
// to the existing full-page handlers. Only navigate ordinary Studio links here.
export function useStudioNavigation(enabled) {
  const [, renderRoute] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const warmed = new Set();
    const warm = event => {
      if (navigator.connection?.saveData || /2g/.test(navigator.connection?.effectiveType)) return;
      const match = destination(event);
      if (!match || warmed.has(match.load)) return;
      warmed.add(match.load);
      match.load().catch(() => warmed.delete(match.load));
    };
    const change = () => {
      performance.clearMarks?.('duet:navigation');
      performance.mark?.('duet:navigation');
      renderRoute(n => n + 1);
      document.documentElement.scrollTop = 0;
      document.querySelector('.studio-application')?.dispatchEvent(new Event('duet:navigate', { bubbles: true }));
    };
    const click = event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.altKey || event.shiftKey || event.ctrlKey) return;
      const match = destination(event);
      if (!match) return;
      event.preventDefault();
      match.load().catch(() => {});
      history.pushState(null, '', match.url.href);
      change();
    };
    document.addEventListener('click', click);
    document.addEventListener('focusin', warm);
    document.addEventListener('pointerover', warm);
    window.addEventListener('popstate', change);
    return () => {
      document.removeEventListener('click', click);
      document.removeEventListener('focusin', warm);
      document.removeEventListener('pointerover', warm);
      window.removeEventListener('popstate', change);
    };
  }, [enabled]);
}
