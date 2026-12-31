import React, { useEffect, useState } from 'react';

// R3 (1.0.34): first load never sits on a bare "Loading…" forever.
// After 15s (Render cold start) say plainly the server is waking up and
// offer Retry; the fetch itself is bounded by edgeCases timeouts, so an
// error/empty branch always follows — never infinite Loading.
export const SLOW_LOAD_MS = 15_000;

export default function LoadingState({ label = 'Loading…', onRetry }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_LOAD_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="duet-loading-state" role="status">
      <p>{slow ? 'Still loading — the server may be waking up. This can take up to a minute.' : label}</p>
      {slow && onRetry && (
        <button type="button" onClick={onRetry}>Retry</button>
      )}
    </div>
  );
}
