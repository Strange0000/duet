// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SleepTimer from '../src/components/SleepTimer';

let container;
let root;

beforeEach(() => {
  vi.useFakeTimers();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

function click(label) {
  const button = Array.from(container.querySelectorAll('button')).find((node) =>
    (node.getAttribute('aria-label') || node.textContent.trim()) === label);
  expect(button).toBeTruthy();
  act(() => button.click());
}

it('opens from the moon button and shows and cancels the selected countdown', () => {
  function Timer() {
    const [timer, setTimer] = useState(null);
    return <SleepTimer timer={timer} onChange={(option) => {
      setTimer(option ? { option, deadline: Date.now() + option * 60000 } : null);
    }} />;
  }
  act(() => root.render(<Timer />));
  const dialog = container.querySelector('dialog');
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => {
    dialog.open = false;
    dialog.dispatchEvent(new Event('close'));
  };
  click('Sleep Timer');
  expect(dialog.open).toBe(true);
  expect(dialog.querySelector('h2').textContent.trim()).toBe('Sleep timer');
  click('Close');
  expect(dialog.open).toBe(false);
  click('Sleep Timer');
  click('15 min');
  click('Sleep Timer');
  expect(dialog.textContent).toContain('Stops in 15 min');
  act(() => vi.advanceTimersByTime(60000));
  expect(container.textContent).toContain('Stops in 14 min');
  click('Off');
  expect(container.textContent).not.toContain('Stops in');
});
