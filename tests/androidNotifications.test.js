import { describe, expect, it, vi } from 'vitest';
import {
  buildNotificationPayload,
  groupNotificationsByDay,
  loadNotificationPrefs,
  notificationId,
  relativeNotificationTime,
  saveNotificationPrefs,
} from '../src/services/androidNotifications';
import { handleNotificationAction } from '../src/services/nativePlatform';

const allOn = { all: true, sound: true, vibration: true, chat: true, join: true, karaoke: true, invites: true, messages: true, followers: true, likes: true, comments: true, events: true, social: true };

describe('android notification payloads', () => {
  it('chat has reply + open room actions on the chat channel', () => {
    const payload = buildNotificationPayload('chat', {
      senderName: 'Aarav', text: 'This song is perfect', roomCode: 'MQ2Y4Q', messageId: 'm1',
    }, allOn);
    expect(payload.channel).toBe('duet_chat_v2');
    expect(payload.title).toBe('Aarav');
    expect(payload.actions.map((a) => a.id)).toEqual(['reply-room-chat', 'open']);
    expect(payload.actions[0].reply).toBe(true);
  });

  it('join request has approve/decline; karaoke has sing/pass', () => {
    const join = buildNotificationPayload('join', { name: 'Meera', requestId: 'r1', roomCode: 'MQ2Y4Q', listening: 3 }, allOn);
    expect(join.channel).toBe('duet_join_requests_v2');
    expect(join.actions.map((a) => a.label)).toEqual(['Approve', 'Decline']);
    const karaoke = buildNotificationPayload('karaoke', { roomCode: 'MQ2Y4Q', fromName: 'Aarav' }, allOn);
    expect(karaoke.actions.map((a) => a.label)).toEqual(['Sing now', 'Pass']);
  });

  it('message/follow/like/comment/event use their own channels and routes', () => {
    const dm = buildNotificationPayload('message', { name: 'Sana', handle: 'sana', text: 'hi', messageId: 'd1' }, allOn);
    expect(dm.channel).toBe('duet_messages_v2');
    expect(dm.route).toBe('/messages?to=sana');
    expect(dm.markRead).toEqual({ kind: 'dm', handle: 'sana', through: 'd1' });
    const follow = buildNotificationPayload('follow', { actorName: 'Sana', handle: 'sana', entryId: 'e1' }, allOn);
    expect(follow.channel).toBe('duet_social_v2');
    expect(follow.actions[0].id).toBe('follow-back');
    const like = buildNotificationPayload('like', { actorName: 'Rohan', postId: 'p1', entryId: 'e2' }, allOn);
    expect(like.route).toBe('/community?post=p1');
    const comment = buildNotificationPayload('comment', { actorName: 'Rohan', postId: 'p1', text: 'nice', entryId: 'e3' }, allOn);
    expect(comment.title).toContain('commented');
    const event = buildNotificationPayload('event', { eventId: 'MQ2Y4Q', title: 'Party', route: '/party/MQ2Y4Q' }, allOn);
    expect(event.channel).toBe('duet_events_v2');
    expect(event.actions[0].label).toBe('View event');
  });

  it('toggled-off types produce no notification', () => {
    expect(buildNotificationPayload('chat', { roomCode: 'X' }, { ...allOn, chat: false })).toBeNull();
    expect(buildNotificationPayload('follow', {}, { ...allOn, followers: false })).toBeNull();
    expect(buildNotificationPayload('event', {}, { ...allOn, events: false })).toBeNull();
  });

  it('ids are stable per key', () => {
    expect(notificationId('join:r1')).toBe(notificationId('join:r1'));
    expect(notificationId('join:r1')).not.toBe(notificationId('join:r2'));
  });
});

describe('notification prefs + grouping', () => {
  it('prefs round-trip through storage', () => {
    const store = new Map();
    const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
    saveNotificationPrefs({ ...allOn, karaoke: false }, storage);
    expect(loadNotificationPrefs(storage).karaoke).toBe(false);
    expect(loadNotificationPrefs(storage).chat).toBe(true);
  });

  it('groups Today before Earlier', () => {
    const now = new Date('2026-12-30T12:00:00');
    const groups = groupNotificationsByDay([
      { id: 1, createdAt: '2026-12-30T09:00:00' },
      { id: 2, createdAt: '2026-12-29T21:00:00' },
    ], now);
    expect(groups.map((g) => g.label)).toEqual(['Today', 'Earlier']);
    expect(relativeNotificationTime('2026-12-30T11:58:00', now)).toBe('2 min ago');
    expect(relativeNotificationTime('2026-12-29T21:14:00', now)).toContain('Yesterday');
  });
});

