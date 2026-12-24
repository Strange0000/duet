import React, { useState } from 'react';

// Shared "Load more" control for paged community lists (M8). The parent
// owns the data merge; this owns busy/error state so every list behaves
// the same and a failed page can be retried in place.
export function LoadMore({ hasMore, onLoad, label = 'Load more' }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!hasMore && !failed) return null;
  return <>
    <button type="button" className="studio-app-button" disabled={busy} onClick={async () => {
      if (busy) return;
      setBusy(true);
      setFailed(false);
      try { await onLoad(); }
      catch { setFailed(true); }
      finally { setBusy(false); }
    }}>{busy ? 'Loading…' : failed ? 'Retry loading' : label}</button>
    {failed && <p role="alert">Couldn’t load more. Check your connection and try again.</p>}
  </>;
}

// Append a fetched page, dropping rows already shown (polls can shift the
// first page underneath an offset, so duplicates are expected, not errors).
export function mergePage(existing, page, keyOf) {
  const known = new Set(existing.map(keyOf));
  return existing.concat(page.filter((item) => !known.has(keyOf(item))));
}
