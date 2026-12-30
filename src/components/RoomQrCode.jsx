import React, { useEffect, useState } from 'react';
import { Download, Share2 } from 'lucide-react';
import QRCode from 'qrcode';
import { canShareImageNatively, shareImageWithNativeSheet, triggerNativeHaptic } from '../services/nativePlatform';

// Invite QR, generated locally on this device (the qrcode library) —
// the invite link never goes to a QR web service. The placeholder is
// exactly the QR's size, so the dialog does not jump while it renders.
export default function RoomQrCode({ url, label = 'Scan to join this room', roomCode }) {
  const [dataUrl, setDataUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [shareNote, setShareNote] = useState('');
  const nativeShare = canShareImageNatively();

  useEffect(() => {
    if (!url) {
      setDataUrl('');
      setFailed(false);
      setShareNote('');
      return undefined;
    }
    let cancelled = false;
    setFailed(false);
    setShareNote('');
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

  const filename = `duet-room-${roomCode || 'invite'}-qr.png`;
  const shareQr = () => {
    triggerNativeHaptic();
    const ok = shareImageWithNativeSheet({
      dataUrl,
      filename,
      title: roomCode ? `Join Duet room ${roomCode}` : 'Join my Duet room',
      text: url,
    });
    if (!ok) setShareNote('Couldn’t open share sheet — use Copy link below.');
  };

  return (
    <figure className="room-qr-card">
      <img src={dataUrl} alt={label} width="180" height="180" />
      <figcaption>{label}</figcaption>
      {nativeShare ? (
        <button type="button" className="room-qr-save room-qr-share-btn" onClick={shareQr}>
          <Share2 size={14} aria-hidden="true" /> Share QR image
        </button>
      ) : (
        <a className="room-qr-save" href={dataUrl} download={filename}>
          <Download size={14} aria-hidden="true" /> Save QR image
        </a>
      )}
      {shareNote && <small className="room-qr-note" role="status">{shareNote}</small>}
    </figure>
  );
}
