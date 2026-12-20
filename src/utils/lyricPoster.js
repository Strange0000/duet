/**
 * Render a frosted Liquid Glass lyric share poster (1080×1350 PNG) onto an offscreen canvas.
 * Gracefully degrades if cross-origin cover art blocks canvas export (falls back to plum mesh).
 */
function wrapText(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) { resolve(null); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function renderLyricPoster({ title, artist, coverUrl, lyricLines = [], singerName }) {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Deep Plum Velvet backdrop gradient
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#1e1229');
  bg.addColorStop(0.5, '#351f47');
  bg.addColorStop(1, '#180f21');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Soft glowing ambient orbs
  const orb1 = ctx.createRadialGradient(220, 260, 40, 220, 260, 560);
  orb1.addColorStop(0, 'rgba(192, 132, 252, 0.42)');
  orb1.addColorStop(1, 'rgba(192, 132, 252, 0)');
  ctx.fillStyle = orb1;
  ctx.fillRect(0, 0, W, H);

  const orb2 = ctx.createRadialGradient(880, 1080, 40, 880, 1080, 520);
  orb2.addColorStop(0, 'rgba(244, 114, 182, 0.34)');
  orb2.addColorStop(1, 'rgba(244, 114, 182, 0)');
  ctx.fillStyle = orb2;
  ctx.fillRect(0, 0, W, H);

  // Load album art safely
  const img = await loadImage(coverUrl);
  if (img) {
    ctx.save();
    ctx.globalAlpha = 0.24;
    ctx.filter = 'blur(42px) saturate(150%)';
    ctx.drawImage(img, -80, -80, W + 160, H + 160);
    ctx.restore();
  }

  // Main frosted Liquid Glass card
  const pad = 84;
  const cardX = pad;
  const cardY = 128;
  const cardW = W - pad * 2;
  const cardH = H - 256;

  ctx.save();
  roundRect(ctx, cardX, cardY, cardW, cardH, 52);
  const cardFill = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
  cardFill.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
  cardFill.addColorStop(1, 'rgba(24, 15, 34, 0.56)');
  ctx.fillStyle = cardFill;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = 'rgba(236, 205, 245, 0.32)';
  ctx.stroke();
  ctx.restore();

  // Header: Cover thumb + Song info
  const innerX = cardX + 72;
  let y = cardY + 76;

  if (img) {
    ctx.save();
    roundRect(ctx, innerX, y, 116, 116, 24);
    ctx.clip();
    ctx.drawImage(img, innerX, y, 116, 116);
    ctx.restore();
  } else {
    ctx.save();
    roundRect(ctx, innerX, y, 116, 116, 24);
    const thumb = ctx.createLinearGradient(innerX, y, innerX + 116, y + 116);
    thumb.addColorStop(0, '#8b5ca8');
    thumb.addColorStop(1, '#5b3370');
    ctx.fillStyle = thumb;
    ctx.fill();
    ctx.restore();
  }

  ctx.fillStyle = '#fbf6ff';
  ctx.font = '700 40px system-ui, -apple-system, sans-serif';
  ctx.fillText(String(title || 'Duet Session').slice(0, 28), innerX + 148, y + 50);

  ctx.fillStyle = 'rgba(235, 218, 245, 0.80)';
  ctx.font = '500 30px system-ui, -apple-system, sans-serif';
  ctx.fillText(String(artist || 'Listening together').slice(0, 32), innerX + 148, y + 96);

  // Selected lyric lines
  const textX = innerX;
  const maxTextW = cardW - 144;
  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 58px Georgia, "Times New Roman", serif';
  const rendered = lyricLines
    .filter(Boolean)
    .slice(0, 4)
    .flatMap((line) => wrapText(ctx, line, maxTextW))
    .slice(0, 7);

  const lineH = 82;
  const blockH = rendered.length * lineH;
  const startY = cardY + cardH * 0.52 - blockH / 2 + 32;

  rendered.forEach((line, idx) => {
    ctx.fillStyle = idx === 0 ? '#ffffff' : 'rgba(250, 240, 255, 0.92)';
    ctx.fillText(line, textX, startY + idx * lineH);
  });

  // Bottom footer branding
  const footerY = cardY + cardH - 76;
  ctx.strokeStyle = 'rgba(236, 205, 245, 0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(innerX, footerY - 54);
  ctx.lineTo(cardX + cardW - 72, footerY - 54);
  ctx.stroke();

  ctx.fillStyle = '#e6c7ea';
  ctx.font = '800 30px system-ui, -apple-system, sans-serif';
  ctx.fillText('DUET', innerX, footerY);

  ctx.fillStyle = 'rgba(235, 218, 245, 0.72)';
  ctx.font = '600 24px system-ui, -apple-system, sans-serif';
  const tag = singerName ? `Sung by ${singerName} · One song. Same second.` : 'One song. Same second.';
  ctx.fillText(tag.slice(0, 46), innerX + 104, footerY - 2);

  return canvas.toDataURL('image/png');
}
