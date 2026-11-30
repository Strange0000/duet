export const TRENDING_CHART = {
  label: 'Billboard Hot 100 · November 28, 2026',
  url: 'https://ca.billboard.com/charts/hot-100/2026-11-28',
};

export const TRENDING_TRACKS = [
  ["Choosin' Texas", 'Ella Langley', 'nUsrYVxrDwI'],
  ['Boston', 'Stella Lefty', 'Xh0GyxWgKPs', '7mHSYevlkLc2zqbwyAp5DJ'],
  ['Dracula (JENNIE Remix)', 'Tame Impala & JENNIE', '0UPDBODtxzw', '5yvVYFDUpbnjcnRBgjwTzM'],
  ['All I Want for Christmas Is You', 'Mariah Carey', 'aAkMkVFwAoo', '4Afwhq3Z3diUZAaNzQSvfL'],
  ['Last Christmas', 'Wham!', 'E8gmARGvPlI', '2yVRURlW6lq9HZOq6ON5vI'],
].map(([title, artist, youtubeId, spotifyId]) => ({
  id: `youtube:${youtubeId}`,
  title,
  artist,
  youtubeId,
  durationSec: null,
  spotifyUri: spotifyId ? `spotify:track:${spotifyId}` : null,
  coverImage: `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`,
}));
