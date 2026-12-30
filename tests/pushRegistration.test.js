import { describe, expect, it, vi } from 'vitest';
import { createPushRegistration } from '../src/services/pushRegistration';
import { buildNotificationPayload, notificationId } from '../src/services/androidNotifications';

const allOn = { chat: true, join: true, karaoke: true, messages: true, social: true, events: true };

function setup({ android = true, nativeToken = 'fid-device-1', ok = true } = {}) {
  const fetchImpl = vi.fn(async () => ({ ok }));
  const syncPrefs = vi.fn();
  const registration = createPushRegistration({
    android,
    fetchImpl,
    apiUrl: 'https://api.example.test',
    readToken: () => nativeToken,
    syncPrefs,
  });
  return { fetchImpl, syncPrefs, registration };
}

describe('push registration (Android FCM)', () => {
  it('registers the native FID with the backend when signed in, once', async () => {
    const { fetchImpl, syncPrefs, registration } = setup();
    expect(await registration.update('access-1', 'user-1')).toBe(true);
    expect(await registration.update('access-1', 'user-1')).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.example.test/api/push/register');
    expect(options.method).toBe('POST');
    expect(options.headers.Authorization).toBe('Bearer access-1');
    expect(JSON.parse(options.body)).toEqual({ token: 'fid-device-1', platform: 'android' });
    expect(syncPrefs).toHaveBeenCalled();
  });

  it('guests never register and see no error', async () => {
    const { fetchImpl, registration } = setup();
    expect(await registration.update(null, null)).toBe(false);
    expect(await registration.handleNativeToken('fid-device-1')).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('web/desktop never registers', async () => {
    const { fetchImpl, registration } = setup({ android: false });
    expect(await registration.update('access-1', 'user-1')).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('no native token yet (google-services.json missing) sends nothing', async () => {
    const { fetchImpl, registration } = setup({ nativeToken: '' });
    expect(await registration.update('access-1', 'user-1')).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    // Once Firebase is configured, the native event registers it.
    expect(await registration.handleNativeToken('fid-late-1')).toBe(true);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).token).toBe('fid-late-1');
  });

  it('token refresh re-registers; sign-out unregisters', async () => {
    const { fetchImpl, registration } = setup();
    await registration.update('access-1', 'user-1');
    await registration.handleNativeToken('fid-device-2');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body).token).toBe('fid-device-2');
    await registration.update(null, null);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl.mock.calls[2][1].method).toBe('DELETE');
    expect(JSON.parse(fetchImpl.mock.calls[2][1].body).token).toBe('fid-device-2');
  });

  it('failed registration retries instead of deduping forever', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true });
    const registration = createPushRegistration({
      android: true, fetchImpl, apiUrl: 'https://api.example.test',
      readToken: () => 'fid-device-1', syncPrefs: vi.fn(),
    });
    expect(await registration.update('access-1', 'user-1')).toBe(false);
    expect(await registration.retry()).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('account switch re-registers the same device to the new account', async () => {
    const { fetchImpl, registration } = setup();
    await registration.update('access-1', 'user-1');
    await registration.update('access-2', 'user-2');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1][1].headers.Authorization).toBe('Bearer access-2');
  });
});

describe('FCM / in-app notification dedupe keys', () => {
  it('room invite id matches the server notificationKey hash', () => {
    const payload = buildNotificationPayload('event', {
      entryId: 'invite-MQ2Y4Q-sana', title: 'Sana invited you to a room',
      route: '/room/MQ2Y4Q',
    }, allOn);
    expect(payload.id).toBe(notificationId('event:invite-MQ2Y4Q-sana'));
  });

  it('dm and social ids match server keys', () => {
    expect(buildNotificationPayload('message', { handle: 'sana', messageId: 'd1' }, allOn).id)
      .toBe(notificationId('dm:sana:d1'));
    expect(buildNotificationPayload('follow', { handle: 'sana', entryId: 'follow-sana' }, allOn).id)
      .toBe(notificationId('social:follow-sana'));
    expect(buildNotificationPayload('join', { requestId: 'r1', roomCode: 'MQ2Y4Q' }, allOn).id)
      .toBe(notificationId('join:r1'));
  });
});
