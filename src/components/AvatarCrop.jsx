import React, { useEffect, useId, useRef, useState } from 'react';

const OUTPUT_SIZE = 512;
const center = { horizontal: 50, vertical: 50, zoom: 1 };

function drawCrop(canvas, image, { horizontal, vertical, zoom }, mask = false) {
  const { naturalWidth: width, naturalHeight: height } = image;
  const side = Math.min(width, height) / zoom;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (mask) {
    context.beginPath();
    context.arc(canvas.width / 2, canvas.height / 2, canvas.width / 2, 0, 2 * Math.PI);
    context.clip();
  }
  context.drawImage(image, (width - side) * horizontal / 100,
    (height - side) * vertical / 100, side, side, 0, 0, canvas.width, canvas.height);
}

export default function AvatarCrop({ file, onCancel, onApply }) {
  const dialog = useRef(null);
  const preview = useRef(null);
  const titleId = useId();
  const [image, setImage] = useState(null);
  const [crop, setCrop] = useState(center);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element.open) {
      if (element.showModal) element.showModal();
      else element.setAttribute('open', '');
    }
    const url = URL.createObjectURL(file);
    const photo = new Image();
    photo.onload = () => {
      if (photo.naturalWidth * photo.naturalHeight > 48_000_000) setError('Choose an image under 48 megapixels.');
      else setImage(photo);
    };
    photo.onerror = () => setError('This image couldn’t be opened. Try a different file.');
    photo.src = url;
    return () => {
      photo.onload = null;
      photo.onerror = null;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  useEffect(() => {
    if (image) drawCrop(preview.current, image, crop);
  }, [image, crop]);

  async function apply() {
    if (!image || busy) return;
    setBusy(true);
    setError('');
    try {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = OUTPUT_SIZE;
      drawCrop(canvas, image, crop, true);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
      if (!blob?.size || blob.size >= 2 * 1024 * 1024) throw new Error();
      const extension = blob.type === 'image/webp' ? 'webp' : 'png';
      onApply(new File([blob], `avatar.${extension}`, { type: blob.type }));
    } catch {
      setError('Couldn’t prepare this crop. Try again or choose another photo.');
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby={titleId} className="avatar-crop"
      onCancel={(event) => { event.preventDefault(); if (!busy) onCancel(); }}>
      <h2 id={titleId}>Crop your profile photo</h2>
      <p>Only the part inside the circle will show to other listeners.</p>
      <canvas ref={preview} width={320} height={320} role="img" aria-label="Profile photo preview" />
      <fieldset disabled={!image || busy}>
        <legend className="sr-only">Adjust the crop</legend>
        {[
          ['zoom', 'Zoom', 1, 3, .01],
          ['horizontal', 'Left to right', 0, 100, 1],
          ['vertical', 'Top to bottom', 0, 100, 1],
        ].map(([key, label, min, max, step]) => (
          <label key={key}>{label}
            <input type="range" min={min} max={max} step={step} value={crop[key]}
              onChange={(event) => setCrop({ ...crop, [key]: Number(event.target.value) })} />
          </label>
        ))}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="avatar-crop-actions">
        <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" data-tone="primary" disabled={!image || busy} aria-busy={busy} onClick={apply}>
          {busy ? 'Preparing…' : 'Use this crop'}
        </button>
      </div>
    </dialog>
  );
}
