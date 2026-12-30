// Pre-merge quick wins shared by web + desktop: keyboard shortcuts,
// offline banner, and recent/trending search chips on the Add page.
// Everything works by clicking existing controls (aria-labels), so room
// logic stays in RoomView and this module never duplicates playback state.

const SHORTCUTS = [
  { key: ' ', labels: ['Pause', 'Play', 'Pause song', 'Play song'], hint: 'Play / pause (Space)' },
  { key: 'n', labels: ['Next', 'Next song'], hint: 'Next song (N)' },
  { key: 'p', labels: ['Previous', 'Previous song'], hint: 'Previous song (P)' },
  { key: 'm', labels: ['Mute song', 'Unmute song'], hint: 'Mute / unmute (M)' },
  {
    key: 'k',
    labels: ['Close Karaoke mode', 'Minimize karaoke', 'Sing along in Karaoke mode', 'Open full-screen Karaoke mode'],
    hint: 'Karaoke (K)',
  },
];

const SONG_SEARCH_LABELS = [
  'Search songs or paste a YouTube link',
  'Search JioSaavn',
  'Search Audius',
];
const songSearchSelector = SONG_SEARCH_LABELS
  .map((label) => `.duet-room input[aria-label="${label}"]`).join(', ');

function debounce(fn, ms) {
  let timer = null;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(fn, ms);
  };
}

function isVisible(el) {
  return Boolean(el && el.getClientRects().length);
}

// KaraokeStage sets data-karaoke on <html> and renders .karaoke-stage; it
// owns Space/M/etc. itself, so quickWins must not double-fire shortcuts.
function karaokeOpen() {
  return document.documentElement.hasAttribute('data-karaoke')
    || isVisible(document.querySelector('.karaoke-stage'));
}

// Any open modal/dialog or settings overlay owns the keyboard; shortcuts
// (except Escape, which we never intercept) must not act behind it.
function modalOpen() {
  return [...document.querySelectorAll(
    '[role="dialog"], dialog[open], .room-settings, .stage-audio-backdrop, .room-voice-popover:not([hidden])',
  )].some(isVisible);
}

function isTyping(target) {
  return Boolean(target?.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]'));
}

function clickByLabel(labels) {
  for (const label of labels) {
    const button = document.querySelector(`button[aria-label="${label}"]:not([disabled])`);
    if (button) { button.click(); return true; }
  }
  return false;
}

function focusAddSearch() {
  const findInput = () => document.querySelector(songSearchSelector);
  const existing = findInput();
  if (existing) { existing.focus(); existing.select?.(); return true; }
  // Open the Add tab first, then focus once React renders the input.
  const addTab = [...document.querySelectorAll('.room-desktop-tabs button, .room-mobile-nav button, button')]
    .find((button) => button.textContent.trim().startsWith('Add') && button.closest('.duet-room'));
  if (!addTab) return false;
  addTab.click();
  let tries = 0;
  const timer = setInterval(() => {
    const input = findInput();
    if (input || ++tries > 20) {
      clearInterval(timer);
      input?.focus();
    }
  }, 50);
  return true;
}

function installShortcuts() {
  document.addEventListener('keydown', (event) => {
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Escape') return; // dialogs/karaoke handle Escape themselves
    if (karaokeOpen() || modalOpen()) return;
    if (isTyping(event.target)) return;
    if (!document.querySelector('.duet-room')) return; // room only
    const key = event.key === ' ' ? ' ' : event.key.toLowerCase();
    if (key === '/') {
      if (focusAddSearch()) event.preventDefault();
      return;
    }
    const shortcut = SHORTCUTS.find((item) => item.key === key);
    if (!shortcut) return;
    // Space on a focused button already activates it; don't double-toggle.
    if (key === ' ' && event.target?.closest?.('button, a, [role="button"]')) return;
    if (clickByLabel(shortcut.labels)) event.preventDefault();
  });

  // Shortcut hints in tooltips.
  const applyHints = () => {
    for (const { labels, hint } of SHORTCUTS) {
      for (const label of labels) {
        document.querySelectorAll(`button[aria-label="${label}"]`).forEach((button) => {
          if (!button.title) button.title = hint;
        });
      }
    }
  };
  applyHints();
  new MutationObserver(debounce(applyHints, 150)).observe(document.body, { childList: true, subtree: true });
}

