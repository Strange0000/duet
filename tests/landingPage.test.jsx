// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import LandingPage from '../src/components/LandingPage';

it('renders two decks and lets the listener pause and resume the hero loop', () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    act(() => root.render(<LandingPage homeTheme="dark" />));
    const hero = container.querySelector('.home-hero-art');
    const toggle = hero.querySelector('button');
    expect(hero.querySelectorAll('.home-vinyl-record')).toHaveLength(2);
    expect(hero.dataset.paused).toBe('false');

    act(() => toggle.click());
    expect(hero.dataset.paused).toBe('true');
    expect(toggle.textContent.trim()).toBe('Play animation');

    act(() => toggle.click());
    expect(hero.dataset.paused).toBe('false');
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it('uses the same create-room action in both places and disables it while waiting', () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const calls = [];
  const render = (roomLoading) => act(() => root.render(
    <LandingPage homeTheme="light" roomLoading={roomLoading} onCreateRoom={(source) => calls.push(source)} />,
  ));
  try {
    render(false);
    const buttons = [...container.querySelectorAll('.home-create-room')];
    expect(buttons).toHaveLength(2);
    act(() => buttons.forEach((button) => button.click()));
    expect(calls).toEqual(['youtube', 'youtube']);

    render(true);
    for (const button of buttons) {
      expect(button.disabled).toBe(true);
      expect(button.getAttribute('aria-busy')).toBe('true');
      expect(button.textContent).toContain('Creating your room');
      act(() => button.click());
    }
    expect(calls).toHaveLength(2);
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
