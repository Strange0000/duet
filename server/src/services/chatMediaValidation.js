const MB = 1024 * 1024;

function parsePositiveBytes(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export const CHAT_MEDIA_LIMITS = {
  imageMaxBytes: 5 * MB,
  videoMaxBytes: 15 * MB,
  allowedImages: ['image/jpeg', 'image/png', 'image/webp'],
  allowedVideos: ['video/mp4', 'video/webm'],
};

/**
 * Persistent DM media limits sized for Neon Postgres 1 GB free tier.
 * Keeps ~500 MB reserved for relational tables, WAL, and indexes.
 * Never deletes existing user media automatically.
 */
export function readDmMediaLimits(env = process.env) {
  return {
    imageMaxBytes: parsePositiveBytes(env.DM_MEDIA_IMAGE_MAX_BYTES, 5 * MB),
    videoMaxBytes: parsePositiveBytes(env.DM_MEDIA_VIDEO_MAX_BYTES, 10 * MB),
    userQuotaBytes: parsePositiveBytes(env.DM_MEDIA_USER_QUOTA_BYTES, 25 * MB),
    globalQuotaBytes: parsePositiveBytes(env.DM_MEDIA_GLOBAL_QUOTA_BYTES, 500 * MB),
  };
}

export const DM_MEDIA_LIMITS = readDmMediaLimits({});

export function formatMediaMB(bytes) {
  const value = Math.max(0, Number(bytes) || 0) / MB;
  return `${value % 1 === 0 ? value.toFixed(0) : value.toFixed(1)} MB`;
}

/**
 * Sniff image/video container magic bytes so spoofed Content-Type headers
 * cannot store arbitrary files in room RAM or DM storage.
 */
export function sniffChatMediaType(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { kind: 'image', contentType: 'image/jpeg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return { kind: 'image', contentType: 'image/png' };
  }
  // WebP: RIFF....WEBP
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    return { kind: 'image', contentType: 'image/webp' };
  }
  // MP4 / ISO BMFF: ....ftyp
  if (bytes.toString('ascii', 4, 8) === 'ftyp') {
    return { kind: 'video', contentType: 'video/mp4' };
  }
  // WebM / EBML: 1A 45 DF A3
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { kind: 'video', contentType: 'video/webm' };
  }
  return null;
}

export function validateChatMedia(bytes, limits = CHAT_MEDIA_LIMITS) {
  const detected = sniffChatMediaType(bytes);
  if (!detected) {
    return { ok: false, error: 'Choose a valid JPG, PNG, WebP image or MP4/WebM video.' };
  }
  const imageMax = limits?.imageMaxBytes ?? CHAT_MEDIA_LIMITS.imageMaxBytes;
  const videoMax = limits?.videoMaxBytes ?? CHAT_MEDIA_LIMITS.videoMaxBytes;
  const limit = detected.kind === 'video' ? videoMax : imageMax;
  if (bytes.length > limit) {
    return {
      ok: false,
      code: 'MEDIA_TOO_LARGE',
      error: detected.kind === 'video'
        ? `Videos must be ${formatMediaMB(videoMax)} or smaller.`
        : `Images must be ${formatMediaMB(imageMax)} or smaller.`,
    };
  }
  return { ok: true, ...detected };
}
