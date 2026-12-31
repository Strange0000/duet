import React, { memo, useEffect, useState } from 'react';
import { Film, Image as ImageIcon, Reply, X } from 'lucide-react';

export const CHAT_MEDIA_ACCEPT = 'image/jpeg,image/png,image/webp,video/mp4,video/webm';
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const VIDEO_MAX_BYTES = 15 * 1024 * 1024;
export const DM_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const DM_VIDEO_MAX_BYTES = 10 * 1024 * 1024;
export const DM_USER_QUOTA_MB = 25;

export function validateChatMediaFile(file, limits = {}) {
  if (!file) return { ok: false, error: 'Choose an image or video.' };
  const type = String(file.type || '').toLowerCase();
  const isImage = ['image/jpeg', 'image/png', 'image/webp'].includes(type);
  const isVideo = ['video/mp4', 'video/webm'].includes(type);
  if (!isImage && !isVideo) {
    return { ok: false, error: 'Only JPG, PNG, WebP images and MP4/WebM videos are supported.' };
  }
  const imageMax = limits.imageMaxBytes ?? IMAGE_MAX_BYTES;
  const videoMax = limits.videoMaxBytes ?? VIDEO_MAX_BYTES;
  const limit = isVideo ? videoMax : imageMax;
  if (file.size > limit) {
    const label = `${Math.round(limit / (1024 * 1024))} MB`;
    return { ok: false, error: isVideo ? `Videos must be ${label} or smaller.` : `Images must be ${label} or smaller.` };
  }
  return { ok: true, kind: isVideo ? 'video' : 'image', contentType: type };
}

export function ReplyQuote({ reply, onJump }) {
  if (!reply) return null;
  const preview = reply.text
    || (reply.mediaKind === 'video' ? 'Video attachment' : reply.mediaKind === 'image' ? 'Image attachment' : 'Message');
  return (
    <button
      type="button"
      className="chat-reply-quote"
      onClick={() => onJump?.(reply.id)}
      aria-label={`Jump to replied message from ${reply.senderName || 'listener'}`}
    >
      <span className="chat-reply-quote-author">{reply.senderName || 'Listener'}</span>
      <span className="chat-reply-quote-text">{preview}</span>
    </button>
  );
}

export function ReplyDraftBar({ replyTo, onClear }) {
  if (!replyTo) return null;
  const preview = replyTo.text
    || (replyTo.mediaKind === 'video' ? 'Video attachment' : replyTo.mediaKind === 'image' ? 'Image attachment' : 'Message');
  return (
    <div className="chat-draft-bar" role="status" aria-live="polite">
      <Reply size={15} aria-hidden="true" className="chat-draft-icon" />
      <div className="chat-draft-copy">
        <strong>Replying to {replyTo.senderName || 'listener'}</strong>
        <span>{preview}</span>
      </div>
      <button type="button" className="chat-draft-close" onClick={onClear} aria-label="Cancel reply">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

export function MediaDraftBar({ draft, onClear, ephemeral = false }) {
  if (!draft) return null;
  return (
    <div className="chat-draft-bar chat-media-draft" role="status" aria-live="polite">
      {draft.kind === 'video' ? (
        <span className="chat-draft-thumb chat-draft-thumb-video" aria-hidden="true">
          <Film size={16} />
        </span>
      ) : (
        <img className="chat-draft-thumb" src={draft.previewUrl} alt="Selected image preview" />
      )}
      <div className="chat-draft-copy">
        <strong>{draft.kind === 'video' ? 'Video ready' : 'Image ready'}</strong>
        <span>
          {ephemeral
            ? 'Clears when the room ends'
            : `${draft.file?.name || 'Saved in conversation'} · max 5 MB img / 10 MB vid (${DM_USER_QUOTA_MB} MB/account)`}
        </span>
      </div>
      <button type="button" className="chat-draft-close" onClick={onClear} aria-label="Remove attachment">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

// R4/F (1.0.34): session media cache. The old code fetched a blob per
// mount and revoked its object URL on unmount; list re-renders/remounts
// then showed the striped broken bar. Cache url -> blob URL for the
// session and never revoke while the app lives.
const mediaCache = new Map();
export function cachedChatMedia(url, token, fetcher = fetch) {
  if (!mediaCache.has(url)) {
    const pending = fetcher(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    }).then((res) => {
      if (res.status === 404) return null;
      if (!res.ok) throw new Error('Failed to load media');
      return res.blob();
    }).then((blob) => (blob ? URL.createObjectURL(blob) : null));
    pending.catch(() => mediaCache.delete(url));
    mediaCache.set(url, pending);
  }
  return mediaCache.get(url);
}
export function clearChatMediaCache() { mediaCache.clear(); }

function ChatMediaAttachment({ url, token, kind = 'image', localUrl, expiredText = 'Media expired when the room ended.' }) {
  const [blobUrl, setBlobUrl] = useState(localUrl || '');
  const [status, setStatus] = useState(localUrl ? 'ready' : 'loading');
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (localUrl) {
      setBlobUrl(localUrl);
      setStatus('ready');
      return undefined;
    }
    if (!url) {
      setStatus('expired');
      return undefined;
    }
    let alive = true;
    setStatus('loading');
    cachedChatMedia(url, token)
      .then((objectUrl) => {
        if (!alive) return;
        if (!objectUrl) { setStatus('expired'); return; }
        setBlobUrl(objectUrl);
        setStatus('ready');
      })
      .catch(() => { if (alive) setStatus('error'); });
    return () => { alive = false; };
  }, [url, token, localUrl]);

  if (status === 'loading') {
    return (
      <div className="chat-media-state" role="status">
        {kind === 'video' ? <Film size={16} aria-hidden="true" /> : <ImageIcon size={16} aria-hidden="true" />}
        <span>Loading {kind}…</span>
      </div>
    );
  }
  if (status === 'expired' || status === 'error' || !blobUrl) {
    return (
      <div className="chat-media-state chat-media-expired" role="status">
        {kind === 'video' ? <Film size={16} aria-hidden="true" /> : <ImageIcon size={16} aria-hidden="true" />}
        <span>{status === 'expired' ? expiredText : `Could not load ${kind}.`}</span>
      </div>
    );
  }

  if (kind === 'video') {
    return (
      <div className="chat-media-wrap">
        <video className="chat-media-video" src={blobUrl} controls playsInline preload="metadata" />
      </div>
    );
  }

  return (
    <>
      <button type="button" className="chat-media-btn" onClick={() => setExpanded(true)} aria-label="View full image">
        <img className="chat-media-image" src={blobUrl} alt="Shared image" loading="lazy" />
      </button>
      {expanded && (
        <div className="chat-media-lightbox" role="dialog" aria-modal="true" aria-label="Image preview" onClick={() => setExpanded(false)}>
          <button type="button" className="chat-media-lightbox-close" aria-label="Close preview" onClick={() => setExpanded(false)}>
            <X size={20} aria-hidden="true" />
          </button>
          <img src={blobUrl} alt="Shared image full size" onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </>
  );
}

export default memo(ChatMediaAttachment);
