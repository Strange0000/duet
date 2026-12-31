// Batch D (1.0.28) client side: D3 idempotency keys, D4 timeout, D6 paging.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MUTATION_TIMEOUT_MS, READ_TIMEOUT_MS } from '../src/services/edgeCases.js';
import { clearIntentKey, intentKey, newIdempotencyKey } from '../src/services/idempotency.js';

const read = (p) => readFileSync(p, 'utf8');

describe('batch D version', () => {
  it('ships at least 1.0.30 / 429', () => {
    const gradle = read('android/app/build.gradle');
    expect(gradle).toMatch(/appVersionName = '1\.0\.(3[0-9]|[4-9][0-9])'/);
    expect(Number(gradle.match(/appVersionCode = (\d+)/)[1])).toBeGreaterThanOrEqual(429);
  });
});

describe('D4 mutation timeout outlasts a cold start', () => {
  it('mutation timeout exceeds the 30-60s Render cold start', () => {
    expect(MUTATION_TIMEOUT_MS).toBeGreaterThanOrEqual(65000);
    expect(READ_TIMEOUT_MS).toBeGreaterThan(25000);
    expect(read('src/services/edgeCases.js')).toContain('will not send twice');
  });
});

describe('D3 intent idempotency keys', () => {
  it('reuses the key for the same draft, replaces it when the draft changes', () => {
    const ref = { current: null };
    const first = intentKey(ref, 'hello');
    expect(intentKey(ref, 'hello')).toBe(first); // retry after timeout
    const changed = intentKey(ref, 'hello!');
    expect(changed).not.toBe(first);
    clearIntentKey(ref);
    expect(intentKey(ref, 'hello!')).not.toBe(changed); // next send is a new intent
    expect(newIdempotencyKey()).toMatch(/^[A-Za-z0-9_-]{8,80}$/);
  });

  it('send sites carry the key end to end', () => {
    expect(read('src/components/CommunityInbox.jsx')).toContain('clientKey: intentKey(sendKey');
    expect(read('src/components/CommunityPage.jsx')).toContain('clientKey: intentKey(commentKey');
    expect(read('src/components/CommunityPage.jsx')).toContain('clientKey: intentKey(postKey');
    expect(read('src/components/SavedPlaylists.jsx')).toContain('clientKey: intentKey(saveKey');
    expect(read('src/components/RoomView.jsx')).toContain('clientMsgId: intentKey(chatKey');
    expect(read('src/services/communityClient.js')).toContain("headers['Idempotency-Key'] = clientKey");
    expect(read('src/services/accountClient.js')).toContain("headers['Idempotency-Key'] = clientKey");
  });
});

describe('D6 history client paging', () => {
  it('requests a capped page and keeps the sessions-array contract', () => {
    const client = read('src/services/historyClient.js');
    expect(client).toContain('requestHistoryPage');
    expect(client).toContain('/api/history?offset=${offset}&limit=${limit}');
    expect(client).toContain('hasMore');
  });
});
