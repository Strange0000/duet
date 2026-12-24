import { describe, expect, test } from 'vitest';
import { clampWindowToMonitors, decidePipAction, isDuplicateNotification } from './desktop.js';

const primary = { x: 0, y: 0, width: 1920, height: 1040 };
const left = { x: -1920, y: 0, width: 1920, height: 1040 };
const right = { x: 1920, y: -200, width: 2560, height: 1400 };

describe('clampWindowToMonitors (M18)', () => {
  test('keeps a window on a left second monitor (negative coords)', () => {
    expect(clampWindowToMonitors(
      { x: -1500, y: 100, width: 1200, height: 800 }, [primary, left],
    )).toEqual({ x: -1500, y: 100, width: 1200, height: 800 });
  });

  test('keeps a window on a right second monitor beyond primary width', () => {
    expect(clampWindowToMonitors(
      { x: 3000, y: 0, width: 1200, height: 800 }, [primary, right],
    )).toEqual({ x: 3000, y: 0, width: 1200, height: 800 });
  });

  test('clamps a partly off-screen window into its own monitor', () => {
    const r = clampWindowToMonitors(
      { x: -400, y: 900, width: 1200, height: 800 }, [primary, left],
    );
    // Mostly on primary; pulled fully inside primary's work area.
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y + r.height).toBeLessThanOrEqual(primary.height);
  });

  test('monitor unplugged: lands on the nearest remaining display', () => {
    const r = clampWindowToMonitors(
      { x: 5000, y: 100, width: 1200, height: 800 }, [primary],
    );
    expect(r.x + r.width).toBeLessThanOrEqual(primary.width);
    expect(r.x).toBeGreaterThanOrEqual(0);
  });

  test('oversized window shrinks to the work area', () => {
    const r = clampWindowToMonitors(
      { x: 0, y: 0, width: 4000, height: 3000 }, [primary],
    );
    expect(r).toEqual({ x: 0, y: 0, width: 1920, height: 1040 });
  });

  test('no monitors or no saved state returns null', () => {
    expect(clampWindowToMonitors({ x: 0, y: 0, width: 800, height: 600 }, [])).toBeNull();
    expect(clampWindowToMonitors(null, [primary])).toBeNull();
  });
});

describe('decidePipAction (M12/M13)', () => {
  const base = {
    mainAway: true, hasTrack: true, suppressed: false,
    shown: false, pipExists: true, pipVisible: null,
  };
  test('shows when main is away (minimized or tray) with a track, even paused', () => {
    expect(decidePipAction(base)).toBe('show');
  });
  test('hides when the room ends / track goes away', () => {
    expect(decidePipAction({ ...base, hasTrack: false, shown: true })).toBe('hide');
  });
  test('hides when the main window returns', () => {
    expect(decidePipAction({ ...base, mainAway: false, shown: true })).toBe('hide');
  });
  test('user hid it manually: suppress instead of re-showing', () => {
    expect(decidePipAction({ ...base, shown: true, pipVisible: false })).toBe('suppress');
    expect(decidePipAction({ ...base, suppressed: true })).toBe('none');
  });
  test('destroyed PiP is recreated', () => {
    expect(decidePipAction({ ...base, pipExists: false })).toBe('recreate');
  });
  test('steady state does nothing', () => {
    expect(decidePipAction({ ...base, shown: true, pipVisible: true })).toBe('none');
    expect(decidePipAction({ ...base, mainAway: false })).toBe('none');
  });
});

describe('isDuplicateNotification (M15)', () => {
  test('identical toast inside the window is a duplicate, later is not', () => {
    expect(isDuplicateNotification('chat|a|hi', 1000)).toBe(false);
    expect(isDuplicateNotification('chat|a|hi', 2000)).toBe(true);
    expect(isDuplicateNotification('chat|a|different', 2000)).toBe(false);
    expect(isDuplicateNotification('chat|a|hi', 7000)).toBe(false);
  });
});
