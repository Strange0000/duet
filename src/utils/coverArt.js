// Preserve catalog URLs in shared room data and only resize our own artwork.
export function coverArt(url, width = 144) {
  const local = /^\/(cover-(?:indie|instant|midnight|resonance|soul|synth))\.jpg$/.exec(url);
  return local ? `/optimized/${local[1]}-${width}.webp` : url;
}
