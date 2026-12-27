// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import LandingPage from '../src/components/LandingPage';
import { LANDING_THEME_KEY } from '../src/utils/appearance';

it('keeps the create-room action on its own page and disables it while waiting', () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const calls = [];
  const render = (roomLoading) => act(() => root.render(
    <LandingPage page="create" roomLoading={roomLoading} onCreateRoom={(source) => calls.push(source)} />,
  ));
  try {
    render(false);
    const buttons = [...container.querySelectorAll('.home-create-room')];
    expect(buttons).toHaveLength(1);
    act(() => buttons.forEach((button) => button.click()));
    expect(calls).toEqual(['youtube']);

    render(true);
    for (const button of buttons) {
      expect(button.disabled).toBe(true);
      expect(button.getAttribute('aria-busy')).toBe('true');
      expect(button.textContent).toContain('Creating your room');
      act(() => button.click());
    }
    expect(calls).toHaveLength(1);
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it('uses the lobby to navigate to each studio tool', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    act(() => root.render(<LandingPage page="studio" />));
    const rail = container.querySelector('.studio-app-rail');
    expect([...rail.querySelectorAll('nav a')].map((link) => link.getAttribute('href'))).toEqual([
      '/studio', '/studio/create', '/studio/join', '/live', '/scheduled', '/tracks', '/community', '/friends', '/messages', '/history', '/recap', '/settings',
    ]);
    const bell = container.querySelector('.studio-app-toolbar button[aria-label="Notifications"]');
    const search = container.querySelector('.studio-app-toolbar button[aria-label="Search"]');
    expect(search).toBeNull();
    expect(rail.querySelector('a[href="/profile"]')).toBeTruthy();
    act(() => bell.click());
    expect(bell.getAttribute('aria-expanded')).toBe('true');
    act(() => container.querySelector('[aria-label="Close notifications"]').click());
    expect(bell.getAttribute('aria-expanded')).toBe('false');
    const profile = container.querySelector('button[aria-label="Your profile"]');
    expect(profile.getAttribute('aria-expanded')).toBe('false');
    act(() => profile.click());
    expect(profile.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('.studio-profile-popover:not([hidden]) a[href="/profile"]')).not.toBeNull();
    expect(container.querySelector('.studio-lobby-welcome .home-join')).not.toBeNull();
    expect(container.querySelector('.studio-lobby-welcome a[href="/studio/create"]')).not.toBeNull();
    expect(container.querySelector('#live-rooms, #home-room-tracks')).toBeNull();
    expect(container.textContent).not.toMatch(/Sync demo|How it works/i);
  } finally {
    act(() => root.unmount());
  }
});

it('keeps studio destinations accessible when the desktop sidebar collapses', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  localStorage.removeItem('duet_studio_sidebar');
  try {
    act(() => root.render(<LandingPage page="studio" />));
    const rail = container.querySelector('.studio-app-rail');
    const shell = container.querySelector('.studio-application');
    const hover = type => act(() => rail.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true }), { pointerType: 'mouse' })));
    expect(shell.dataset.sidebarOpen).toBe('false');
    hover('pointerover');
    expect(shell.dataset.sidebarOpen).toBe('true');
    hover('pointerout');
    expect(shell.dataset.sidebarOpen).toBe('false');
    expect(rail.hidden).toBe(false);
    expect(rail.querySelector('a[href="/studio/create"]')).toBeTruthy();
  } finally {
    act(() => root.unmount());
    localStorage.removeItem('duet_studio_sidebar');
  }
});

it('saves a listener’s lobby backdrop and Glass mode independently of light and dark mode', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    act(() => root.render(<LandingPage page="studio" />));
    const studio = container.querySelector('.studio-application');
    const picker = container.querySelector('button[aria-label="Lobby theme: Studio"]');
    expect(studio.dataset.backdrop).toBe('studio');
    expect(studio.dataset.glass).toBe('on');
    expect(localStorage.getItem('duet_room_glass')).toBeNull();
    act(() => picker.click());
    const option = [...container.querySelectorAll('.backdrop-option')].find((button) => button.textContent === 'Deep Ocean');
    act(() => option.click());
    expect(studio.dataset.backdrop).toBe('ocean');
    expect(localStorage.getItem('duet_lobby_backdrop')).toBe('ocean');
    act(() => picker.click());
    const slider = container.querySelector('.backdrop-glass-slider input[type="range"]');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, '0');
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(studio.dataset.glass).toBe('off');
    expect(localStorage.getItem('duet_room_glass')).toBe('off');
    expect(localStorage.getItem('duet_glass_intensity')).toBe('0');
  } finally {
    act(() => root.unmount());
    localStorage.removeItem('duet_lobby_backdrop');
    localStorage.removeItem('duet_room_glass');
    localStorage.removeItem('duet_glass_intensity');
  }
});

