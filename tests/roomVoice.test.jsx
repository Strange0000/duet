// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import RoomVoice from '../src/components/RoomVoice';

const microphone = vi.hoisted(() => vi.fn());
const output = vi.hoisted(() => vi.fn());
vi.mock('livekit-client', () => ({
  Room: class {
    constructor(options) { this.options = options; }
    switchActiveDevice = output;
    async startAudio() {}
    localParticipant = { async setMicrophoneEnabled(...args) { await microphone(...args); this.isMicrophoneEnabled = args[0]; } };
    on() {}
    async connect() {}
    async disconnect() {}
  },
  RoomEvent: {},
}));
vi.mock('../src/components/VoiceAudio', () => ({ default: ({ boosted }) => <span data-boosted={boosted} /> }));

it('joins voice muted on entry and publishes only after unmute', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  const root = createRoot(container);
  const fetchToken = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal('fetch', fetchToken);
  const click = async (label) => {
    const button = Array.from(container.querySelectorAll('button')).find((node) =>
      (node.getAttribute('aria-label') || node.textContent.trim()) === label);
    expect(button).toBeTruthy();
    await act(async () => button.click());
  };
  try {
    act(() => root.render(<RoomVoice session={{ roomCode: 'ABC234', sessionToken: 'session' }} participants={[]} onDucking={vi.fn()} />));
    const popup = container.querySelector('.room-voice-popover');
    expect(popup.hidden).toBe(true);
    expect(fetchToken).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(microphone).not.toHaveBeenCalled();
    await click('Mic');
    expect(popup.hidden).toBe(false);
    expect(popup.textContent).toContain('audio controls');
    await click('Unmute mic');
    expect(microphone).toHaveBeenLastCalledWith(true, expect.objectContaining({ autoGainControl: false, echoCancellation: true }), expect.objectContaining({ dtx: false, red: true }));
    await click('Mute mic');
    expect(microphone).toHaveBeenLastCalledWith(false, undefined, undefined);
    expect(container.textContent).toContain('You are muted');
    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(popup.hidden).toBe(true);
    await click('Mic');
    expect(popup.textContent).toContain('You are muted');
    await click('Leave Voice');
    expect(container.textContent).toContain('Voice is off');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
});

it('changes the voice speaker independently of mic publishing and keeps the last route on failure', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  const root = createRoot(container);
  const devices = [
    { kind: 'audiooutput', deviceId: 'phone', label: 'Built-in Speaker' },
    { kind: 'audiooutput', deviceId: 'headset', label: 'Headphones' },
    { kind: 'audiooutput', deviceId: 'receiver', label: 'Earpiece' },
  ];
  vi.stubGlobal('AudioContext', class { setSinkId() {} });
  vi.stubGlobal('navigator', { mediaDevices: { enumerateDevices: async () => devices } });
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({}) }));
  microphone.mockClear();
  output.mockResolvedValue(true);
  try {
    await act(async () => {
      root.render(<RoomVoice session={{ roomCode: 'ABC234', sessionToken: 'session' }} participants={[]} onDucking={vi.fn()} />);
    });
    await act(async () => { await vi.dynamicImportSettled(); });
    await act(async () => container.querySelector('[aria-label="Mic"]').click());
    const [speaker, boost] = container.querySelectorAll('[role="switch"]');
    await act(async () => speaker.click());
    expect(output).toHaveBeenLastCalledWith('audiooutput', 'phone');
    expect(speaker.getAttribute('aria-checked')).toBe('true');
    output.mockRejectedValueOnce(new Error());
    await act(async () => speaker.click());
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    expect(speaker.getAttribute('aria-checked')).toBe('true');
    await act(async () => speaker.click());
    expect(output).toHaveBeenLastCalledWith('audiooutput', 'receiver');
    const select = container.querySelector('select');
    select.value = 'headset';
    await act(async () => select.dispatchEvent(new Event('change', { bubbles: true })));
    await act(async () => speaker.click());
    await act(async () => speaker.click());
    expect(output).toHaveBeenLastCalledWith('audiooutput', 'headset');
    expect(speaker.getAttribute('aria-checked')).toBe('false');
    await act(async () => boost.click());
    expect(container.querySelector('[data-boosted="true"]')).toBeTruthy();
    await act(async () => boost.click());
    expect(container.querySelector('[data-boosted="false"]')).toBeTruthy();
    expect(microphone).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
});
