import { describe, expect, it } from 'vitest';
import { buildNotificationPayload } from '../src/desktop/desktop.js';

describe('rich notification payload', () => {
  it('DM carries sender, preview, avatar icon, label and route', () => {
    const p = buildNotificationPayload('Asha', 'hello there', {
      type: 'dm', avatar: 'https://example.com/a.png', context: '@asha', route: '/messages',
    });
    expect(p.title).toBe('Asha');
    expect(p.body).toBe('hello there');
    expect(p.icon).toBe('https://example.com/a.png');
    expect(p.largeIcon).toBe('https://example.com/a.png');
    expect(p.summary).toBe('Direct message');
    expect(p.largeBody).toContain('@asha');
    expect(p.group).toBe('duet-dm');
    expect(p.extra).toEqual({ type: 'dm', route: '/messages', roomCode: null });
  });
  it('invite carries room context; non-https avatar dropped', () => {
    const p = buildNotificationPayload('Ravi', 'invited you to a listening room', {
      type: 'roomInvite', avatar: 'data:image/png;base64,x', roomCode: 'ABC123', context: 'Room ABC123', route: '/room/ABC123',
    });
    expect(p.icon).toBeUndefined();
    expect(p.summary).toBe('Room invite');
    expect(p.largeBody).toContain('Room ABC123');
    expect(p.extra.roomCode).toBe('ABC123');
  });
  it('labels cover follow/join/chat/dedication and truncates', () => {
    for (const [type, label] of [['follow','New follower'],['join','Joined your room'],['chat','Room chat'],['dedication','Song dedication']]) {
      expect(buildNotificationPayload('X', 'y'.repeat(500), { type }).summary).toBe(label);
    }
    expect(buildNotificationPayload('X', 'y'.repeat(500), {}).body.length).toBe(240);
  });
});
