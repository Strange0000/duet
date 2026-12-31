export const CHAT_MEDIA_LIMITS = {
  imageMaxBytes: 5 * 1024 * 1024,
  videoMaxBytes: 15 * 1024 * 1024,
  allowedImages: ['image/jpeg', 'image/png', 'image/webp'],
  allowedVideos: ['video/mp4', 'video/webm'],
};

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

export function validateChatMedia(bytes) {
  const detected = sniffChatMediaType(bytes);
  if (!detected) {
    return { ok: false, error: 'Choose a valid JPG, PNG, WebP image or MP4/WebM video.' };
  }
  const limit = detected.kind === 'video'
    ? CHAT_MEDIA_LIMITS.videoMaxBytes
    : CHAT_MEDIA_LIMITS.imageMaxBytes;
  if (bytes.length > limit) {
    return {
      ok: false,
      error: detected.kind === 'video'
        ? 'Videos must be 15 MB or smaller.'
        : 'Images must be 5 MB or smaller.',
    };
  }
  return { ok: true, ...detected };
}
