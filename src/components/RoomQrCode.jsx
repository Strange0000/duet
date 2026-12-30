import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import QRCode from 'qrcode';

// Invite QR, generated locally on this device (the qrcode library) —
// the invite link never goes to a QR web service. The placeholder is
// exactly the QR's size, so the dialog does not jump while it renders.
export default function RoomQrCode({ url, label = 'Scan to join this room', roomCode }) {
  const [dataUrl, setDataUrl] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!url) {
      setDataUrl('');
      setFailed(false);
      return undefined;
    }
    let cancelled = false;
    setFailed(false);
    QRCode.toDataURL(url, {
      width: 360,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#1e1326', light: '#ffffff' },
    })
      .then((next) => {
        if (!cancelled) setDataUrl(next);
      })
      .catch(() => {
        if (!cancelled) { setDataUrl(''); setFailed(true); }
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (!url) return null;
  if (!dataUrl) {
    return (
      <div className="room-qr-placeholder" role="status">
        {failed ? 'QR code unavailable — share the link or code below.' : 'Making your QR code…'}
      </div>
    );
  }

  return (
    <figure className="room-qr-card">
      <img src={dataUrl} alt={label} width="180" height="180" />
      <figcaption>{label}</figcaption>
      <a className="room-qr-save" href={dataUrl} download={`duet-room-${roomCode || 'invite'}-qr.png`}>
        <Download size={14} aria-hidden="true" /> Save QR image
      </a>
    </figure>
  );
}
