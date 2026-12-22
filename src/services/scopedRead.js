// Only collapse concurrent initial reads in the same render turn. A subsequent
// refresh, mutation or notification must never adopt a stale in-flight GET.
const pending = new WeakMap();
export function scopedRead(scope, path, signal, start) {
  if (!scope) return start(signal);
  if (signal.aborted) return Promise.reject(signal.reason);
  let group = pending.get(scope);
  if (!group) {
    group = new Map();
    pending.set(scope, group);
    queueMicrotask(() => pending.delete(scope));
  }
  let item = group.get(path);
  if (!item || item.controller.signal.aborted) {
    const controller = new AbortController();
    item = { controller, users: 0, promise: start(controller.signal) };
    group.set(path, item);
  }
  item.users++;
  return new Promise((resolve, reject) => {
    let finished = false;
    function complete(callback, value) {
      if (finished) return;
      finished = true;
      signal.removeEventListener('abort', cancel);
      item.users--;
      callback(value);
    }
    function cancel() {
      complete(reject, signal.reason);
      if (!item.users) item.controller.abort();
    }
    signal.addEventListener('abort', cancel, { once: true });
    item.promise.then(data => complete(resolve, data), error => complete(reject, error));
    if (signal.aborted) cancel();
  });
}
