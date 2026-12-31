import { describe, expect, it } from 'vitest';
import {
  activityReadKey,
  activityReadMap,
  appendActivityReadKey,
  isActivityEntryRead,
} from '../src/services/activityRead.js';

describe('activity per-entry read keys', () => {
  const older = { id: 'follow-a', createdAt: '2026-12-30T00:00:00.000Z' };
  const tapped = { id: 'like-post-b', createdAt: '2026-12-31T00:00:00.000Z' };

  it('marking one entry read leaves older entries unread', () => {
    const keys = appendActivityReadKey([], activityReadKey(tapped.id, tapped.createdAt));
    const map = activityReadMap(keys);
    expect(isActivityEntryRead(tapped, map)).toBe(true);
    expect(isActivityEntryRead(older, map)).toBe(false);
  });

  it('a recurring id with a newer createdAt is unread again', () => {
    const keys = [activityReadKey('follow-a', '2026-12-30T00:00:00.000Z')];
    const map = activityReadMap(keys);
    expect(isActivityEntryRead(
      { id: 'follow-a', createdAt: '2026-12-31T00:00:00.000Z' }, map)).toBe(false);
  });

  it('FCM push-time key (just after entry creation) still matches', () => {
    const keys = [activityReadKey(tapped.id, '2026-12-31T00:00:05.000Z')];
    expect(isActivityEntryRead(tapped, activityReadMap(keys))).toBe(true);
  });

  it('rejects invalid keys and bounds the stored list', () => {
    expect(activityReadKey('', tapped.createdAt)).toBeNull();
    expect(activityReadKey('x'.repeat(201), tapped.createdAt)).toBeNull();
    expect(activityReadKey('follow-a', 'not-a-date')).toBeNull();
    let keys = ['garbage', 'no-at-sign'];
    for (let i = 0; i < 1100; i++) {
      keys = appendActivityReadKey(keys, activityReadKey(`follow-${i}`, tapped.createdAt));
    }
    expect(keys.length).toBe(1000);
    expect(keys).not.toContain('garbage');
    const once = appendActivityReadKey(keys, keys[0]);
    expect(once.length).toBe(1000);
  });
});
