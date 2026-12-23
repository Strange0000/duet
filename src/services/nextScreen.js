// One speculative read per session. Only a matching first mount can adopt it.
// The cache object is unique to the Studio session and never serialized.
import { remember } from './communityScope';

const pending = new WeakMap();
export const feedPath = '/posts?feed=for-you&pageSize=10&includeViewer=1';
export const paths = { '/messages': '/inbox', '/community': feedPath, '/profile': '/me' };

export function cancelWarm(cache, keep) {
  const item = pending.get(cache);
  if (item && item.path !== keep) {
    pending.delete(cache);
    item.controller.abort();
  }
}

export function warmRead(cache, path, request, force = false) {
  if (!cache || !Object.values(paths).includes(path)) return;
  if (!force && Date.now() - cache.get(path)?.time < 15000) return;
  const prior = pending.get(cache);
  if (prior?.path === path) return prior.promise;
  cancelWarm(cache);
  const controller = new AbortController();
  const item = { path, controller };
  pending.set(cache, item);
  const timer = setTimeout(() => cancelIfCurrent(), 12000);
  function cancelIfCurrent() {
    if (pending.get(cache) === item) cancelWarm(cache);
  }
  item.promise = request(controller.signal).then(data => {
    if (pending.get(cache) !== item) return;
    remember(cache, path, data);
    return data;
  }).catch(error => {
    if (pending.get(cache) === item && [401,403,404].includes(error.status)) cache.delete(path);
  }).finally(() => {
    clearTimeout(timer);
    if (pending.get(cache) === item) pending.delete(cache);
  });
  return item.promise;
}

export function adoptWarm(cache, path) {
  const item = pending.get(cache);
  return item && item.path === path ? item.promise : undefined;
}

export function allowBackground() {
  const connection = navigator.connection;
  return !document.hidden && navigator.onLine !== false && !connection?.saveData &&
    !/2g/.test(connection?.effectiveType);
}
