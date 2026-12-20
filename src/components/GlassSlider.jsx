import React, { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { getGlassIntensity, saveGlassIntensity } from '../utils/appearance';

const PRESETS = [
  { label: 'Solid', value: 0 },
  { label: 'Subtle', value: 35 },
  { label: 'Balanced', value: 68 },
  { label: 'Ultra', value: 100 },
];

export default function GlassSlider({ value, onChange, compact = false, label = 'Glass intensity' }) {
  const [internal, setInternal] = useState(getGlassIntensity);
  const controlled = typeof value === 'number';
  const current = controlled ? value : internal;

  useEffect(() => {
    const sync = (event) => {
      if (typeof event.detail === 'number') setInternal(event.detail);
    };
    window.addEventListener('duet:glass-change', sync);
    return () => window.removeEventListener('duet:glass-change', sync);
  }, []);

  function update(next) {
    const saved = saveGlassIntensity(next);
    setInternal(saved);
    onChange?.(saved);
  }

  return (
    <div className={`glass-slider-control${compact ? ' is-compact' : ''}`}>
      <div className="glass-slider-head">
        <span className="glass-slider-label">
          <Sparkles size={compact ? 14 : 16} aria-hidden="true" />
          <span>{label}</span>
        </span>
        <span className="glass-slider-value">{current}%</span>
      </div>
      <div className="glass-slider-track-wrap">
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={current}
          aria-label={label}
          className="glass-slider-input"
          style={{ '--slider-pct': `${current}%` }}
          onChange={(event) => update(Number(event.target.value))}
        />
      </div>
      {!compact && (
        <div className="glass-slider-presets" role="group" aria-label="Glass presets">
          {PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              aria-pressed={Math.abs(current - preset.value) <= 6}
              onClick={() => update(preset.value)}
            >
              {preset.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
