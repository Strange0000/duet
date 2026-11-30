// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import ScheduledParties from '../src/components/ScheduledParties';

it('offers retry when an invite fails and keeps the join action disabled until opening', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const startsAt = new Date(Date.now() + 3600000).toISOString();
  const fetcher = vi.fn().mockResolvedValueOnce({
    ok: false, json: async () => ({ error: 'Scheduled room not found.' }),
  }).mockResolvedValue({
    ok: true, json: async () => ({ party: { title: 'Listening night', startsAt, joinOpen: false } }),
  });
  vi.stubGlobal('fetch', fetcher);
  try {
    await act(async () => root.render(<ScheduledParties roomId="TEST42" />));
    expect(container.querySelector('[role="alert"]').textContent).toContain('Scheduled room not found.');
    const retry = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Try again');
    await act(async () => retry.click());
    expect(container.querySelector('h1').textContent).toBe('Listening night');
    const join = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Join room');
    expect(join.disabled).toBe(true);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
