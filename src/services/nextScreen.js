// One speculative read per path and session. Only a matching first mount can adopt it.
// The cache object is unique to the Studio session and never serialized.
import { remember } from './communityScope';

const pending = new WeakMap();
export const feedPath = '/posts?feed=for-you&pageSize=10&includeViewer=1';
export const paths = { '/messages': '/inbox', '/community': feedPath, '/profile': '/me' };

export function cancelWarm(cache, keep) {
  const group = pending.get(cache);
  if (!group) return;
  for (const [path, item] of group) {
    if (path !== keep) item.cancel();
  }
}

export function cancelRead(cache, path) {
  pending.get(cache)?.get(path)?.cancel();
}

export function warmRead(cache, path, request, force = false) {
  if (!cache || !Object.values(paths).includes(path)) return;
  if (!force && Date.now() - cache.get(path)?.time < 15000) return;
  const group = pending.get(cache) || new Map();
  pending.set(cache, group);
  const prior = group.get(path);
  if (prior) return prior.promise;
  const controller = new AbortController();
  const item = { cancel() {
    if (group.get(path) !== item) return;
    group.delete(path);
    clearTimeout(timer);
    controller.abort();
  } };
  const timer = setTimeout(item.cancel, 12000);
  group.set(path, item);
  item.promise = request(controller.signal).then(data => {
    if (group.get(path) !== item) return;
    remember(cache, path, data);
    return data;
  }).catch(error => {
    if (group.get(path) === item && [401,403,404].includes(error.status)) cache.delete(path);
  }).finally(() => {
    clearTimeout(timer);
    if (group.get(path) === item) group.delete(path);
  });
  return item.promise;
}

export function adoptWarm(cache, path) {
  return pending.get(cache)?.get(path)?.promise;
}

export function allowBackground() {
  const connection = navigator.connection;
  return !document.hidden && navigator.onLine !== false && !connection?.saveData &&
    !/2g/.test(connection?.effectiveType);
}
