import { z } from 'zod';

export const listenerColors = ['green', 'gold', 'blue', 'pink', 'purple', 'orange'];
export const listenerColor = z.enum(listenerColors);
export const cleanListenerName = (value) => value.replace(/<[^>]*>/g, '').replace(/[<>\p{Cc}]/gu, '').trim().slice(0, 32);
export const listenerName = z.string().max(500).transform(cleanListenerName).pipe(z.string().min(1));
