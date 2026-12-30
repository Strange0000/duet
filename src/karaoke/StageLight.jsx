import React, {useEffect, useState} from 'react';

// Only sample the thumbnail once per song. Never read an embedded player.
export function StageLight({art, position, title, playing = false, micEnergy = 0}) {
  const [palette, setPalette] = useState(null);
  const [anim, setAnim] = useState({ turn: 0, pulse: 0, shift: 0 });

  useEffect(() => {
    setPalette(null);
    if (!art || !/^https?:|^\//.test(art)) return;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 6;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0, 6, 6);
        const data = ctx.getImageData(0, 0, 6, 6).data;
        const hues = [];
        for (let i = 0; i < data.length; i += 4) {
          const [r, g, b] = data.slice(i, i + 3);
          const max = Math.max(r, g, b), diff = max - Math.min(r, g, b);
          if (diff < 25) continue;
          const h = max === r ? (g - b) / diff : max === g ? 2 + (b - r) / diff : 4 + (r - g) / diff;
          hues.push(Math.round(h * 60 + 360) % 360);
        }
        if (hues.length) {
          const a = hues[0];
          const b = hues.find(h => Math.abs(h - a) > 55 && Math.abs(h - a) < 305);
          setPalette([a, b ?? (a + 75) % 360]);
        }
      } catch { /* Cross-origin artwork uses the song palette. */ }
    };
    image.src = art;
    return () => { image.onload = null; };
  }, [art]);

  useEffect(() => {
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced || (!playing && micEnergy <= 0.02)) {
      setAnim({ turn: ((Math.floor(position / 120) % 240) / 240) * 360, pulse: 0, shift: 0 });
      return;
    }
    let raf = 0;
    let lastPaint = 0;
    const start = performance.now();
    const tick = (now) => {
      if (now - lastPaint < 100) { raf = window.requestAnimationFrame(tick); return; }
      lastPaint = now;
      const t = (now - start) / 1000;
      const turn = ((position / 55) + t * (playing ? 34 : 8)) % 360;
      // Layered rhythmic wave simulating kick + synth swell when playing
      const beat = playing
        ? Math.max(0, Math.pow(Math.sin(t * Math.PI * 1.95), 4) * 0.65 + (Math.sin(t * 2.6) * 0.5 + 0.5) * 0.35)
        : 0;
      const shift = Math.sin(t * 0.55) * 18;
      setAnim({ turn, pulse: Math.min(1, beat * 0.8 + micEnergy * 0.9), shift });
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [playing, micEnergy > 0.02]);

  const seed = Array.from(title || '').reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 360, 275);
  const [baseA, baseB] = palette || [seed, (seed + 92) % 360];
  const a = (baseA + anim.shift + 360) % 360;
  const b = (baseB + anim.shift + 360) % 360;
  const c = (a + 145) % 360;
  const intensity = Math.min(1, (playing ? 0.45 : 0.18) + anim.pulse * 0.55 + micEnergy * 0.65);

  return <div
    aria-hidden="true"
    className="stage-rim"
    data-playing={playing || undefined}
    data-active={micEnergy > 0.04 || undefined}
    style={{
      '--rim-a': `hsl(${a.toFixed(1)} 95% 68%)`,
      '--rim-b': `hsl(${b.toFixed(1)} 96% 72%)`,
      '--rim-c': `hsl(${c.toFixed(1)} 92% 66%)`,
      '--rim-turn': `${anim.turn.toFixed(1)}deg`,
      '--rim-pulse': intensity.toFixed(3),
      '--rim-size': `${(playing ? 4 : 3) + intensity * 3}px`,
    }}
  />;
}

export async function sharePoster(url,title) {
  // Synchronous conversion keeps the share sheet within the original tap.
  const binary = atob(url.split(',')[1]);
  const file = new File([Uint8Array.from(binary,c=>c.charCodeAt(0))], 'duet-poster.png', {type:'image/png'});
  if (!navigator.share || !navigator.canShare?.({files:[file]})) return false;
  await navigator.share({files:[file],title:title || 'Duet Karaoke'});
  return true;
}
