// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import RoomVoice from '../src/components/RoomVoice';

vi.mock('livekit-client', () => ({
  Room: class {
    on() {}
    async connect() {}
    async disconnect() {}
  },
  RoomEvent: {},
}));
vi.mock('../src/components/VoiceAudio', () => ({ default: () => null }));

it('starts with voice off and listens without enabling the mic', async () => {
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
    act(() => root.render(<RoomVoice session={{ roomCode: 'ABC234' }} participants={[]} onDucking={vi.fn()} />));
    expect(container.textContent).toContain('Voice is off');
    expect(fetchToken).not.toHaveBeenCalled();
    await click('Mic');
    expect(container.textContent).toContain('Duet needs your mic so friends can hear you.');
    expect(fetchToken).not.toHaveBeenCalled();
    await click('Listen only');
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(container.textContent).toContain('You are muted');
    await click('Leave Voice');
    expect(container.textContent).toContain('Voice is off');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
});
