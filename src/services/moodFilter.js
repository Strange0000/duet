// Mood chips filter the loaded feed by caption, song and author genres
// (M7 — they used to be decorative). Loading more posts widens the pool.
export const MOOD_FILTERS = ['All vibes', 'Late night', 'Vinyl spins', 'Indie', 'Synthwave', 'Acoustic'];

const MOOD_KEYWORDS = {
  'Late night': ['late night', 'midnight', 'night', 'moon', 'dream', 'lo-fi', 'lofi', 'chill', 'sleep', '3am', '2am'],
  'Vinyl spins': ['vinyl', 'record', 'spin', 'turntable', 'wax', 'lp ', '45rpm', '33rpm'],
  Indie: ['indie', 'alternative', 'bedroom pop', 'shoegaze'],
  Synthwave: ['synthwave', 'synth', 'retrowave', 'vaporwave', 'electronic', 'edm', 'techno', 'house music'],
  Acoustic: ['acoustic', 'unplugged', 'folk', 'guitar', 'piano', 'stripped'],
};

export function matchesMood(post, mood) {
  if (!mood || mood === 'All vibes') return true;
  const keywords = MOOD_KEYWORDS[mood];
  if (!keywords) return true;
  const haystack = [post.text, post.song?.title, post.song?.artist, post.song?.album,
    ...(post.author?.genres ?? [])].filter(Boolean).join(' ').toLowerCase();
  return keywords.some((keyword) => haystack.includes(keyword));
}