function installOfflineBanner() {
  let banner = null;
  const show = () => {
    if (banner) return;
    banner = document.createElement('div');
    banner.className = 'duet-offline-banner';
    banner.setAttribute('role', 'status');
    banner.textContent = "You're offline — reconnecting…";
    document.body.appendChild(banner);
  };
  const hide = () => { banner?.remove(); banner = null; };
  window.addEventListener('offline', show);
  window.addEventListener('online', hide);
  if (!navigator.onLine) show();
}

const RECENT_KEY = 'duet-recent-searches';
const TRENDING_KEY = 'duet-trending-chips';

function readList(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
  } catch { return []; }
}

function rememberSearch(query) {
  const clean = query.trim();
  if (clean.length < 3 || /^https?:\/\//i.test(clean)) return;
  const next = [clean, ...readList(RECENT_KEY).filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, 8);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* storage full */ }
}

function trendingChips() {
  const cached = readList(TRENDING_KEY);
  if (cached.length) return cached;
  // Reuse the landing trending cache when it exists.
  try {
    const raw = JSON.parse(sessionStorage.getItem('duet_live_trending_free_v5_global') || 'null');
    const titles = (raw?.items || []).map((item) => item.title).filter(Boolean).slice(0, 6);
    if (titles.length) {
      localStorage.setItem(TRENDING_KEY, JSON.stringify(titles));
      return titles;
    }
  } catch { /* no trending cache yet */ }
  return [];
}

function setInputValue(input, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
}

function installSearchChips() {
  const scan = () => {
    // Only the room song-search input (exact aria-labels, scoped to
    // .duet-room) — never "Search friends", "Search settings", etc.
    document.querySelectorAll(songSearchSelector).forEach(attachChips);
  };
  const attachChips = (input) => {
    if (input.dataset.duetChips) return;
    // Android room: RoomView renders its own recent searches/songs
    // (and records searches itself). Injecting chips here too showed
    // recents twice, so quickWins stays out of the Android room.
    if (input.closest('.duet-android-room')) return;
    input.dataset.duetChips = '1';
    let saveTimer = null;

    const box = document.createElement('div');
    box.className = 'duet-search-chips';
    input.closest('.relative')?.after(box);

    const render = () => {
      const recent = readList(RECENT_KEY);
      const trending = trendingChips().filter((title) => !recent.includes(title));
      box.innerHTML = '';
      box.hidden = Boolean(input.value.trim()) || (!recent.length && !trending.length);
      const group = (label, items) => {
        if (!items.length) return;
        const heading = document.createElement('span');
        heading.className = 'duet-search-chips-label';
        heading.textContent = label;
        box.appendChild(heading);
        items.forEach((item) => {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'duet-search-chip';
          chip.textContent = item;
          chip.addEventListener('click', () => { setInputValue(input, item); rememberSearch(item); render(); });
          box.appendChild(chip);
        });
      };
      group('Recent', recent);
      group('Trending', trending);
    };

    input.addEventListener('input', () => {
      render();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => rememberSearch(input.value), 1400);
    });
    input.addEventListener('focus', render);
    render();
  };
  scan();
  new MutationObserver(debounce(scan, 150)).observe(document.body, { childList: true, subtree: true });
}

export function initQuickWins() {
  if (typeof document === 'undefined' || window.__duetQuickWins) return;
  window.__duetQuickWins = true;
  const start = () => { installShortcuts(); installOfflineBanner(); installSearchChips(); };
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
}
