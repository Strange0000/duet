// Android notification design (1.0.5): channels, per-type toggles, payload
// builders and Today/Earlier grouping. Native posting lives in
// DuetNotifications.java behind window.DuetNative.showNotification(json).
// Website/Windows never call this (callers gate on isAndroidApp()).

// _v2 channel ids (1.0.6): Android freezes a channel's sound at
// creation, so the signature Duet chime (res/raw/duet_chime, the
// A4->C#5->E5 plum arpeggio) needed fresh channels. Native deletes
// the old ids in DuetNotifications.ensureChannels. Playback/media
// channel is unchanged and stays silent/low.
export const NOTIFICATION_CHANNELS = {
  playback: 'duet_playback',
  chat: 'duet_chat_v2',
  join: 'duet_join_requests_v2',
  karaoke: 'duet_karaoke_v2',
  messages: 'duet_messages_v2',
  social: 'duet_social_v2',
  events: 'duet_events_v2',
};

// Separate Notification Settings screen (Sumit, 2026-12-30): master
// switch, per-type toggles (social split into followers/likes/
// comments, room invites split from events), sound + vibration.
// Every key is mirrored to native SharedPreferences so FCM pushes
// while the app is killed honour the same switches.
export const NOTIFICATION_TOGGLES = [
  { key: 'chat', label: 'Chat messages', detail: 'Room chat while you are away', section: 'Room' },
  { key: 'join', label: 'Join requests', detail: 'Approve from notification', section: 'Room' },
  { key: 'karaoke', label: 'Karaoke turns', detail: 'When the mic passes to you', section: 'Room' },
  { key: 'invites', label: 'Room invites', detail: 'When someone invites you to a room', section: 'Room' },
  { key: 'messages', label: 'Messages', detail: 'Direct messages, reply from notification', section: 'People' },
  { key: 'followers', label: 'New followers', detail: 'When someone follows you', section: 'People' },
  { key: 'likes', label: 'Likes', detail: 'Likes on your posts', section: 'People' },
  { key: 'comments', label: 'Comments', detail: 'Comments on your posts', section: 'People' },
  { key: 'events', label: 'Events & reminders', detail: 'Scheduled party invites and reminders', section: 'Events' },
];

export const NOTIFICATION_PREF_KEYS = [
  'all', 'sound', 'vibration', 'updates',
  ...NOTIFICATION_TOGGLES.map(({ key }) => key),
  // Legacy keys kept for older payloads/prefs migration.
  'social',
];

const PREFS_KEY = 'duet-notification-prefs';
const DEFAULT_PREFS = {
  all: true, sound: true, vibration: true, updates: true,
  chat: true, join: true, karaoke: true, invites: true, messages: true,
  followers: true, likes: true, comments: true, events: true, social: true,
};

export function loadNotificationPrefs(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw);
    const prefs = { ...DEFAULT_PREFS };
    for (const key of NOTIFICATION_PREF_KEYS) {
      if (typeof parsed?.[key] === 'boolean') prefs[key] = parsed[key];
    }
    // Migration: pre-split prefs only had social/events. A user who
    // turned Social off must not get followers/likes/comments back.
    if (parsed?.social === false) {
      for (const key of ['followers', 'likes', 'comments']) {
        if (typeof parsed?.[key] !== 'boolean') prefs[key] = false;
      }
    }
    if (parsed?.events === false && typeof parsed?.invites !== 'boolean') {
      prefs.invites = false;
    }
    return prefs;
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveNotificationPrefs(prefs, storage = globalThis.localStorage) {
  const clean = { ...DEFAULT_PREFS };
  for (const key of NOTIFICATION_PREF_KEYS) clean[key] = prefs?.[key] !== false;
  // Keep the legacy social key in sync for older native/server code.
  clean.social = clean.followers || clean.likes || clean.comments;
  try { storage?.setItem(PREFS_KEY, JSON.stringify(clean)); } catch { /* in-memory only */ }
  // Mirror into native prefs so a killed-app FCM push respects the same
  // switches (DuetNotifications.toggleEnabled reads SharedPreferences).
  try { bridge()?.setNotificationPrefs?.(JSON.stringify(clean)); } catch { /* web/desktop */ }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('duet:notification-prefs', { detail: clean }));
  }
  return clean;
}

function bridge() {
  return typeof window !== 'undefined' ? window.DuetNative ?? null : null;
}

/** Stable numeric notification id from a string key (Android int range). */
export function notificationId(key) {
  let hash = 0;
  const text = String(key ?? 'duet');
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  return 10000 + (Math.abs(hash) % 900000);
}

const SOCIAL_TEXT = {
  follow: 'started following you',
  like: 'liked your post',
  comment: 'commented on your post',
  dedication: 'dedicated a song to you',
};

