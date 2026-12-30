import { describe, expect, it } from 'vitest';
import { ROOM_THEMES, roomSettingsSchema } from '../src/validators/events.js';

// The client picker (THEME_CONFIG in src/components/ThemeBackground.jsx)
// offers these 12 themes. Every one must pass the room:settings validator,
// otherwise tapping it silently does nothing ("theme not work").
const PICKER_THEMES = [
  'velvet', 'midnight', 'sakura', 'aurora', 'ember', 'sunset',
  'cyber', 'rose', 'forest', 'ocean', 'champagne', 'minimal',
];

describe('room theme validator', () => {
  it('accepts every theme the picker offers', () => {
    expect(ROOM_THEMES).toEqual(PICKER_THEMES);
    for (const theme of PICKER_THEMES) {
      const result = roomSettingsSchema.safeParse({ theme });
      expect(result.success, `theme ${theme} should be accepted`).toBe(true);
    }
  });

  it('still rejects unknown themes', () => {
    expect(roomSettingsSchema.safeParse({ theme: 'neon-tokyo' }).success).toBe(false);
    expect(roomSettingsSchema.safeParse({ theme: '' }).success).toBe(false);
  });
});
