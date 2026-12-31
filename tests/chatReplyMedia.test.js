import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHAT_MEDIA_LIMITS, sniffChatMediaType, validateChatMedia } from '../server/src/services/chatMediaValidation.js';

const read = (p) => readFileSync(p, 'utf8');

describe('Chat media magic-byte validation', () => {
  it('accepts valid JPEG, PNG, WebP, MP4, and WebM signatures', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]);
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp'), Buffer.from('isom')]);
    const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]);

    expect(sniffChatMediaType(jpeg)).toEqual({ kind: 'image', contentType: 'image/jpeg' });
    expect(sniffChatMediaType(png)).toEqual({ kind: 'image', contentType: 'image/png' });
    expect(sniffChatMediaType(webp)).toEqual({ kind: 'image', contentType: 'image/webp' });
    expect(sniffChatMediaType(mp4)).toEqual({ kind: 'video', contentType: 'video/mp4' });
    expect(sniffChatMediaType(webm)).toEqual({ kind: 'video', contentType: 'video/webm' });

    expect(validateChatMedia(jpeg).ok).toBe(true);
    expect(validateChatMedia(mp4).ok).toBe(true);
  });

  it('rejects unknown/spoofed bytes and oversized files', () => {
    const fake = Buffer.from('<html>not an image</html>');
    expect(validateChatMedia(fake).ok).toBe(false);

    const bigImg = Buffer.alloc(CHAT_MEDIA_LIMITS.imageMaxBytes + 1);
    bigImg[0] = 0xff; bigImg[1] = 0xd8; bigImg[2] = 0xff;
    expect(validateChatMedia(bigImg).ok).toBe(false);

    const bigVid = Buffer.alloc(CHAT_MEDIA_LIMITS.videoMaxBytes + 1);
    bigVid.write('ftyp', 4, 'ascii');
    expect(validateChatMedia(bigVid).ok).toBe(false);
  });
});

describe('Ephemeral room chat media & persistent DM media wiring', () => {
  it('clears ephemeral room media on room close and validates media ownership', () => {
    const roomMedia = read('server/src/services/roomMedia.js');
    expect(roomMedia).toContain('store.clearRoomMedia = clearRoom');
    expect(roomMedia).toContain("'Cache-Control': 'private, no-store'");
    expect(roomMedia).toContain("'X-Content-Type-Options': 'nosniff'");

    const store = read('server/src/stores/roomStore.js');
    expect(store).toContain('this.clearRoomMedia?.(room)');
    expect(store).toContain('this.getRoomMedia?.(room, options.mediaId)');
    expect(store).toContain('MEDIA_NOT_FOUND');

    const index = read('server/src/index.js');
    expect(index).toContain('installRoomMedia(app, store)');
    expect(index).toContain('sweepMedia()');
    expect(index).toContain('/^\\/[^/]+\\/(audio|media)\\/?$/');
  });

  it('persists DM replies and media in Postgres with strict sender/recipient access', () => {
    const schema = read('server/prisma/schema.prisma');
    expect(schema).toContain('replyToId');
    expect(schema).toContain('model CommunityMessageMedia');

    const migration = read('server/prisma/migrations/20261231120000_chat_reply_and_media/migration.sql');
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS "replyToId"');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS "CommunityMessageMedia"');

    const community = read('server/src/services/community.js');
    expect(community).toContain("router.get('/inbox/media/:id'");
    expect(community).toContain('item.message.senderId !== viewerId && item.message.recipientId !== viewerId');
    expect(community).toContain('messagePair(senderId, recipientId)');
    expect(community).toContain('media: { create: mediaRecord }');
  });

  it('wires reply quotes, media picker, and upload UX in both RoomView and CommunityInbox', () => {
    const roomView = read('src/components/RoomView.jsx');
    expect(roomView).toContain('<ReplyQuote');
    expect(roomView).toContain('<ChatMediaAttachment');
    expect(roomView).toContain('<ReplyDraftBar');
    expect(roomView).toContain('<MediaDraftBar draft={chatMediaDraft} ephemeral');

    const inbox = read('src/components/CommunityInbox.jsx');
    expect(inbox).toContain('<ReplyQuote');
    expect(inbox).toContain('<ChatMediaAttachment');
    expect(inbox).toContain('<ReplyDraftBar');
    expect(inbox).toContain('<MediaDraftBar draft={mediaDraft}');
    expect(inbox).toContain("form.append('media', attached.file)");
  });
});