/**
 * Build a native notification payload, or null when the type is toggled off.
 * Payload: { id, channel, title, body, subText, avatar, route, actions[] }
 * actions: { id, label, reply?: true, data?: {...} } — native turns these
 * into PendingIntents; taps/actions come back as duet:native-notification.
 */
export function buildNotificationPayload(kind, data = {}, prefs = loadNotificationPrefs()) {
  if (prefs.all === false) return null;
  const toggleKey = kind === 'join' ? 'join'
    : kind === 'chat' ? 'chat'
    : kind === 'karaoke' ? 'karaoke'
    : kind === 'message' ? 'messages'
    : kind === 'event' ? 'events'
    : kind === 'roomInvite' ? 'invites'
    : kind === 'follow' ? 'followers'
    : kind === 'like' ? 'likes'
    : kind === 'comment' ? 'comments'
    : 'social';
  if (prefs[toggleKey] === false) return null;
  const room = data.roomCode ? `Room ${data.roomCode}` : null;

  switch (kind) {
    case 'chat':
      return {
        id: notificationId(`chat:${data.roomCode}:${data.messageId ?? data.senderName}`),
        kind: 'chat',
        channel: NOTIFICATION_CHANNELS.chat,
        title: data.senderName || 'Room chat',
        body: data.text || 'Sent a message',
        subText: [room, data.songTitle].filter(Boolean).join(' · ') || 'Duet room chat',
        avatar: data.avatar || null,
        route: data.roomCode ? `/room/${data.roomCode}` : '/studio',
        actions: [
          { id: 'reply-room-chat', label: `Reply${data.senderName ? ` to ${data.senderName}` : ''}`, reply: true, data: { roomCode: data.roomCode } },
          { id: 'open', label: 'Open room', data: { route: data.roomCode ? `/room/${data.roomCode}` : '/studio' } },
        ],
      };
    case 'join':
      return {
        id: notificationId(`join:${data.requestId}`),
        kind: 'join',
        channel: NOTIFICATION_CHANNELS.join,
        title: `${data.name || 'Someone'} wants to join`,
        body: room ? `Your room ${data.roomCode}${data.listening ? ` · ${data.listening} listening now` : ''}` : 'Tap to approve',
        subText: 'Duet join request',
        avatar: data.avatar || null,
        route: data.roomCode ? `/room/${data.roomCode}` : '/studio',
        actions: [
          { id: 'join-approve', label: 'Approve', data: { requestId: data.requestId, roomCode: data.roomCode } },
          { id: 'join-decline', label: 'Decline', data: { requestId: data.requestId, roomCode: data.roomCode } },
        ],
      };
    case 'karaoke':
      return {
        id: notificationId(`karaoke:${data.roomCode}:${data.turnId ?? ''}`),
        kind: 'karaoke',
        channel: NOTIFICATION_CHANNELS.karaoke,
        title: 'Your turn on stage 🎤',
        body: data.fromName
          ? `${data.fromName} passed the mic to you${data.roomCode ? ` in ${data.roomCode}` : ''}`
          : 'The mic is yours',
        subText: 'Duet karaoke',
        avatar: data.avatar || null,
        route: data.roomCode ? `/room/${data.roomCode}` : '/studio',
        actions: [
          { id: 'karaoke-sing', label: 'Sing now', data: { roomCode: data.roomCode } },
          { id: 'karaoke-pass', label: 'Pass', data: { roomCode: data.roomCode } },
        ],
      };
    case 'message':
      return {
        id: notificationId(`dm:${data.handle}:${data.messageId ?? ''}`),
        kind: 'message',
        channel: NOTIFICATION_CHANNELS.messages,
        title: data.name || 'New message',
        body: data.text || 'Sent you a message',
        subText: data.handle ? `@${data.handle}` : 'Duet message',
        avatar: data.avatar || null,
        route: data.handle ? `/messages?to=${encodeURIComponent(data.handle)}` : '/messages',
        markRead: data.messageId ? { kind: 'dm', handle: data.handle, through: data.messageId } : null,
        actions: [
          { id: 'reply-dm', label: 'Reply', reply: true, data: { handle: data.handle } },
          { id: 'open', label: 'Open', data: { route: data.handle ? `/messages?to=${encodeURIComponent(data.handle)}` : '/messages' } },
        ],
      };
    case 'event':
      return {
        // entryId (room invites) keeps the id identical to the FCM push
        // notificationKey (event:invite-<room>-<handle>) for shade dedupe.
        id: notificationId(`event:${data.eventId ?? data.entryId ?? data.title}`),
        kind: 'event',
        channel: NOTIFICATION_CHANNELS.events,
        title: data.title || 'Scheduled party',
        body: data.body || 'You are invited to a listening party',
        subText: 'Duet event',
        avatar: data.avatar || null,
        route: data.route || '/scheduled',
        markRead: data.entryId ? { kind: 'activity', entryId: data.entryId, createdAt: data.createdAt } : null,
        actions: [{ id: 'open', label: 'View event', data: { route: data.route || '/scheduled' } }],
      };
    default: { // follow / like / comment / dedication / roomInvite / announcement
      const actor = data.actorName || 'Someone';
      const isFollow = kind === 'follow';
      const route = kind === 'roomInvite' && data.roomCode
        ? `/room/${data.roomCode}`
        : data.postId ? `/community?post=${encodeURIComponent(data.postId)}`
        : data.handle ? `/profile/${encodeURIComponent(data.handle)}` : '/notifications';
      return {
        id: notificationId(kind === 'roomInvite'
          ? `event:${data.eventId ?? data.entryId ?? data.title}`
          : `social:${data.entryId ?? `${kind}:${actor}`}`),
        kind: kind || 'social',
        channel: kind === 'roomInvite' ? NOTIFICATION_CHANNELS.events : NOTIFICATION_CHANNELS.social,
        title: kind === 'roomInvite' ? `${actor} invited you to a room` : `${actor} ${SOCIAL_TEXT[kind] || 'sent you an update'}`,
        body: data.text || (kind === 'roomInvite' && data.roomCode ? `Room ${data.roomCode} · tap to join` : 'Tap to view'),
        subText: 'Duet',
        avatar: data.avatar || null,
        route,
        markRead: data.entryId ? { kind: 'activity', entryId: data.entryId, createdAt: data.createdAt } : null,
        actions: isFollow && data.handle
          ? [
              { id: 'follow-back', label: 'Follow back', data: { handle: data.handle } },
              { id: 'open', label: 'View profile', data: { route } },
            ]
          : [{ id: 'open', label: 'View', data: { route } }],
      };
    }
  }
}

