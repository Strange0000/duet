import { useCallback, useEffect, useState } from 'react';

export const BT_MIC_RE = /hands-free|ag audio|\bhfp\b|headset|bluetooth|airpods|galaxy buds|freebuds|earbuds|wireless/i;
export const BUILTIN_MIC_RE = /internal|built-in|array|macbook|realtek|laptop|integrated|onboard/i;

export function isBluetoothMicLabel(label = '') {
  return BT_MIC_RE.test(label);
}

export function pickPreferredBuiltInMic(devices = []) {
  const real = devices.filter(d => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
  const nonBt = real.filter(d => !isBluetoothMicLabel(d.label));
  return nonBt.find(d => BUILTIN_MIC_RE.test(d.label)) || nonBt[0] || null;
}

export function formatMicOptionLabel(device, index = 0) {
  const label = device?.label || `Microphone ${index + 1}`;
  if (isBluetoothMicLabel(label)) return `${label} (Bluetooth · may muffle)`;
  if (BUILTIN_MIC_RE.test(label)) return `${label} (Recommended)`;
  return label;
}

export function formatOutputOptionLabel(device, index = 0) {
  const label = device?.label || `Output ${index + 1}`;
  if (isBluetoothMicLabel(label)) return `${label} (Bluetooth)`;
  return label;
}

export function canRouteOutput(webAudioMix = false) {
  if (typeof window === 'undefined') return false;
  return webAudioMix
    ? typeof window.AudioContext?.prototype?.setSinkId === 'function'
    : typeof window.HTMLMediaElement?.prototype?.setSinkId === 'function';
}

export async function applySinkId(target, deviceId = '') {
  if (!target || typeof target.setSinkId !== 'function') return false;
  try {
    await target.setSinkId(deviceId || '');
    return true;
  } catch {
    return false;
  }
}

const prefs = { micId: '', outputId: '' };
const listeners = new Set();

function emitPrefs() {
  const snapshot = { ...prefs };
  listeners.forEach(fn => {
    try { fn(snapshot); } catch { /* Listener errors must not break updates. */ }
  });
}

export function getAudioPrefs() {
  return { ...prefs };
}

export function setPreferredMicId(micId = '') {
  const next = micId || '';
  if (prefs.micId === next) return;
  prefs.micId = next;
  emitPrefs();
}

export function setPreferredOutputId(outputId = '') {
  const next = outputId || '';
  if (prefs.outputId === next) return;
  prefs.outputId = next;
  emitPrefs();
}

export function subscribeAudioPrefs(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useAudioPrefs() {
  const [state, setState] = useState(getAudioPrefs);
  useEffect(() => subscribeAudioPrefs(setState), []);
  return state;
}

export async function enumerateAudioDevices() {
  const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
  if (!media?.enumerateDevices) return { inputs: [], outputs: [] };
  try {
    const list = await media.enumerateDevices();
    const inputs = list.filter(d => d.kind === 'audioinput' && d.deviceId);
    const outputs = list.filter(d => d.kind === 'audiooutput' && d.deviceId && d.deviceId !== 'default');
    return { inputs, outputs };
  } catch {
    return { inputs: [], outputs: [] };
  }
}

export function useAudioDevices(active = true, refreshKey = null) {
  const [devices, setDevices] = useState({ inputs: [], outputs: [] });

  const refresh = useCallback(async () => {
    const next = await enumerateAudioDevices();
    setDevices(next);
    return next;
  }, []);

  useEffect(() => {
    if (!active) return;
    let mounted = true;
    let revision = 0;
    const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
    if (!media?.enumerateDevices) return;

    async function update() {
      const current = ++revision;
      const next = await enumerateAudioDevices();
      if (mounted && current === revision) setDevices(next);
    }

    void update();
    media.addEventListener?.('devicechange', update);
    return () => {
      mounted = false;
      media.removeEventListener?.('devicechange', update);
    };
  }, [active, refreshKey]);

  const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
  const canSetMediaSink = typeof window !== 'undefined' && typeof window.HTMLMediaElement?.prototype?.setSinkId === 'function';
  const canSetCtxSink = typeof window !== 'undefined' && typeof window.AudioContext?.prototype?.setSinkId === 'function';
  const canPickOutput = (canSetMediaSink || canSetCtxSink) && typeof media?.selectAudioOutput === 'function';

  return {
    inputs: devices.inputs,
    outputs: devices.outputs,
    refresh,
    canSetMediaSink,
    canSetCtxSink,
    canPickOutput,
  };
}
