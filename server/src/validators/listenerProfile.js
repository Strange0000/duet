import { z } from 'zod';

export const listenerColors = ['green', 'gold', 'blue', 'pink', 'purple', 'orange'];
export const listenerColor = z.enum(listenerColors);
// Strip HTML tags, angle brackets, control chars, and Unicode bidi controls
// (U+061C, U+200E, U+200F, U+202A–U+202E, U+2066–U+2069) to prevent spoofing.
const BIDI_AND_CONTROL_RE = /[<>\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
export const stripUnsafeNameChars = (value) => String(value ?? '').replace(/<[^>]*>/g, '').replace(BIDI_AND_CONTROL_RE, '').trim();
export const cleanListenerName = (value) => stripUnsafeNameChars(value).slice(0, 32);
export const listenerName = z.string().max(500).transform(cleanListenerName).pipe(z.string().min(1));
export const cleanRoomName = (value) => stripUnsafeNameChars(value).slice(0, 60);
export const roomNameSchema = z.string().max(500).transform(cleanRoomName).pipe(z.string().min(1));
export const presetAvatar = z.string().regex(/^preset-[1-8]$/).nullable();
