import React, { useEffect, useRef, useState } from 'react';
import { splashManImage, splashWomanImage } from '../assets-splash-pair.js';
import { effectiveReduceMotion, loadAccessibilityPrefs } from '../services/accessibility.js';
import './AndroidSplash.css';

// Android launch splash (design v5, approved 2026-12-30): the matching
// man/woman pair slides in from the bottom corners facing each other,
// the real app-icon fader bars drift slowly up/down in the centre, then
// "Duet / Music hits different together." and a clean fade into the
// real first screen underneath. Silent, ~2.8s, tap to skip. Rendered
// only inside the Android app (gated in App.jsx); the website and the
// Windows build never load this chunk. Reduced-motion users (system or
// Settings -> Accessibility) get a short static hold instead.
export const SPLASH_MS = 2800;
export const SPLASH_REDUCED_MS = 900;
const FADE_MS = 380;

export default function AndroidSplash({ onDone }) {
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(false);
  const reduced = effectiveReduceMotion(loadAccessibilityPrefs());

  useEffect(() => {
    const total = reduced ? SPLASH_REDUCED_MS : SPLASH_MS;
    const fadeAt = setTimeout(() => setLeaving(true), Math.max(0, total - FADE_MS));
    const doneAt = setTimeout(() => {
      if (!doneRef.current) { doneRef.current = true; onDone?.(); }
    }, total);
    return () => { clearTimeout(fadeAt); clearTimeout(doneAt); };
  }, [onDone, reduced]);

  const skip = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    setLeaving(true);
    setTimeout(() => onDone?.(), 160);
  };

  return (
    <div
      className={`duet-android-splash${leaving ? ' is-leaving' : ''}${reduced ? ' is-reduced' : ''}`}
      role="presentation"
      aria-hidden="true"
      data-testid="android-splash"
      onClick={skip}
    >
      <img className="duet-splash-man" src={splashManImage} alt="" draggable="false" />
      <img className="duet-splash-woman" src={splashWomanImage} alt="" draggable="false" />
      <div className="duet-splash-centre">
        <div className="duet-splash-icon" aria-hidden="true">
          <span className="duet-splash-fader"><i /></span>
          <span className="duet-splash-fader"><i /></span>
          <span className="duet-splash-fader"><i /></span>
        </div>
        <div className="duet-splash-wordmark">Duet</div>
        <div className="duet-splash-tagline">
          <span>Music</span> <span>hits</span> <span>different</span>{' '}
          <span className="duet-splash-together">together.</span>
        </div>
      </div>
    </div>
  );
}
