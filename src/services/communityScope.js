import { createContext } from 'react';

// The provider owns the cache. It disappears on sign-out, session changes,
// leaving Studio or a full reload. No message content goes to web storage.
export const CommunityScope = createContext(null);
export function remember(cache, path, data) {
  if (!cache || !data || !path || !/^\/(friends\/picker|inbox(?:\/[^/?]+)?|posts\?feed=[^&]+(?:&pageSize=10(?:&includeViewer=1)?)?|me)$/.test(path)) return;
  cache.delete(path);
  if (cache.size >= 10) cache.delete(cache.keys().next().value);
  cache.set(path, { data, time: Date.now() });
}