it('opens the charcoal studio by default and persists the shared light appearance', () => {
  localStorage.removeItem(LANDING_THEME_KEY);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    act(() => root.render(<LandingPage />));
    const home = container.querySelector('.duet-home');
    const toggle = container.querySelector('.home-theme-toggle');
    expect(home.dataset.theme).toBe('dark');
    expect(home.dataset.glass).toBe('on');
    expect(toggle.getAttribute('aria-label')).toBe('Switch to light mode');
    expect(container.querySelector('a[href="/sign-in"]')).not.toBeNull();
    expect(container.querySelector('a[href="/sign-up"]')).not.toBeNull();
    expect(container.querySelector('a[href="#playground"]')).toBeNull();
    expect(container.querySelector('#playground')).toBeNull();
    expect(container.textContent).not.toContain('Try the sync');
    const actions = [...home.querySelectorAll('.pair-actions a')];
    expect(actions.map(link => link.getAttribute('href'))).toEqual(['/studio/create', '/studio/join']);
    const scenes = home.querySelector('.scene-track');
    act(() => scenes.querySelector('[aria-label="Previous scene"]').click());
    expect(scenes.textContent).toContain('After hours');
    act(() => scenes.querySelector('[aria-label="Next scene"]').click());
    expect(scenes.textContent).toContain('On the sofa');
    const pause = home.querySelector('[aria-label="Pause animation"]');
    act(() => pause.click());
    expect(home.dataset.motionPaused).toBe('true');
    expect(pause.getAttribute('aria-label')).toBe('Resume animation');
    act(() => pause.click());
    expect(home.dataset.motionPaused).toBe('false');
    const featureImages = [...container.querySelectorAll('#room-features article img')];
    expect(featureImages).toHaveLength(7);
    expect(container.querySelector('a[href="/community"]')).toBeNull();
    const targets = [...container.querySelectorAll('.home-nav a[href^="#"]')].map((link) => container.querySelector(link.hash));
    expect(targets.map((node) => node.id)).toEqual(['features', 'room-features', 'faq']);
    expect(targets.slice(1).every((node, index) => targets[index].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(new Set(featureImages.map((img) => img.getAttribute('src'))).size).toBe(featureImages.length);
    expect(featureImages.every((img) => img.getAttribute('loading') === 'lazy')).toBe(true);
    expect(container.querySelector('#live-rooms')).toBeNull();
    expect(container.querySelector('a[href="/tracks"]')).toBeNull();

    act(() => toggle.click());
    expect(home.dataset.theme).toBe('light');
    expect(localStorage.getItem(LANDING_THEME_KEY)).toBe('light');
    expect(toggle.getAttribute('aria-label')).toBe('Switch to dark mode');

    act(() => toggle.click());
    expect(home.dataset.theme).toBe('dark');
    expect(localStorage.getItem(LANDING_THEME_KEY)).toBe('dark');
  } finally {
    act(() => root.unmount());
    container.remove();
    localStorage.removeItem(LANDING_THEME_KEY);
  }
});

it('removes Community links and the lobby feed when the site switch is off', async () => {
  const { FeatureProvider } = await import('../src/services/features');
  const { vi } = await import('vitest');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let switches = { community: false };
  vi.stubGlobal('fetch', vi.fn(async url => new Response(JSON.stringify(
    String(url).endsWith('/api/features') ? { features: switches } : { posts: [], rooms: [], parties: [] },
  ))));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<FeatureProvider><LandingPage page="studio" /></FeatureProvider>));
    expect(container.textContent).not.toContain('From the community');
    expect(container.querySelector('a[href="/community"]')).toBeNull();
    for (const href of ['/messages', '/friends', '/notifications', '/profile']) {
      expect(container.querySelector('a[href="' + href + '"]')).not.toBeNull();
    }
    expect(container.querySelector('[aria-label="Search"]')).toBeNull();
    switches = { community: true, friends: false, messages: false, live: false, history: false, recap: false, tracks: false };
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(container.querySelector('a[href="/community"]')).not.toBeNull();
    for (const href of ['/friends', '/messages', '/live', '/history', '/recap', '/tracks']) {
      expect(container.querySelector('a[href="' + href + '"]')).toBeNull();
    }
    expect(container.querySelector('a[href="/studio/create"]')).not.toBeNull();
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
