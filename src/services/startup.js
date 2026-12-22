// No request, user or route parameter is included in a timing label.
export function foreground(path = location.pathname) {
  return ['/community', '/messages'].includes(path.replace(/\/+$/, ''));
}

export function afterForeground(run) {
  if (!foreground()) {
    run();
    return () => {};
  }
  let done = false;
  const finish = () => {
    if (done) return;
    cancel();
    run();
  };
  function cancel() {
    done = true;
    clearTimeout(timer);
    window.removeEventListener('duet:rows', finish);
    window.removeEventListener('duet:navigate', finish);
  }
  const timer = setTimeout(finish, 2000);
  window.addEventListener('duet:rows', finish);
  window.addEventListener('duet:navigate', finish);
  return cancel;
}

export function markScreen(name) {
  const key = 'duet:' + name;
  performance.clearMarks?.(key);
  performance.mark?.(key);
}

export function feedViewer(token, combined, data, error) {
  if (!token) return { load: false };
  if (!combined || error) return { load: true };
  if (!data) return { load: false };
  // Older servers do not include viewer. Explicit null means no profile.
  return Object.hasOwn(data, 'viewer')
    ? { load: false, data: { profile: data.viewer } }
    : { load: true };
}

// Presence is not required for the public landing screen.
export function firstPresence(run) {
  if (location.pathname !== '/' || document.readyState === 'complete') return afterForeground(run);
  const cancel = () => {
    clearTimeout(timer);
    window.removeEventListener('load', finish);
    window.removeEventListener('duet:navigate', finish);
  };
  function finish() { cancel(); run(); }
  const timer = setTimeout(finish, 2000);
  window.addEventListener('load', finish);
  window.addEventListener('duet:navigate', finish);
  return cancel;
}
