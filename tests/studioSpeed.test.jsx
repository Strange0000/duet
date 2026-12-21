// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useStudioNavigation } from '../src/services/studioNavigation';
import { CommunityScope } from '../src/services/communityScope';
import { useCommunityData } from '../src/services/communityClient';

let node, root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  node = document.createElement('div');
  document.body.append(node);
  root = createRoot(node);
});
afterEach(() => {
  act(() => root.unmount());
  node.remove();
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

it('renders the last conversation before revalidation without crossing accounts or threads', async () => {
  function Preview({ token, path }) {
    const { data, error } = useCommunityData(path, token);
    return <div>{data?.title || error || 'Waiting'}</div>;
  }
  const first = { session: { access_token: 'one' }, cache: new Map() };
  const second = { session: { access_token: 'two' }, cache: new Map() };
  const render = (scope, path) => act(async () => root.render(<CommunityScope.Provider value={scope}>
    <Preview key={path} path={path} token={scope.session.access_token} />
  </CommunityScope.Provider>));
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ title: 'Alice' }))
    .mockImplementation(() => new Promise(() => {}));
  vi.stubGlobal('fetch', fetcher);
  await render(first, '/inbox/alice');
  expect(node.textContent).toBe('Alice');
  await render(first, '/inbox/bob');
  expect(node.textContent).toBe('Waiting');
  await render(first, '/inbox/alice');
  expect(node.textContent).toBe('Alice');
  expect(fetcher).toHaveBeenCalledTimes(3);
  await render(second, '/inbox/alice');
  expect(node.textContent).toBe('Waiting');
});

it('opens messages without reloading Studio and leaves modified links and invites alone', async () => {
  function Shell() {
    useStudioNavigation(true);
    return <div className="studio-application">
      <a href="/messages?to=listener">Open</a>
      <a href="/room/ABCDEF">Invite</a>
      <p>{location.pathname + location.search}</p>
    </div>;
  }
  history.replaceState(null, '', '/community');
  await act(async () => root.render(<Shell />));
  const [link, invite] = node.querySelectorAll('a');
  const click = (el, opts = {}) => {
    const e = new MouseEvent('click', { bubbles: true, cancelable: true, ...opts });
    let intercepted;
    window.addEventListener('click', ev => {
      intercepted = ev.defaultPrevented;
      ev.preventDefault();
    }, { once: true });
    act(() => el.dispatchEvent(e));
    return intercepted;
  };
  expect(click(invite)).toBe(false);
  expect(click(link, { ctrlKey: true })).toBe(false);
  expect(click(link)).toBe(true);
  expect(node.querySelector('p').textContent).toBe('/messages?to=listener');
  history.replaceState(null, '', '/community');
  act(() => window.dispatchEvent(new PopStateEvent('popstate')));
  expect(node.querySelector('p').textContent).toBe('/community');
});
