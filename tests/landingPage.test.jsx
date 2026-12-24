// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import LandingPage from '../src/components/LandingPage';
import { LANDING_THEME_KEY } from '../src/utils/appearance';

it('puts the interactive sync preview on its own page and lets the listener play and pause both players', () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    act(() => root.render(<LandingPage page="sync" />));
    const film = container.querySelector('.home-listening-film');
    expect(film.querySelector('canvas.home-motion-canvas')).not.toBeNull();
    expect(film.querySelector('img.home-motion-bg').getAttribute('src')).toBe('/home/motion-backdrop.webp');
    expect(film.querySelector('.home-film-title').textContent).toContain('Midnight City');
    const tabs = film.querySelectorAll('.home-film-dot');
    for (const [idx, title] of [[1, 'Instant Crush'], [2, 'Resonance'], [0, 'Midnight City']]) {
      act(() => { tabs[idx].click(); });
      expect(film.querySelectorAll('.home-film-title')).toHaveLength(1);
      expect(film.querySelector('.home-film-title').textContent).toContain(title);
    }
    const preview = container.querySelector('#playground');
    expect(preview.querySelector('[aria-label="Host scrubber"]')).not.toBeNull();
    const toggle = preview.querySelector('[aria-label="Play both players"]');

    act(() => toggle.click());
    expect(toggle.getAttribute('aria-label')).toBe('Pause both players');

    act(() => toggle.click());
    expect(toggle.getAttribute('aria-label')).toBe('Play both players');
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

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
      '/studio', '/studio/create', '/studio/join', '/live', '/scheduled', '/tracks', '/community', '/friends', '/messages', '/history', '/recap', '/profile', '/settings',
    ]);
    const bell = container.querySelector('.studio-app-toolbar button[aria-label="Notifications"]');
    const search = container.querySelector('.studio-app-toolbar button[aria-label="Search"]');
    expect(search.parentElement.nextElementSibling.contains(bell)).toBe(true);
    act(() => search.click());
    expect(container.querySelector('input[aria-label="Find people or posts"]').placeholder).toContain('@username');
    act(() => container.querySelector('[aria-label="Close search"]').click());
    expect(search.getAttribute('aria-expanded')).toBe('false');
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
    const toggle = container.querySelector('.studio-app-menu');
    const brand = container.querySelector('.studio-app-brand');
    expect(rail.hidden).toBe(false);
    expect(brand.textContent).toBe('Duet');
    expect(brand.nextElementSibling).toBe(toggle);
    act(() => toggle.click());
    expect(rail.hidden).toBe(false);
    expect(toggle.getAttribute('aria-label')).toBe('Expand sidebar');
    expect(rail.querySelector('a[aria-label="Create a room"]').getAttribute('href')).toBe('/studio/create');
    expect(localStorage.getItem('duet_studio_sidebar')).toBe('hidden');
    expect(brand.textContent).toBe('');
    expect(brand.querySelector('img')).toBeTruthy();
    act(() => toggle.click());
    expect(rail.hidden).toBe(false);
    expect(brand.textContent).toBe('Duet');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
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
    expect(container.querySelector('a[href="#playground"]')).not.toBeNull();
    expect(container.querySelector('#playground')).not.toBeNull();
    const featureImages = [...container.querySelectorAll('#room-features article img')];
    expect(featureImages).toHaveLength(7);
    expect(container.querySelector('a[href="/community"]')).toBeNull();
    const targets = [...container.querySelectorAll('.home-nav a')].map((link) => container.querySelector(link.hash));
    expect(targets.map((node) => node.id)).toEqual(['playground', 'features', 'room-features', 'faq']);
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
    expect(container.querySelector('[aria-label="Search"]')).not.toBeNull();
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
