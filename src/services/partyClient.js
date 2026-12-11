import { getDeviceKey } from './historyClient';
import { accountSessionToken } from './accountClient';
import { API_URL } from './apiClient';

export async function requestParties(path = '', { signal, method = 'GET', data } = {}) {
  const key = getDeviceKey('duet_party_device');
  const headers = key ? { Authorization: `Bearer ${key}` } : {};
  if (method === 'POST' && path.endsWith('/remind')) {
    const token = await accountSessionToken();
    if (token) headers['X-Duet-Account'] = token;
  }
  if (data) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${API_URL}/api/parties${path}`, {
    method, signal, headers, body: data ? JSON.stringify(data) : undefined,
  });
  if (response.status === 204) return {};
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

export function partyLocalTime(startsAt, timeZone) {
  const date = new Date(startsAt);
  return date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone }) +
    ' at ' + date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'shortGeneric', timeZone });
}

export async function partyPushSubscription(key) {
  if (!key || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return null;
  if (await Notification.requestPermission() !== 'granted') return null;
  const worker = await navigator.serviceWorker.getRegistration();
  if (!worker?.active) return null;
  const existing = await worker.pushManager.getSubscription();
  if (existing) return existing.toJSON();
  const decoded = atob(key.replace(/-/g, '+').replace(/_/g, '/'));
  const subscription = await worker.pushManager.subscribe({ userVisibleOnly: true,
    applicationServerKey: Uint8Array.from(decoded, (letter) => letter.charCodeAt(0)) });
  return subscription.toJSON();
}
