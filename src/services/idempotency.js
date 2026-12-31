// Batch D (D3/D4): one idempotency key per user intent.
//
// A send that times out (Render cold start can take 30-60s) may still
// have landed on the server. Retrying with a NEW key creates a
// duplicate DM/post/comment/playlist/chat message; retrying with the
// SAME key lets the server return the first row instead. So the key
// is created when the intent starts, kept across a failed attempt,
// and only replaced when the draft itself changes or the send
// succeeds (clearIntentKey).

export function newIdempotencyKey() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch { /* fall through */ }
  const bytes = new Uint8Array(16);
  try { crypto.getRandomValues(bytes); } catch { bytes.forEach((_, i) => { bytes[i] = Math.floor(Math.random() * 256); }); }
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// `ref` is a React ref (or any { current } box) holding
// { key, fingerprint } for the in-progress intent.
export function intentKey(ref, fingerprint) {
  if (!ref.current || ref.current.fingerprint !== fingerprint) {
    ref.current = { key: newIdempotencyKey(), fingerprint };
  }
  return ref.current.key;
}

export function clearIntentKey(ref) {
  ref.current = null;
}
