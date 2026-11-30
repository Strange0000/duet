import { expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/index.js';
import { createListeningHistory, hashHistoryKey } from '../src/services/listeningHistory.js';

it('counts real, device-scoped plays for the requested month and locks thin months', async () => {
  const key = 'a'.repeat(64);
  const first = { source: 'youtube', trackId: 'a', title: 'First Song', artist: 'First Artist', secondsListened: 120, listenerCount: 2 };
  const second = { source: 'youtube', trackId: 'b', title: 'Second Song', artist: 'Second Artist', secondsListened: 60, listenerCount: 2 };
  const findMany = vi.fn().mockResolvedValueOnce([
    { memberNames: ['Sam', 'Jo'], plays: [first, first, second, { ...first, listenerCount: 1 }] },
    { memberNames: ['Jo', 'Sam'], plays: [first, second] },
  ]).mockResolvedValueOnce([{ memberNames: ['Sam'], plays: [first] }]);
  const history = createListeningHistory({ session: { findMany } });
  const { app, cleanupInterval } = createApp({ history });
  try {
    const api = () => request(app).get('/api/recap?month=2026-11').set('Authorization', `Bearer ${key}`);
    const result = await api().expect(200);
    expect(result.body.recap).toEqual({
      songCount: 5, seconds: 480, longestSessionSeconds: 300, listeners: ['Sam', 'Jo'],
      topSong: { title: 'First Song', artist: 'First Artist', count: 3 },
      topArtist: 'First Artist', listenerColors: {},
    });
    expect(findMany.mock.calls[0][0].select.plays.where).toEqual({
      deviceKeys: { has: hashHistoryKey(key) },
      playedAt: { gte: new Date('2026-11-01T00:00:00Z'), lt: new Date('2026-12-01T00:00:00Z') },
    });
    expect((await api().expect(200)).body).toEqual({ recap: null, sharedPlayCount: 1 });
    await request(app).get('/api/recap?month=2026-11').expect(401);
  } finally {
    clearInterval(cleanupInterval);
  }
});
