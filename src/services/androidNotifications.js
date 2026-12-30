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

export const NOTIFICATION_TOGGLES = [
  { key: 'chat', label: 'Chat messages', detail: 'Room chat while you are away' },
  { key: 'join', label: 'Join requests', detail: 'Approve from notification' },
  { key: 'karaoke', label: 'Karaoke turns', detail: 'When the mic passes to you' },
  { key: 'messages', label: 'Messages', detail: 'Direct messages, reply from notification' },
  { key: 'social', label: 'Social', detail: 'New followers, likes and comments' },
  { key: 'events', label: 'Events', detail: 'Scheduled party invites and reminders' },
];

const PREFS_KEY = 'duet-notification-prefs';
const DEFAULT_PREFS = { chat: true, join: true, karaoke: true, messages: true, social: true, events: true };

export function loadNotificationPrefs(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw);
    const prefs = { ...DEFAULT_PREFS };
    for (const { key } of NOTIFICATION_TOGGLES) {
      if (typeof parsed?.[key] === 'boolean') prefs[key] = parsed[key];
    }
    return prefs;
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveNotificationPrefs(prefs, storage = globalThis.localStorage) {
  const clean = { ...DEFAULT_PREFS };
  for (const { key } of NOTIFICATION_TOGGLES) clean[key] = prefs?.[key] !== false;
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
  const toggleKey = kind === 'join' ? 'join'
    : kind === 'chat' ? 'chat'
    : kind === 'karaoke' ? 'karaoke'
    : kind === 'message' ? 'messages'
    : kind === 'event' ? 'events'
    : 'social';
  if (prefs[toggleKey] === false) return null;
  const room = data.roomCode ? `Room ${data.roomCode}` : null;

  switch (kind) {
    case 'chat':
      return {
        id: notificationId(`chat:${data.roomCode}:${data.messageId ?? data.senderName}`),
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
        channel: NOTIFICATION_CHANNELS.events,
        title: data.title || 'Scheduled party',
        body: data.body || 'You are invited to a listening party',
        subText: 'Duet event',
        avatar: data.avatar || null,
        route: data.route || '/scheduled',
        markRead: data.entryId ? { kind: 'activity', through: data.createdAt } : null,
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
        id: notificationId(`social:${data.entryId ?? `${kind}:${actor}`}`),
        channel: kind === 'roomInvite' ? NOTIFICATION_CHANNELS.events : NOTIFICATION_CHANNELS.social,
        title: kind === 'roomInvite' ? `${actor} invited you to a room` : `${actor} ${SOCIAL_TEXT[kind] || 'sent you an update'}`,
        body: data.text || (kind === 'roomInvite' && data.roomCode ? `Room ${data.roomCode} · tap to join` : 'Tap to view'),
        subText: 'Duet',
        avatar: data.avatar || null,
        route,
        markRead: data.entryId ? { kind: 'activity', through: data.createdAt } : null,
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
