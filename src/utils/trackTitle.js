/**
 * Strips noisy soundtrack / tribute suffixes for crisp mobile card display
 * while preserving the original title for audio search and room creation.
 */
export function cleanTrackTitle(title = '') {
  const cleaned = String(title || '')
    .replace(/\s*\(From\s+"[^"]*"\)/gi, '')
    .replace(/\s*\(From\s+'[^']*'\)/gi, '')
    .replace(/\s*\(Originally Performed [Bb]y [^)]*\)/gi, '')
    .replace(/\s*\[(?:Instrumental|Karaoke)\s+Version\]/gi, '')
    .replace(/\s*\(In the Style of [^)]*\)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || String(title || '');
}
