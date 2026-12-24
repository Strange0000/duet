// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addListeningSeconds, bestTogetherStreak, dominantColorFromPixels, getListeningStats,
  getTogetherStreak, parsePlaylistLinkClient, recordSongPlayed, recordTogetherDay,
  romaniseLyrics, streakFromDays,
} from '../src/utils/localFeatures';

beforeEach(() => localStorage.clear());

describe('artwork tint', () => {
  it('picks the vivid dominant colour and ignores black/white', () => {
    const px = [];
    for (let i = 0; i < 40; i += 1) px.push(200, 30, 60, 255);
    for (let i = 0; i < 40; i += 1) px.push(0, 0, 0, 255, 255, 255, 255, 255);
    expect(dominantColorFromPixels(new Uint8ClampedArray(px))).toEqual({ r: 200, g: 30, b: 60 });
    expect(dominantColorFromPixels(new Uint8ClampedArray([]))).toBeNull();
  });
});

describe('listening stats', () => {
  it('counts songs, minutes and top artist locally', () => {
    recordSongPlayed({ artist: 'Arijit Singh' });
    recordSongPlayed({ artist: 'Arijit Singh' });
    recordSongPlayed({ artist: 'Shreya Ghoshal' });
    addListeningSeconds(185);
    expect(getListeningStats()).toMatchObject({ songsPlayed: 3, minutesListened: 3, topArtist: 'Arijit Singh' });
  });
});

describe('together streak', () => {
  it('counts consecutive days and survives a not-yet-listened today', () => {
    expect(streakFromDays(['2026-12-22', '2026-12-23', '2026-12-24'], '2026-12-25')).toBe(3);
    expect(streakFromDays(['2026-12-20', '2026-12-24'], '2026-12-25')).toBe(1);
    recordTogetherDay('partner:asha', 'Asha', '2026-12-24');
    const today = recordTogetherDay('partner:asha', 'Asha', '2026-12-25');
    expect(today).toMatchObject({ streak: 2, totalDays: 2, name: 'Asha' });
    expect(getTogetherStreak('partner:asha', '2026-12-25').streak).toBe(2);
    expect(bestTogetherStreak('2026-12-25').name).toBe('Asha');
  });
});

describe('playlist link parsing', () => {
  it('accepts YouTube list= and Spotify links, rejects mixes and junk', () => {
    expect(parsePlaylistLinkClient('https://www.youtube.com/watch?v=abc&list=PL1234567890abc')).toEqual({ source: 'youtube', id: 'PL1234567890abc' });
    expect(parsePlaylistLinkClient('https://music.youtube.com/playlist?list=OLAK5uy_abcdefghij')).toEqual({ source: 'youtube', id: 'OLAK5uy_abcdefghij' });
    expect(parsePlaylistLinkClient('https://www.youtube.com/watch?v=abc&list=RDabc123456')).toBeNull();
    expect(parsePlaylistLinkClient('https://example.com/playlist?list=PL1234567890abc')).toBeNull();
    expect(parsePlaylistLinkClient('not a link')).toBeNull();
  });
});

describe('romanisation', () => {
  it('romanises Devanagari, Hangul and Cyrillic', () => {
    expect(romaniseLyrics('तुम ही हो')).toBe('tum hee ho');
    expect(romaniseLyrics('사랑')).toBe('sarang');
    expect(romaniseLyrics('Привет')).toBe('Privet');
    expect(romaniseLyrics('plain english')).toBe('plain english');
  });
});
