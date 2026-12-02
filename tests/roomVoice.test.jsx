// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import RoomVoice from '../src/components/RoomVoice';

const microphone = vi.hoisted(() => vi.fn());
vi.mock('livekit-client', () => ({
  Room: class {
    localParticipant = { setMicrophoneEnabled: microphone };
    on() {}
    async connect() {}
    async disconnect() {}
  },
  RoomEvent: {},
}));
vi.mock('../src/components/VoiceAudio', () => ({ default: () => null }));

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
    await click('Unmute mic');
    expect(microphone).toHaveBeenLastCalledWith(true);
    await click('Mute mic');
    expect(microphone).toHaveBeenLastCalledWith(false);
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
