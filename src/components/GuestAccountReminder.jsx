import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useCommunitySession } from '../services/communityClient';

const storageKey = 'duet_guest_account_reminder';
const delay = 30_000;

export default function GuestAccountReminder() {
  const session = useCommunitySession({ deferGuest: true });
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (session !== null) return;
    try { if (sessionStorage.getItem(storageKey)) return; } catch { /* Private browsing. */ }

    let timer;
    let startedAt;
    let remaining = delay;
    let scrolled = window.scrollY > 0;
    function resume() {
      if (!scrolled || document.hidden || timer !== undefined) return;
      startedAt = Date.now();
      timer = window.setTimeout(() => {
        setVisible(true);
        try { sessionStorage.setItem(storageKey, 'shown'); } catch { /* In-memory state still works. */ }
        cleanup();
      }, remaining);
    }
    function visibilityChanged() {
      if (!document.hidden) return resume();
      if (timer === undefined) return;
      window.clearTimeout(timer);
      timer = undefined;
      remaining = Math.max(0, remaining - (Date.now() - startedAt));
    }
    function onScroll() {
      if (window.scrollY <= 0) return;
      scrolled = true;
      resume();
    }
    function cleanup() {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', visibilityChanged);
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', visibilityChanged);
    resume();
    return cleanup;
  }, [session]);

  if (session !== null || !visible) return null;
  return <aside className="guest-account-reminder" aria-labelledby="guest-invite-title">
    <button type="button" aria-label="Dismiss account reminder" onClick={() => setVisible(false)}><X size={18} /></button>
    <h2 id="guest-invite-title">Make yourself at home.</h2>
    <p>Create a profile to share tracks and follow the people you listen with.</p>
    <div><a href="/sign-up">Sign up</a><a href="/sign-in">Sign in</a></div>
  </aside>;
}
