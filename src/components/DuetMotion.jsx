import React, { useEffect, useRef, useState } from 'react';

const MARQUEE_ITEMS = [
  'Synchronized playback',
  'Live Top Charts',
  'Shared live queue',
  'Synced lyrics',
  'Voice rooms',
  'YouTube & Spotify',
  'Scheduled listening parties',
  'Monthly listening recap',
  'Private messages',
  '12 Glass Themes',
];

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!media) return;
    const onChange = (event) => setReduced(event.matches);
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
  }, []);
  return reduced;
}

export function ScrollProgressBar() {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let frame = 0;
    function update() {
      frame = 0;
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      setProgress(Math.min(1, Math.max(0, window.scrollY / max)));
    }
    function schedule() {
      if (!frame) frame = window.requestAnimationFrame(update);
    }
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, []);

  return (
    <span
      className="duet-scroll-progress"
      aria-hidden="true"
      style={{ transform: `scaleX(${progress})` }}
    />
  );
}

/**
 * Flowing Iridescent Silk Audio Ribbons (replaces concentric circle rows).
 * Renders delicate multi-layered harmonic silk waves gliding silently at 60fps.
 */
export function VinylSyncCanvas({ paused = false }) {
  const canvasRef = useRef(null);
  const elapsed = useRef(0);
  const reduced = usePrefersReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext?.('2d');
    if (!ctx) return;

    let raf = 0;
    let width = 0;
    let height = 0;
    let lastFrame = null;
    let visible = true;

    const ribbons = [
      { y: 0.42, amp: 46, freq: 1.8, speed: 0.38, width: 2.1, alpha: 0.38, c1: '216, 180, 254', c2: '249, 168, 212' },
      { y: 0.50, amp: 60, freq: 1.35, speed: -0.28, width: 1.7, alpha: 0.30, c1: '196, 132, 252', c2: '165, 180, 252' },
      { y: 0.58, amp: 38, freq: 2.25, speed: 0.44, width: 1.35, alpha: 0.24, c1: '244, 114, 182', c2: '224, 195, 252' },
      { y: 0.46, amp: 28, freq: 2.9, speed: -0.52, width: 1.0, alpha: 0.18, c1: '255, 244, 255', c2: '216, 180, 254' },
      { y: 0.54, amp: 74, freq: 1.05, speed: 0.22, width: 0.9, alpha: 0.16, c1: '167, 139, 250', c2: '249, 168, 212' },
    ];

    function resize() {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function render(now) {
      if (visible && !paused && !reduced && lastFrame !== null) elapsed.current += Math.min(64, now - lastFrame);
      lastFrame = now;
      const t = elapsed.current * 0.001;
      ctx.clearRect(0, 0, width, height);

      for (const r of ribbons) {
        const baseY = height * r.y;
        const grad = ctx.createLinearGradient(0, baseY - r.amp, width, baseY + r.amp);
        grad.addColorStop(0, `rgba(${r.c1}, 0)`);
        grad.addColorStop(0.28, `rgba(${r.c1}, ${r.alpha})`);
        grad.addColorStop(0.55, `rgba(${r.c2}, ${r.alpha * 1.15})`);
        grad.addColorStop(0.82, `rgba(${r.c1}, ${r.alpha * 0.7})`);
        grad.addColorStop(1, `rgba(${r.c2}, 0)`);

        ctx.beginPath();
        const step = Math.max(4, Math.floor(width / 160));
        for (let x = 0; x <= width + step; x += step) {
          const u = x / width;
          const env = Math.sin(u * Math.PI);
          const y =
            baseY +
            Math.sin(u * Math.PI * 2 * r.freq + t * r.speed) * r.amp * env +
            Math.cos(u * Math.PI * 3.1 - t * r.speed * 0.65) * (r.amp * 0.34) * env;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = grad;
        ctx.lineWidth = r.width;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      if (visible && !paused && !reduced) raf = window.requestAnimationFrame(render);
    }

    resize();
    render(performance.now());
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      resize();
      if (!visible || paused || reduced) render(performance.now());
    }) : null;
    ro?.observe(canvas);

    // Stop painting when the hero leaves the viewport. Resume at the same phase.
    const observer = !paused && !reduced && typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([entry]) => {
          if (visible === entry.isIntersecting) return;
          visible = entry.isIntersecting;
          window.cancelAnimationFrame(raf);
          lastFrame = null;
          if (visible) raf = window.requestAnimationFrame(render);
        })
      : null;
    observer?.observe(canvas);

    return () => {
      observer?.disconnect();
      window.cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [paused, reduced]);

  return <canvas ref={canvasRef} className="duet-hero-canvas" aria-hidden="true" />;
}

/**
 * Dual-channel stereo oscilloscope drawn cleanly at native DPR.
 * Host (lavender) and Guest (warm rose) waves lock into exact phase when playing.
 */
