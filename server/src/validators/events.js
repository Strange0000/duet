import { z } from 'zod';
import { listenerColor, listenerName, presetAvatar, roomNameSchema } from './listenerProfile.js';
const accountToken = z.string().min(1).max(8192).optional();

export const roomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z2-9]{6}$/, 'Room code must be 6 valid characters');

export const sourceSchema = z.enum(['youtube', 'audio', 'local', 'spotify']);

const safeMediaUrl = z.string().max(500).refine((value) => {
  if (/^\/(?!\/)/.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1'));
  } catch {
    return false;
  }
}, 'URL must use https:// or a relative path.');

export const trackSchema = z.object({
  id: z.string().min(1).max(128),
  title: z.string().trim().min(1).max(200),
  artist: z.string().trim().min(1).max(200),
  album: z.string().trim().max(200).optional().default('Single'),
  durationSec: z.number().finite().min(1).max(43200).nullable(),
  // N-02: durationSec may be null ("unknown") for tracks resolved via oEmbed
  // without a YouTube API key; the client reports the real duration later
  // via player:duration. The room store treats null as durationMs 0.
  coverImage: safeMediaUrl.nullable().optional(),
  coverGradient: z.string().max(120).optional(),
  accentColor: z.string().max(32).optional(),
  secondaryColor: z.string().max(32).optional(),
  audiusId: z.string().regex(/^[a-zA-Z0-9]{1,32}$/).optional(),
  uploadId: z.string().uuid().optional(),
  saavnId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
    .refine(() => process.env.ENABLE_JIOSAAVN === 'true', 'JioSaavn is disabled on this server.').optional(),
  youtubeId: z.string().max(64).nullable().optional(),
  spotifyUri: z.string().max(64).regex(/^spotify:track:[A-Za-z0-9]+$/).nullable().optional(),
  localFixtureId: z.string().max(64).nullable().optional(),
  sourceAttribution: z.string().max(120).optional(),
  attributionUrl: safeMediaUrl.optional(),
  dedication: z.string().trim().max(180).optional(),
});
const roomTrack = trackSchema.refine(track => !(track.audiusId || track.uploadId || track.saavnId) ||
  [track.audiusId, track.uploadId, track.saavnId, track.youtubeId, track.spotifyUri, track.localFixtureId].filter(Boolean).length === 1,
  'Choose one recording source.');

