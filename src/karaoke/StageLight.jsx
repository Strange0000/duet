import React, {useEffect, useState} from 'react';

// Only sample the thumbnail once per song. Never read an embedded player.
export function StageLight({art, position, title}) {
  const [palette,setPalette] = useState(null);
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
        ctx.drawImage(image,0,0,6,6);
        const data = ctx.getImageData(0,0,6,6).data;
        const hues = [];
        for (let i = 0; i<data.length; i+=4) {
          const [r,g,b] = data.slice(i,i+3);
          const max = Math.max(r,g,b), diff = max-Math.min(r,g,b);
          if (diff<25) continue;
          const h = max===r ? (g-b)/diff : max===g ? 2+(b-r)/diff : 4+(r-g)/diff;
          hues.push(Math.round(h*60+360)%360);
        }
        if (hues.length) {
          const a=hues[0];
          const b=hues.find(h => Math.abs(h-a)>55 && Math.abs(h-a)<305);
          setPalette([a,b ?? a+65]);
        }
      } catch { /* Cross-origin artwork uses the song palette. */ }
    };
    image.src=art;
    return () => { image.onload = null; };
  }, [art]);
  const seed = Array.from(title).reduce((sum,c)=>(sum*31+c.charCodeAt(0))%360,275);
  const [a,b] = palette || [seed,seed+90];
  return <div aria-hidden="true" className="stage-rim" style={{
    '--rim-a':'hsl('+a+' 94% 69%)','--rim-b':'hsl('+b+' 96% 71%)',
    '--rim-turn':Math.floor(position/100)%240/240+'turn',
  }}/>;
}

export async function sharePoster(url,title) {
  // Synchronous conversion keeps the share sheet within the original tap.
  const binary = atob(url.split(',')[1]);
  const file = new File([Uint8Array.from(binary,c=>c.charCodeAt(0))], 'duet-poster.png', {type:'image/png'});
  if (!navigator.share || !navigator.canShare?.({files:[file]})) return false;
  await navigator.share({files:[file],title:title || 'Duet Karaoke'});
  return true;
}
