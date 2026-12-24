import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { coverArt } from '../utils/coverArt';

const TRACK_DURATION_MS = 8000;

const PARTICLES = Array.from({ length: 24 }, (_, i) => ({
  x: ((i * 37) % 100) / 100,
  y: ((i * 53 + 17) % 100) / 100,
  r: 1 + (i % 3) * 0.9,
  speed: 0.008 + (i % 5) * 0.004,
  phase: i * 1.17,
  tone: i % 2 === 0 ? 'host' : 'guest',
}));

export default function ListeningFilmMotion({ tracks = [] }) {
  const figureRef = useRef(null);
  const canvasRef = useRef(null);
  const artCacheRef = useRef(new Map());
  const pointerRef = useRef({ x: 0, y: 0, tx: 0, ty: 0 });
  const manualPlayRef = useRef(null);
  const elapsedRef = useRef(0);

  const [shot, setShot] = useState(0);
  const [moving, setMoving] = useState(true);
  const [progress, setProgress] = useState(0);

  const activeTrack = tracks[shot % Math.max(1, tracks.length)] || { title: 'Midnight City', artist: 'M83' };

  useEffect(() => {
    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let nearby = !window.IntersectionObserver;

    const syncMoving = () => {
      const shouldRun = nearby && !document.hidden && (manualPlayRef.current ?? !preference?.matches);
      setMoving(shouldRun);
    };

    const observer = window.IntersectionObserver && figureRef.current
      ? new IntersectionObserver(([entry]) => {
          nearby = entry.isIntersecting;
          syncMoving();
        }, { rootMargin: '120px 0px' })
      : null;

    if (observer && figureRef.current) observer.observe(figureRef.current);

    const onPrefChange = () => {
      manualPlayRef.current = null;
      syncMoving();
    };

    syncMoving();
    document.addEventListener('visibilitychange', syncMoving);
    preference?.addEventListener?.('change', onPrefChange);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', syncMoving);
      preference?.removeEventListener?.('change', onPrefChange);
    };
  }, []);

  // Preload track cover artwork for the spinning vinyl label
  useEffect(() => {
    if (typeof Image === 'undefined') return;
    tracks.forEach((t, idx) => {
      if (!t?.coverImage || artCacheRef.current.has(idx)) return;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = coverArt(t.coverImage, 480);
      artCacheRef.current.set(idx, img);
    });
  }, [tracks]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext?.('2d');
    if (!ctx) return;

    let raf = 0;
    let last = performance.now();
    let lastUi = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { w: rect.width || 600, h: rect.height || 360 };
    };

    let size = resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { size = resize(); }) : null;
    ro?.observe(canvas);

    const drawWave = (w, h, cy, t, amp, freq, phase, colorA, colorB, width, glow) => {
      ctx.save();
      ctx.beginPath();
      const steps = 72;
      for (let i = 0; i <= steps; i += 1) {
        const u = i / steps;
        const x = u * w;
        const envelope = Math.sin(u * Math.PI);
        const y = cy
          + Math.sin(u * Math.PI * freq + t * 2.1 + phase) * amp * envelope
          + Math.sin(u * Math.PI * (freq * 1.9) - t * 1.3 + phase * 0.7) * (amp * 0.34) * envelope;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      const grad = ctx.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, 'transparent');
      grad.addColorStop(0.2, colorA);
      grad.addColorStop(0.5, '#ffffff');
      grad.addColorStop(0.8, colorB);
      grad.addColorStop(1, 'transparent');
      ctx.strokeStyle = grad;
      ctx.lineWidth = width;
      ctx.shadowColor = glow;
      ctx.shadowBlur = 14;
      ctx.stroke();
      ctx.restore();
    };

    const drawFrame = (now) => {
      const dt = Math.min(80, Math.max(0, now - last));
      last = now;
      if (moving) elapsedRef.current += dt;

      const t = elapsedRef.current / 1000;
      const p = pointerRef.current;
      p.x += (p.tx - p.x) * 0.08;
      p.y += (p.ty - p.y) * 0.08;

      const { w, h } = size;
      const cx = w * 0.5 + p.x * 10;
      const cy = h * 0.52 + Math.sin(t * 1.15) * 3.5 + p.y * 7;
      const discR = Math.min(w, h) * 0.31;

      ctx.clearRect(0, 0, w, h);

      // 1. Subtle ambient stardust bokeh drifting upward
      for (const pt of PARTICLES) {
        const px = ((pt.x * w + Math.sin(t * 0.45 + pt.phase) * 16 + p.x * (pt.r * 5)) + w) % w;
        const py = ((pt.y - t * pt.speed) % 1 + 1) % 1 * h;
        const alpha = 0.22 + 0.28 * Math.sin(t * 1.6 + pt.phase);
        ctx.fillStyle = pt.tone === 'host'
          ? `rgba(221, 192, 255, ${alpha.toFixed(3)})`
          : `rgba(249, 168, 212, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, pt.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Dual-phase synced harmonic wave ribbons (Host lilac + Guest rose)
      const beatPulse = 0.8 + 0.28 * Math.pow(Math.sin(t * 2.4) * 0.5 + 0.5, 2);
      drawWave(w, h, cy, t, 22 * beatPulse, 4.2, 0, 'rgba(192, 132, 252, 0.85)', 'rgba(216, 180, 254, 0.72)', 2.2, 'rgba(192, 132, 252, 0.65)');
      drawWave(w, h, cy, t, 18 * beatPulse, 4.2, 0.42, 'rgba(244, 114, 182, 0.78)', 'rgba(249, 168, 212, 0.8)', 1.8, 'rgba(244, 114, 182, 0.6)');

      // 3. Expanding concentric acoustic beat rings
      for (let i = 0; i < 3; i += 1) {
        const ringPhase = (t * 0.42 + i / 3) % 1;
        const rr = discR * (0.98 + ringPhase * 0.92);
        const alpha = (1 - ringPhase) * 0.36;
        ctx.beginPath();
        ctx.arc(cx, cy, rr, 0, Math.PI * 2);
        ctx.strokeStyle = i % 2 === 0
          ? `rgba(216, 180, 254, ${alpha.toFixed(3)})`
          : `rgba(249, 168, 212, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }

      // 4. Orbital sync ring with Host & Guest glowing listener orbs
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.18);
      const orbitRx = discR * 1.46;
      const orbitRy = discR * 0.56;
      ctx.beginPath();
      ctx.ellipse(0, 0, orbitRx, orbitRy, 0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(245, 224, 255, 0.24)';
      ctx.lineWidth = 1.1;
      ctx.stroke();

      const hostAngle = t * 0.72;
      const guestAngle = hostAngle + Math.PI;
      const orbs = [
        { a: hostAngle, color: '#e9d5ff', glow: '#a855f7' },
        { a: guestAngle, color: '#fce7f3', glow: '#ec4899' },
      ];
      for (const orb of orbs) {
        const ox = Math.cos(orb.a) * orbitRx;
        const oy = Math.sin(orb.a) * orbitRy;
        const halo = ctx.createRadialGradient(ox, oy, 1, ox, oy, 18);
        halo.addColorStop(0, orb.color);
        halo.addColorStop(0.35, orb.glow);
        halo.addColorStop(1, 'transparent');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(ox, oy, 18, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(ox, oy, 3.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 5. Vinyl disc drop shadow & atmospheric back glow
      const glow = ctx.createRadialGradient(cx, cy, discR * 0.55, cx, cy, discR * 1.5);
      glow.addColorStop(0, 'rgba(192, 132, 252, 0.32)');
      glow.addColorStop(0.55, 'rgba(244, 114, 182, 0.14)');
      glow.addColorStop(1, 'transparent');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, discR * 1.5, 0, Math.PI * 2);
      ctx.fill();

      // 6. Rotating obsidian vinyl record with anisotropic sheen & grooves
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(t * 0.65);

      const discGrad = ctx.createRadialGradient(0, 0, discR * 0.32, 0, 0, discR);
      discGrad.addColorStop(0, '#2a1d39');
      discGrad.addColorStop(0.45, '#120b1b');
      discGrad.addColorStop(0.85, '#0b0712');
      discGrad.addColorStop(1, '#261a36');
      ctx.beginPath();
      ctx.arc(0, 0, discR, 0, Math.PI * 2);
      ctx.fillStyle = discGrad;
      ctx.fill();

      // Concentric micro-grooves
      for (let r = discR * 0.43; r < discR * 0.96; r += 3.8) {
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.055)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }

      // Twin sweeping anisotropic specular light wedges
      for (const ang of [-0.55, Math.PI - 0.55]) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, discR * 0.98, ang - 0.34, ang + 0.34);
        ctx.closePath();
        const sheen = ctx.createRadialGradient(0, 0, discR * 0.38, 0, 0, discR * 0.98);
        sheen.addColorStop(0, 'rgba(255, 255, 255, 0)');
        sheen.addColorStop(0.48, 'rgba(233, 213, 255, 0.16)');
        sheen.addColorStop(0.8, 'rgba(249, 168, 212, 0.08)');
        sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = sheen;
        ctx.fill();
      }

      // Outer brushed rim highlight
      ctx.beginPath();
      ctx.arc(0, 0, discR, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(243, 222, 255, 0.34)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Spinning album art center label
      const labelR = discR * 0.39;
      const trackIdx = tracks.length ? Math.floor(elapsedRef.current / TRACK_DURATION_MS) % tracks.length : 0;
      const img = artCacheRef.current.get(trackIdx);
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, labelR, 0, Math.PI * 2);
      ctx.clip();
      if (img?.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, -labelR, -labelR, labelR * 2, labelR * 2);
      } else {
        const fallback = ctx.createLinearGradient(-labelR, -labelR, labelR, labelR);
        fallback.addColorStop(0, '#c084fc');
        fallback.addColorStop(1, '#f472b6');
        ctx.fillStyle = fallback;
        ctx.fillRect(-labelR, -labelR, labelR * 2, labelR * 2);
      }
      ctx.restore();

      // Center label ring & brushed spindle hole
      ctx.beginPath();
      ctx.arc(0, 0, labelR, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(4, discR * 0.055), 0, Math.PI * 2);
      ctx.fillStyle = '#0d0815';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.restore();

      if (moving && tracks.length && now - lastUi > 120) {
        lastUi = now;
        const idx = Math.floor(elapsedRef.current / TRACK_DURATION_MS) % tracks.length;
        setShot(prev => (prev === idx ? prev : idx));
        setProgress(((elapsedRef.current % TRACK_DURATION_MS) / TRACK_DURATION_MS) * 100);
      }

      if (moving) raf = window.requestAnimationFrame(drawFrame);
    };

    drawFrame(last);
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [moving, tracks]);

  const selectTrack = (index) => {
    setShot(index);
    elapsedRef.current = index * TRACK_DURATION_MS;
    setProgress(0);
  };

  return (
    <figure
      ref={figureRef}
      className="home-listening-film home-motion-stage"
      onPointerMove={(e) => {
        if (e.pointerType === 'touch') return;
        const r = e.currentTarget.getBoundingClientRect();
        if (!r.width || !r.height) return;
        pointerRef.current.tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
        pointerRef.current.ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
      }}
      onPointerLeave={() => {
        pointerRef.current.tx = 0;
        pointerRef.current.ty = 0;
      }}
    >
      <img
        className="home-motion-bg"
        src="/home/motion-backdrop.webp"
        alt=""
        aria-hidden="true"
        loading="lazy"
        width="1280"
        height="720"
      />
      <canvas
        ref={canvasRef}
        className="home-motion-canvas"
        aria-label={`Animated vinyl sync visualizer showing ${activeTrack.title} by ${activeTrack.artist}`}
      />
      <span className="home-film-title">
        <span>{activeTrack.title}</span><small>{activeTrack.artist}</small>
      </span>
      <span className="home-film-sync" data-moving={moving} aria-hidden="true">
        <i /> Synced · 0 ms
      </span>
      {tracks.length > 1 && (
        <div className="home-film-dots" role="tablist" aria-label="Preview track">
          {tracks.map((t, i) => (
            <button
              key={t.id || t.title}
              type="button"
              role="tab"
              aria-selected={i === shot}
              aria-label={`Show ${t.title} by ${t.artist}`}
              className="home-film-dot"
              onClick={() => selectTrack(i)}
            >
              {i === shot && <span style={{ transform: `scaleX(${Math.max(0.08, progress / 100).toFixed(3)})` }} />}
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="home-film-toggle"
        aria-label={moving ? 'Pause hero film' : 'Play hero film'}
        onClick={() => {
          manualPlayRef.current = !moving;
          setMoving(!moving);
        }}
      >
        {moving ? <Pause size={16} /> : <Play size={16} />}
      </button>
    </figure>
  );
}