export const createRoomSchema = z.object({
  name: listenerName.optional().default('Host'),
  source: sourceSchema.optional().default('youtube'),
  avatar: presetAvatar.optional(),
  accountToken,
  initialTracks: z.array(roomTrack.refine(track => !track.uploadId)).max(20).optional(),
  roomName: roomNameSchema.optional(),
  requireApproval: z.boolean().optional(),
  isPublic: z.boolean().optional(),
  appearance: z.enum(['light', 'dark']).optional(),
  replaySessionId: z.string().max(90).optional(),
  historyKey: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

export const joinRoomSchema = z.object({
  roomCode: roomCodeSchema,
  name: listenerName.optional().default('Guest'),
  color: listenerColor.optional(),
  avatar: presetAvatar.optional(),
  accountToken,
  source: sourceSchema.optional().default('youtube'),
  // M4: idempotent rejoin — a returning participant sends the sessionToken
  // from their first join and reuses the same slot instead of hitting ROOM_FULL.
  sessionToken: z.string().min(16).max(128).optional(),
});

export const reconnectRoomSchema = z.object({
  roomCode: roomCodeSchema,
  sessionToken: z.string().min(16).max(128),
});

export const commandBaseSchema = z.object({
  commandId: z.string().min(1).max(80).optional(),
  expectedRoomVersion: z.number().int().nonnegative().optional(),
});

// N-13: generic command payload (no track/queue data) for player:next,
// player:previous and queue:clear.
export const commandSchema = commandBaseSchema;
export const playerStepSchema = commandBaseSchema.extend({
  expectedTrackVersion: z.number().int().nonnegative().optional(),
});
export const karaokeSchema = commandBaseSchema.extend({
  action: z.enum(['start', 'stop', 'singer', 'select', 'next', 'previous', 'backing']),
  queueItemId: z.string().min(1).max(80).optional(),
  track: roomTrack.refine(t => Boolean(t.saavnId || t.audiusId), 'Select an audio version.').optional(),
  sessionId: z.number().int().positive().optional(),
  singerId: z.string().min(1).max(100).optional(),
});

export const playerStatusSchema = z.object({
  sleepYield: z.boolean().optional(),
  startedTrackVersion: z.number().int().nonnegative().optional(),
  ready: z.boolean().optional(),
  buffering: z.boolean().optional(),
  reportedPositionMs: z.number().finite().min(0).max(43200000).optional(),
  driftMs: z.number().finite().min(-600000).max(600000).optional(),
  endedDurationMs: z.number().int().min(15000).max(43200000).optional(),
  endedTrackVersion: z.number().int().nonnegative().optional(),
});

export const playerPlaySchema = commandBaseSchema.extend({
  expectedTrackVersion: z.number().int().nonnegative().optional(),
  positionMs: z.number().finite().min(0).max(43200000).optional(),
  exactPosition: z.boolean().optional(),
  scheduleLeadMs: z.number().int().min(0).max(3000).optional(),
});

export const playerPauseSchema = commandBaseSchema.extend({
  expectedTrackVersion: z.number().int().nonnegative().optional(),
  positionMs: z.number().finite().min(0).max(43200000).optional(),
  exactPosition: z.boolean().optional(),
});

export const playerSeekSchema = commandBaseSchema.extend({
  expectedTrackVersion: z.number().int().nonnegative().optional(),
  positionMs: z.number().finite().min(0).max(43200000),
});

// N-02: client reports the real duration from player.getDuration() once a
// track starts playing, so the server can correct an unknown (oEmbed) duration.
export const playerDurationSchema = z.object({
  durationMs: z.number().finite().min(15000).max(43200000),
  trackVersion: z.number().int().nonnegative(),
});

export const queueAddSchema = commandBaseSchema.extend({
  track: roomTrack,
  playNow: z.boolean().optional().default(false),
});

// Batch add: playlist import (YouTube-resolved tracks) and saved
// playlist reuse (any reusable source). Every track still goes through
// addToQueue, so guest-add/DJ/host rules, upload ownership and dedupe
// are enforced per track exactly like a single queue:add.
export const queueImportSchema = z.object({
  tracks: z.array(roomTrack).min(1).max(50),
});

export const queueRemoveSchema = commandBaseSchema.extend({
  queueItemId: z.string().min(1).max(80),
});

export const queueReorderSchema = commandBaseSchema.extend({
  fromIndex: z.number().int().min(0).max(200),
  toIndex: z.number().int().min(0).max(200),
});

export const queueUpvoteSchema = commandBaseSchema.extend({
  queueItemId: z.string().min(1).max(80),
});

export const queueSelectSchema = commandBaseSchema.extend({
  queueItemId: z.string().min(1).max(80),
  positionMs: z.number().finite().min(0).max(43200000).optional(),
  autoplay: z.boolean().optional(),
});

export const participantUpdateSchema = z.object({
  name: listenerName.optional(),
  color: listenerColor.optional(),
  avatar: presetAvatar.optional(),
  accountToken,
  source: sourceSchema.optional(),
});

// All 12 themes the client picker offers (THEME_CONFIG in
// src/components/ThemeBackground.jsx). Keep in sync: a theme missing here
// is silently rejected and the room theme "does not work".
export const ROOM_THEMES = [
  'velvet', 'midnight', 'sakura', 'aurora', 'ember', 'sunset',
  'cyber', 'rose', 'forest', 'ocean', 'champagne', 'minimal',
];

export const roomSettingsSchema = commandBaseSchema.extend({
  allowGuestQueue: z.boolean().optional(),
  allowGuestControl: z.boolean().optional(),
  allowSongRequests: z.boolean().optional(),
  autoDj: z.boolean().optional(),
  requireApproval: z.boolean().optional(),
  isPublic: z.boolean().optional(),
  appearance: z.enum(['light', 'dark']).optional(),
  theme: z.enum(ROOM_THEMES).optional(),
});

export const joinRespondSchema = commandBaseSchema.extend({
  requestId: z.string().min(1).max(80),
  approve: z.boolean(),
});
export const joinCancelSchema = z.object({
  roomCode: roomCodeSchema,
  requestId: z.string().min(1).max(80),
});

export const transferHostSchema = commandBaseSchema.extend({
  targetParticipantId: z.string().min(1).max(80),
});

export const kickParticipantSchema = commandBaseSchema.extend({
  targetParticipantId: z.string().min(1).max(80),
  ban: z.boolean().optional().default(true),
});

export const syncPingSchema = z.object({
  clientSentAtMs: z.number().finite().nonnegative(),
  seq: z.number().int().nonnegative().optional(),
});

export const chatSendSchema = z.object({
  text: z.string().trim().max(500).default(''),
  clientMsgId: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/).optional(),
  replyToId: z.string().min(1).max(80).optional(),
  mediaId: z.string().uuid().optional(),
}).refine((value) => value.text.length > 0 || Boolean(value.mediaId), {
  message: 'Enter a message or attach an image or video.',
});

export const reactionSendSchema = z.object({
  emoji: z.enum(['❤️', '🔥', '😮', '👏']),
});

export const voteSkipSchema = z.object({ trackVersion: z.number().int().nonnegative() });

export const transferDjSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('offer'), targetId: z.string().min(1).max(80) }),
  z.object({ action: z.literal('accept'), offerId: z.string().min(1).max(80) }),
  z.object({ action: z.literal('decline'), offerId: z.string().min(1).max(80) }),
  z.object({ action: z.literal('take-back') }),
]);
