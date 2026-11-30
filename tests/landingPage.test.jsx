// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import LandingPage from '../src/components/LandingPage';

it('puts the interactive sync preview on the homepage and lets the listener play and pause both players', () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    act(() => root.render(<LandingPage homeTheme="dark" />));
    const film = container.querySelector('.home-listening-film');
    expect(film.querySelector('video').getAttribute('poster')).toBe('/home/listening-film.jpg');
    expect(film.querySelector('.home-film-title').textContent).toContain('Midnight City');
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
