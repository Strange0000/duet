import { useEffect, useRef } from 'react';
import { markScreen } from './startup';

export function useScreenReady(name, identity, ready) {
  const last = useRef(null);
  useEffect(() => {
    if (!name) { last.current = null; return; }
    if (last.current?.identity === identity && last.current.name === name) return;
    last.current = { name, identity, sent: false };
    markScreen(name + '-mounted');
  }, [name, identity]);
  useEffect(() => {
    if (!ready || !name || last.current.sent) return;
    last.current.sent = true;
    markScreen(name + '-committed');
    if (name !== 'home') window.dispatchEvent(new Event('duet:rows'));
  }, [name, identity, ready]);
}