export function SyncScopeCanvas({ playing = false }) {
  const canvasRef = useRef(null);
  const reduced = usePrefersReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext?.('2d');
    if (!ctx) return;

    let raf = 0;
    let width = 0;
    let height = 0;
    let phase = 0;
    let last = performance.now();

    function resize() {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function drawWave(color, yOffset, amp, freq, shift, lineWidth) {
      ctx.beginPath();
      for (let x = 0; x <= width; x += 2) {
        const u = x / width;
        const env = Math.sin(u * Math.PI);
        const harm =
          Math.sin(u * Math.PI * freq - shift) * 0.72 +
          Math.sin(u * Math.PI * (freq * 2.15) - shift * 1.4) * 0.28;
        const y = height * 0.5 + yOffset + harm * amp * env;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    function render(now) {
      const dt = Math.min(0.05, (now - last) * 0.001);
      last = now;
      if (playing && !reduced) phase += dt * 3.4;

      ctx.clearRect(0, 0, width, height);

      ctx.strokeStyle = 'rgba(230, 199, 234, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height * 0.5);
      ctx.lineTo(width, height * 0.5);
      ctx.stroke();

      const ticks = 12;
      for (let i = 1; i < ticks; i += 1) {
        const tx = (width / ticks) * i;
        ctx.beginPath();
        ctx.moveTo(tx, height * 0.5 - 3);
        ctx.lineTo(tx, height * 0.5 + 3);
        ctx.stroke();
      }

      const amp = playing ? height * 0.34 : height * 0.1;
      drawWave('rgba(244, 152, 198, 0.85)', playing ? 0 : 1.5, amp * 0.94, 6, phase, 2.0);
      drawWave('rgba(235, 208, 245, 0.98)', playing ? 0 : -1.5, amp, 6, phase, 2.3);

      const dotX = width * 0.5;
      const dotY = height * 0.5 + (playing ? Math.sin(Math.PI * 3 - phase) * amp * 0.72 : 0);
      ctx.beginPath();
      ctx.arc(dotX, dotY, playing ? 3.8 : 2.8, 0, Math.PI * 2);
      ctx.fillStyle = playing ? '#86efac' : 'rgba(235, 208, 245, 0.75)';
      ctx.fill();

      if (playing && !reduced) raf = window.requestAnimationFrame(render);
    }

    resize();
    render(performance.now());
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      resize();
      if (!playing || reduced) render(performance.now());
    }) : null;
    ro?.observe(canvas);

    return () => {
      window.cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [playing, reduced]);

  return (
    <div className="duet-sync-bridge" data-playing={playing} aria-hidden="true">
      <div className="duet-scope-frame">
        <canvas ref={canvasRef} className="duet-scope-canvas" />
      </div>
      <div className="duet-scope-meta">
        <span className="duet-sync-badge">
          <i />
          {playing ? 'Phase locked · 0 ms drift' : 'Standby · press play to sync'}
        </span>
        <span className="duet-scope-legend">
          <b className="dot-host" /> Host
          <b className="dot-guest" /> Guest
        </span>
      </div>
    </div>
  );
}

export function FeatureMarquee() {
  return (
    <div className="duet-marquee" aria-label="Duet features">
      <div className="duet-marquee-track">
        {[0, 1].map((dup) => (
          <ul key={dup} aria-hidden={dup === 1}>
            {MARQUEE_ITEMS.map((item) => (
              <li key={item}>
                <span className="duet-marquee-sep" aria-hidden="true">/</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        ))}
      </div>
    </div>
  );
}

export function AuthVinylArc() {
  return (
    <div className="duet-auth-arc" aria-hidden="true">
      <svg viewBox="0 0 240 240" fill="none">
        {[46, 66, 86, 106].map((r, i) => (
          <circle
            key={r}
            cx="120"
            cy="120"
            r={r}
            stroke="currentColor"
            strokeOpacity={0.14 + i * 0.06}
            strokeWidth={i === 3 ? 1.5 : 1}
            strokeDasharray={i === 2 ? '36 16' : undefined}
          />
        ))}
        <circle cx="120" cy="120" r="6" fill="currentColor" fillOpacity="0.9" />
      </svg>
    </div>
  );
}

export function LandingOpenIntro() {
  const reduced = usePrefersReducedMotion();
  const [phase, setPhase] = useState(() => {
    if (typeof window === 'undefined') return 'done';
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 'done';
    try {
      if (window.sessionStorage.getItem('duet-open-intro-seen') === '1') return 'done';
    } catch { /* ignore storage errors */ }
    return 'playing';
  });

  useEffect(() => {
    if (reduced && phase !== 'done') {
      setPhase('done');
      return;
    }
    if (phase === 'done') return;

    try { window.sessionStorage.setItem('duet-open-intro-seen', '1'); } catch { /* ignore */ }
    const exitTimer = window.setTimeout(() => setPhase('leaving'), 1550);
    const doneTimer = window.setTimeout(() => setPhase('done'), 2100);
    const onKey = (event) => {
      if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') setPhase('leaving');
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
      window.removeEventListener('keydown', onKey);
    };
  }, [phase, reduced]);

  if (phase === 'done') return null;

  return (
    <div
      className="duet-open-intro"
      data-phase={phase}
      aria-hidden="true"
      onClick={() => setPhase('leaving')}
    >
      <img
        className="duet-open-intro-art"
        src="/home/duet-hero-motion.jpg"
        alt=""
        decoding="async"
      />
      <div className="duet-open-intro-vignette" />
      <div className="duet-open-intro-ring duet-open-intro-ring-a" />
      <div className="duet-open-intro-ring duet-open-intro-ring-b" />
      <div className="duet-open-intro-copy">
        <span className="duet-open-intro-mark">Duet</span>
        <span className="duet-open-intro-line">One song. Same second.</span>
        <span className="duet-open-intro-bar"><i /></span>
      </div>
    </div>
  );
}

export const HeroWaveform = () => null;
export const AmbientOrbs = () => null;
export const SyncSignalBridge = SyncScopeCanvas;
export const AuthEqualizer = AuthVinylArc;
