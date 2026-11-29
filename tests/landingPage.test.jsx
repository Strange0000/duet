// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import LandingPage from '../src/components/LandingPage';

it('uses the bundled artwork when the responsive homepage image fails', () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    act(() => root.render(<LandingPage homeTheme="dark" />));
    const image = container.querySelector('.home-hero-art img');
    expect(image.hasAttribute('srcset')).toBe(true);

    act(() => image.dispatchEvent(new Event('error')));

    expect(image.hasAttribute('srcset')).toBe(false);
    expect(image.getAttribute('src')).toMatch(/^data:image\/jpeg;base64,/);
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