describe('notification action routing', () => {
  function fakeWindow(pathname) {
    return {
      location: { pathname, search: '', assign: vi.fn() },
      localStorage: { setItem: vi.fn(), getItem: vi.fn() },
      dispatchEvent: vi.fn(),
    };
  }

  it('room reply in the same room dispatches to RoomView', () => {
    const win = fakeWindow('/room/MQ2Y4Q');
    const result = handleNotificationAction(
      { id: 'reply-room-chat', replyText: 'yes', data: { roomCode: 'MQ2Y4Q' } }, win);
    expect(result).toBe('room');
    expect(win.dispatchEvent).toHaveBeenCalled();
  });

  it('room action from elsewhere queues and opens the room (not faked sent)', () => {
    const win = fakeWindow('/studio');
    const result = handleNotificationAction(
      { id: 'join-approve', data: { requestId: 'r1', roomCode: 'MQ2Y4Q' } }, win);
    expect(result).toBe('queued-room');
    expect(win.localStorage.setItem).toHaveBeenCalled();
    expect(win.location.assign).toHaveBeenCalledWith('/room/MQ2Y4Q');
  });

  it('open tap navigates and forwards mark-read to account handler', () => {
    const win = fakeWindow('/studio');
    const result = handleNotificationAction(
      { id: 'open', data: { route: '/messages?to=sana', markRead: { kind: 'dm', handle: 'sana', through: 'd1' } } }, win);
    expect(result).toBe('open');
    expect(win.dispatchEvent).toHaveBeenCalled();
    expect(win.location.assign).toHaveBeenCalledWith('/messages?to=sana');
  });
});

describe('signature Duet chime channels (1.0.6)', () => {
  it('all alert channels are _v2 with the raw chime sound; legacy deleted', async () => {
    const { readFileSync, existsSync } = await import('node:fs');
    const java = readFileSync(
      'android/app/src/main/java/in/sumitjaiswal/duet/DuetNotifications.java', 'utf8');
    for (const id of ['duet_chat_v2', 'duet_join_requests_v2', 'duet_karaoke_v2',
      'duet_messages_v2', 'duet_social_v2', 'duet_events_v2']) {
      expect(java).toContain(`"${id}"`);
    }
    expect(java).toContain('R.raw.duet_chime');
    expect(java).toContain('channel.setSound(sound');
    expect(java).toContain('USAGE_NOTIFICATION');
    expect(java).toContain('deleteNotificationChannel(legacy)');
    expect(java).toContain('normalizeChannel');
    // Playback/media channel is not a chime channel.
    expect(java).not.toContain('duet_playback_v2');
    // WAV is generated at Android build time, not committed.
    expect(existsSync('scripts/generate-notification-sound.py')).toBe(true);
    const gradle = readFileSync('android/app/build.gradle', 'utf8');
    expect(gradle).toContain('generateDuetChime');
    expect(gradle).toContain('generate-notification-sound.py');
    const server = readFileSync('server/src/services/pushNotifications.js', 'utf8');
    expect(server).toContain("channel: 'duet_messages_v2'");
    expect(server).not.toContain("channel: 'duet_messages'");
  });
});


describe('separate notification settings prefs (1.0.6)', () => {
  it('master switch gates every kind', () => {
    const off = { ...allOn, all: false };
    expect(buildNotificationPayload('chat', { roomCode: 'X' }, off)).toBeNull();
    expect(buildNotificationPayload('message', { handle: 'sana' }, off)).toBeNull();
    expect(buildNotificationPayload('follow', { handle: 'sana' }, off)).toBeNull();
  });

  it('followers/likes/comments/invites gate independently', () => {
    expect(buildNotificationPayload('follow', { handle: 'sana' }, { ...allOn, followers: false })).toBeNull();
    expect(buildNotificationPayload('like', { postId: 'p1' }, { ...allOn, followers: false })).not.toBeNull();
    expect(buildNotificationPayload('like', { postId: 'p1' }, { ...allOn, likes: false })).toBeNull();
    expect(buildNotificationPayload('comment', { postId: 'p1' }, { ...allOn, comments: false })).toBeNull();
    expect(buildNotificationPayload('roomInvite', { roomCode: 'MQ2Y4Q' }, { ...allOn, invites: false })).toBeNull();
    expect(buildNotificationPayload('event', { eventId: 'e1' }, { ...allOn, invites: false })).not.toBeNull();
  });

  it('pre-split social/events off migrates to split keys', () => {
    const store = new Map([['duet-notification-prefs',
      JSON.stringify({ social: false, events: false, chat: true })]]);
    const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
    const prefs = loadNotificationPrefs(storage);
    expect(prefs.followers).toBe(false);
    expect(prefs.likes).toBe(false);
    expect(prefs.comments).toBe(false);
    expect(prefs.invites).toBe(false);
    expect(prefs.chat).toBe(true);
    expect(prefs.sound).toBe(true);
  });

  it('save mirrors every key to native for killed-app FCM', () => {
    const store = new Map();
    const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
    const mirrored = [];
    globalThis.window = { DuetNative: { setNotificationPrefs: (json) => mirrored.push(JSON.parse(json)) },
      dispatchEvent: () => {} };
    try {
      saveNotificationPrefs({ ...allOn, sound: false, vibration: false, likes: false }, storage);
    } finally {
      delete globalThis.window;
    }
    expect(mirrored).toHaveLength(1);
    expect(mirrored[0]).toMatchObject({
      all: true, sound: false, vibration: false, likes: false,
      followers: true, invites: true, chat: true,
    });
  });
});

describe('displayHandle hides listener-UUID handles', () => {
  it('hides raw listener handles, shows real usernames', async () => {
    const { displayHandle } = await import('../src/components/CommunityIdentity.jsx');
    expect(displayHandle({ handle: 'listener-4267c70034e3fabcf4d08968507715d6' })).toBeNull();
    expect(displayHandle({ handle: 'listener-4267c70034e3fabcf4d08968507715d6', username: 'yamsum' })).toBe('@yamsum');
    expect(displayHandle({ handle: 'sana' })).toBe('@sana');
    expect(displayHandle({})).toBeNull();
    expect(displayHandle(null)).toBeNull();
  });
});
