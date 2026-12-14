// A slow first response must survive the refresh interval on a cold server.
export function visiblePoll(load, delay) {
  let pending = false;
  let timer;
  let stopped = false;
  async function refresh() {
    if (stopped || pending || document.hidden) return;
    clearTimeout(timer);
    pending = true;
    try {
      await load();
    } finally {
      pending = false;
      if (!stopped && !document.hidden) timer = setTimeout(refresh, delay);
    }
  }
  function onVisibility() {
    clearTimeout(timer);
    if (!document.hidden) refresh();
  }
  document.addEventListener('visibilitychange', onVisibility);
  refresh();
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

// Allow a cold start, but let a stalled request yield to the next poll.
export function pollSignal(signal) {
  return AbortSignal.any && AbortSignal.timeout
    ? AbortSignal.any([signal, AbortSignal.timeout(75000)])
    : signal;
}
