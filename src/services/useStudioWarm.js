import { useEffect } from 'react';
import { adoptWarm, allowBackground, cancelWarm, paths, warmRead } from './nextScreen';
import { communityRequest } from './communityClient';
import { destinations } from './studioNavigation';

export function useStudioWarm(page, cache, token, messages, feed) {
  useEffect(() => () => cancelWarm(cache), [cache]);
  useEffect(() => {
    const enabled = route => route === '/messages' ? messages : route === '/community' ? feed : true;
    const current = paths[page];
    const allowed = page === '/studio' || Boolean(current);
    cancelWarm(cache, allowed && enabled(page) ? current : undefined);
    if (!allowed || !token) return;
    let stopped = false;
    let timer;
    let index = 0;
    // The lobby already reads /me. Don't let a slow inbox serialize the first feed.
    const queue = Object.keys(paths).filter(route => route !== page && enabled(route) &&
      !(page === '/studio' && route === '/profile'));
    const prepare = route => {
      destinations[route]().catch(() => {});
      return warmRead(cache, paths[route], signal => communityRequest(paths[route], token, { signal }));
    };
    async function next() {
      if (stopped || !allowBackground() || index >= queue.length) return;
      const foreground = adoptWarm(cache, current);
      if (foreground) await foreground;
      if (stopped || !allowBackground() || index >= queue.length) return;
      const route = queue[index++];
      if (page === '/studio' && route === '/messages' && navigator.connection?.effectiveType !== '3g') {
        prepare(route);
      } else {
        await prepare(route);
      }
      if (!stopped) timer = setTimeout(next, page === '/studio' ? 160 : 500);
    }
    function start() {
      window.removeEventListener('duet:rows', start);
      clearTimeout(timer);
      timer = setTimeout(next, 250);
    }
    function intent(event) {
      const link = event.target?.closest?.('.studio-application a[href]');
      if (!link || !allowBackground()) return;
      const url = new URL(link.href, location.href);
      const route = url.pathname;
      if (url.origin !== location.origin || url.search || route === page ||
          !Object.hasOwn(paths, route) || !enabled(route)) return;
      stopped = true;
      clearTimeout(timer);
      prepare(route);
    }
    function visibility() {
      if (document.hidden) cancelWarm(cache, current);
      else if (!stopped) start();
    }
    if (page === '/studio' || page === '/profile') start();
    else {
      window.addEventListener('duet:rows', start);
      timer = setTimeout(start, 2000);
    }
    document.addEventListener('visibilitychange', visibility);
    document.addEventListener('pointerdown', intent);
    document.addEventListener('focusin', intent);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('duet:rows', start);
      document.removeEventListener('visibilitychange', visibility);
      document.removeEventListener('pointerdown', intent);
      document.removeEventListener('focusin', intent);
    };
  }, [page, cache, token, messages, feed]);
}
