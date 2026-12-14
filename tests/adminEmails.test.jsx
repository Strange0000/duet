// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import AdminPage from '../src/components/AdminPage.jsx';

vi.mock('../src/services/communityClient', () => ({ useCommunitySession: () => ({ access_token: 'fixture' }) }));

it.each(['Owner', 'Admin'])('shows safe email previews and respects %s controls', async role => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let enabled = true;
  const fetcher = vi.fn(async (url, options) => {
    if (options.method === 'PUT') enabled = JSON.parse(options.body).enabled;
    return { ok: true, json: async () => ({
      role, enabled, pages: ['emails'], metrics: { Provider: 'Gmail' }, previews: ['Open', 'Approval'],
    }) };
  });
  vi.stubGlobal('fetch', fetcher);
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => root.render(<AdminPage path="/admin/emails" />));
    expect(container.textContent).toContain('Gmail');
    expect(container.querySelectorAll('iframe[sandbox][inert]')).toHaveLength(2);
    const pause = [...container.querySelectorAll('button')].find(button => button.textContent === 'Pause delivery');
    if (role === 'Owner') {
      await act(async () => pause.click());
      expect(fetcher.mock.calls[1][0]).toMatch(/features\/offlineEmails$/);
      expect(container.textContent).toContain('Resume delivery');
    } else expect(pause).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
