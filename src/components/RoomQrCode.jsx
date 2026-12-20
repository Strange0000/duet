import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export default function RoomQrCode({ url, label = 'Scan to join this room' }) {
  const [dataUrl, setDataUrl] = useState('');

  useEffect(() => {
    if (!url) {
      setDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(url, {
      width: 220,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#1e1326', light: '#ffffff' },
    })
      .then((next) => {
        if (!cancelled) setDataUrl(next);
      })
      .catch(() => {
        if (!cancelled) setDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (!dataUrl) return null;

  return (
    <figure className="room-qr-card">
      <img src={dataUrl} alt={label} width="156" height="156" />
      <figcaption>{label}</figcaption>
    </figure>
  );
}
