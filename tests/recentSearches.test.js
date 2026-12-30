import { describe, expect, it } from 'vitest';
import { addRecentSearch, cleanRecentSearches } from '../src/utils/recentSearches.js';

describe('recent searches cleanup', () => {
  it('drops partial-typing prefix junk from older builds', () => {
    expect(cleanRecentSearches(
      ['Dil hi tho h', 'Dil hi th', 'Dil hi tho', 'Dil hi', 'Dil hi ghi h'],
    )).toEqual(['Dil hi tho h', 'Dil hi ghi h']);
  });
  it('dedupes case-insensitive and caps at 8', () => {
    expect(cleanRecentSearches(['Kesariya', 'kesariya', 'KESARIYA'])).toEqual(['Kesariya']);
    const many = Array.from({ length: 12 }, (_, i) => `song number ${i}`);
    expect(cleanRecentSearches(many)).toHaveLength(8);
  });
  it('adding a full search drops its stored prefixes', () => {
    expect(addRecentSearch(['Dil hi', 'Dil hi toh'], 'Dil hi toh hai'))
      .toEqual(['Dil hi toh hai']);
  });
  it('rejects short and URL queries', () => {
    expect(addRecentSearch([], 'ab')).toEqual([]);
    expect(addRecentSearch([], 'https://youtube.com/watch?v=x')).toEqual([]);
  });
});
