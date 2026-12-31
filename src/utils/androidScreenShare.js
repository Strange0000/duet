// Real Android screen share (1.0.6).
//
// Android WebView has no getDisplayMedia, so capture is native:
// MediaProjection (system consent dialog every session) ->
// DuetScreenShareService VirtualDisplay/ImageReader -> JPEG frames
// over the DuetNative bridge -> drawn onto a canvas here ->
// canvas.captureStream() published on the existing LiveKit JS
// connection as source "screen_share". One participant identity, and
// the existing viewer tiles (web/Windows/Android) render it unchanged.
// A native LiveKit SDK would need a second identity/token and would
// fight the JS participant, so it is deliberately not used.

export function nativeScreenShareBridge(win = typeof window !== 'undefined' ? window : undefined) {
  const bridge = win?.DuetNative;
  if (!bridge || typeof bridge.startScreenShare !== 'function'
      || typeof bridge.stopScreenShare !== 'function') return null;
  try {
    if (typeof bridge.isScreenShareSupported === 'function'
        && !bridge.isScreenShareSupported()) return null;
  } catch { return null; }
  return bridge;
}

export function isDataSaverOn(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try { return storage?.getItem('duet-data-saver') === '1'; } catch { return false; }
}

/**
 * Canvas-backed video track fed by native JPEG frames.
 * drawFrame(base64Jpeg) is called from native via
 * window.__duetScreenFrame; frames arriving while the previous one is
 * still decoding are coalesced to the latest, never queued up.
 */
export function createScreenCanvasTrack({
  width = 540,
  height = 1170,
  doc = typeof document !== 'undefined' ? document : undefined,
  ImageCtor = typeof Image !== 'undefined' ? Image : undefined,
} = {}) {
  const canvas = doc.createElement('canvas');
  canvas.width = Math.max(2, width);
  canvas.height = Math.max(2, height);
  const ctx = canvas.getContext('2d');

  function paintPlaceholder() {
    if (!ctx) return;
    ctx.fillStyle = '#17101f';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#e9ddff';
    ctx.font = `600 ${Math.max(20, Math.round(canvas.width / 18))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('Sharing your screen', canvas.width / 2, canvas.height / 2);
  }
  paintPlaceholder();

  let stream;
  try {
    // Manual frame pacing: native already throttles to 15/8 fps.
    stream = canvas.captureStream(0);
  } catch {
    stream = canvas.captureStream(15);
  }
  const mediaStreamTrack = stream.getVideoTracks()[0];
  if (mediaStreamTrack) {
    try { mediaStreamTrack.contentHint = 'detail'; } catch { /* older WebView */ }
  }
  const requestFrame = () => { try { mediaStreamTrack?.requestFrame?.(); } catch { /* ignore */ } };
  requestFrame();

  let stopped = false;
  let decoding = false;
  let pending = null;

  function drawFrame(base64Jpeg) {
    if (stopped || !base64Jpeg || !ctx || !ImageCtor) return;
    if (decoding) { pending = base64Jpeg; return; }
    decoding = true;
    const img = new ImageCtor();
    img.onload = () => {
      decoding = false;
      if (!stopped) {
        // Batch B: rotation (fullscreen landscape <-> portrait) changes
        // the captured aspect; resize the canvas to the frame instead
        // of stretching it into the starting orientation.
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (w >= 2 && h >= 2 && (Math.abs(w - canvas.width) > 2 || Math.abs(h - canvas.height) > 2)) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        requestFrame();
      }
      if (pending && !stopped) {
        const next = pending;
        pending = null;
        drawFrame(next);
      } else {
        pending = null;
      }
    };
    img.onerror = () => { decoding = false; pending = null; };
    img.src = `data:image/jpeg;base64,${base64Jpeg}`;
  }

  return {
    canvas,
    mediaStreamTrack,
    drawFrame,
    stop() {
      stopped = true;
      pending = null;
      try { mediaStreamTrack?.stop(); } catch { /* already stopped */ }
    },
  };
}
