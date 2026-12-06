import { expect, it, vi } from 'vitest';
import { trackSchema } from '../src/validators/events.js';

it('only accepts JioSaavn IDs on enabled servers and strips media URLs', () => {
  const track = { id: 'saavn-one', title: 'One', artist: 'Test', durationSec: 120, saavnId: 'one', streamUrl: 'https://example.com' };
  try {
    vi.stubEnv('ENABLE_JIOSAAVN', 'false');
    expect(trackSchema.safeParse(track).success).toBe(false);
    vi.stubEnv('ENABLE_JIOSAAVN', 'true');
    expect(trackSchema.parse(track).streamUrl).toBeUndefined();
    expect(trackSchema.safeParse({ ...track, saavnId: '../bad' }).success).toBe(false);
  } finally { vi.unstubAllEnvs(); }
});