/** Post a notification through the native bridge. Returns payload or null. */
export function postAndroidNotification(kind, data, prefs) {
  const payload = buildNotificationPayload(kind, data, prefs);
  if (!payload) return null;
  try {
    bridge()?.showNotification?.(JSON.stringify(payload));
  } catch { /* bridge unavailable (web/desktop) */ }
  return payload;
}

export function cancelAndroidNotification(id) {
  try { bridge()?.cancelNotification?.(Number(id)); } catch { /* ignore */ }
}

/** 'granted' | 'denied' | 'unknown' (pre-Android-13 counts as granted). */
export function notificationPermissionState() {
  try {
    return bridge()?.notificationPermissionState?.() || 'unknown';
  } catch {
    return 'unknown';
  }
}

export function openAndroidNotificationSettings() {
  try { bridge()?.openNotificationSettings?.(); } catch { /* ignore */ }
}

/** Group bell entries into Today / Earlier (design screen 4). */
export function groupNotificationsByDay(entries, now = new Date()) {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const today = [];
  const earlier = [];
  for (const entry of entries ?? []) {
    const at = new Date(entry.createdAt).getTime();
    if (Number.isFinite(at) && at >= startOfToday) today.push(entry);
    else earlier.push(entry);
  }
  return [
    ...(today.length ? [{ label: 'Today', entries: today }] : []),
    ...(earlier.length ? [{ label: 'Earlier', entries: earlier }] : []),
  ];
}

/** Short relative time for bell rows: "2 min ago", "Yesterday, 9:14 PM". */
export function relativeNotificationTime(createdAt, now = new Date()) {
  const at = new Date(createdAt);
  if (Number.isNaN(at.getTime())) return '';
  const diffMs = now.getTime() - at.getTime();
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes} min ago`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (at.getTime() >= startOfToday) return time;
  if (at.getTime() >= startOfToday - 86400000) return `Yesterday, ${time}`;
  return `${at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`;
}

/**
 * Play the signature Duet chime (A4->C#5->E5 plum arpeggio).
 * Native plays the exact res/raw/duet_chime.wav the channels use;
 * web/desktop fallback synthesises the same notes. Used by the
 * Notification Settings "Play sound" test button.
 */
export function playDuetChime() {
  try {
    if (bridge()?.playNotificationSound) {
      bridge().playNotificationSound();
      return true;
    }
  } catch { /* fall through to synth */ }
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return false;
    const ctx = new Ctx();
    if (ctx.state === 'suspended') void ctx.resume();
    [440, 554.37, 659.25].forEach((freq, i) => {
      const t0 = ctx.currentTime + i * 0.11;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(0.16, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.6);
      gain.connect(ctx.destination);
      [freq, freq * 2].forEach((f, j) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = f;
        const og = ctx.createGain();
        og.gain.value = j === 0 ? 1 : 0.18;
        osc.connect(og).connect(gain);
        osc.start(t0);
        osc.stop(t0 + 0.65);
      });
    });
    window.setTimeout(() => {
      try { void ctx.close?.(); } catch { /* ignore */ }
    }, 950);
    return true;
  } catch { return false; }
}
