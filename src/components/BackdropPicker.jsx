import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, Palette } from 'lucide-react';
import { THEME_CONFIG } from './ThemeBackground';
import GlassSlider from './GlassSlider';

const studioBackdrop = { id: 'studio', name: 'Studio', image: '/home/studio/lobby.webp' };
const roomBackdrops = Object.values(THEME_CONFIG);
const lobbyBackdrops = [studioBackdrop, ...roomBackdrops];

export default function BackdropPicker({ theme, onChange, lobby = false, canChoose = true, glass, onGlassChange, inline = false }) {
  const [open, setOpen] = useState(false);
  const picker = useRef(null);
  const trigger = useRef(null);
  const lobbyPanelId = useId();
  const panelId = lobby ? lobbyPanelId : 'room-theme-options';
  const options = lobby ? lobbyBackdrops : roomBackdrops;
  const current = options.find((option) => option.id === theme) || options[0];
  const label = `${lobby ? 'Lobby' : 'Room'} theme: ${current.name}`;

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const dismiss = (event) => {
      if (!picker.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  // Inline mode (Android Settings sheet): the popover panel is positioned
  // absolute inside a scrolling, clipped sheet, so on the phone it never
  // showed — only the palette icon was visible and themes "did not work".
  // Inline renders every theme in flow, always visible and tappable.
  return <div className={inline ? 'backdrop-picker backdrop-picker-inline' : 'backdrop-picker'} ref={picker} onKeyDown={(event) => {
    if (open && event.key === 'Escape') close();
  }}>
    {!inline && (
      <button ref={trigger} type="button" className={lobby ? 'studio-app-icon' : 'room-button room-theme-trigger'}
        aria-label={label} data-tooltip={label} data-tooltip-edge={lobby ? 'end' : undefined} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        <Palette size={18} aria-hidden="true" />
      </button>
    )}
    <div id={panelId} className="room-theme-options" role="group" aria-label={lobby ? 'Lobby themes' : 'Room themes'} hidden={!inline && !open}>
      {!canChoose && <p>The host chooses the room theme.</p>}
      {options.map((option) => (
        <button key={option.id} type="button" className="backdrop-option" aria-pressed={current.id === option.id} disabled={!canChoose}
          onClick={() => { onChange(option.id); if (!inline) close(); }}>
          {option.swatch ? (
            <span className="room-theme-swatch room-theme-swatch-gradient" style={{ background: option.swatch }} aria-hidden="true" />
          ) : (
            <img className="room-theme-swatch" src={option.id === 'studio' ? option.image : `/themes/${option.id}-thumb.webp`} alt="" loading="lazy" />
          )}
          <span>{option.name}</span>
          {current.id === option.id && <Check size={14} aria-hidden="true" />}
        </button>
      ))}
      {lobby && (
        <div className="backdrop-glass-slider">
          <GlassSlider compact onChange={(val) => onGlassChange?.(val > 0)} />
        </div>
      )}
    </div>
  </div>;
}
