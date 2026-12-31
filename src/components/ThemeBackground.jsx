import React, { memo } from 'react';
import './ThemeBackground.css';

export const THEME_CONFIG = {
  velvet: {
    id: 'velvet',
    name: 'Velvet Plum',
    accent: '#c084fc',
    secondary: '#e879a9',
    canvas: '#1d1226',
    paper: '#f6edfb',
    lightAccent: '#6b3a8c',
    mesh: 'radial-gradient(ellipse 62% 58% at 16% 18%, rgba(168, 85, 247, 0.52), transparent 68%), radial-gradient(ellipse 56% 52% at 86% 24%, rgba(232, 121, 169, 0.42), transparent 68%), radial-gradient(ellipse 60% 56% at 52% 86%, rgba(124, 58, 237, 0.38), transparent 70%)',
    lightMesh: 'radial-gradient(ellipse 62% 58% at 14% 16%, rgba(196, 132, 252, 0.46), transparent 68%), radial-gradient(ellipse 58% 54% at 88% 22%, rgba(244, 164, 198, 0.44), transparent 68%), radial-gradient(ellipse 64% 58% at 50% 88%, rgba(167, 139, 250, 0.38), transparent 70%)',
    swatch: 'linear-gradient(135deg, #2a183b 0%, #7c3aed 48%, #e879a9 100%)',
  },
  midnight: {
    id: 'midnight',
    name: 'Midnight',
    accent: '#8b5cf6',
    secondary: '#6366f1',
    image: '/optimized/midnight-bg-1600.webp',
    canvas: '#171039',
    paper: '#f0e9ff',
    lightAccent: '#5140a6',
    mesh: 'radial-gradient(ellipse 62% 56% at 22% 18%, rgba(139, 92, 246, 0.48), transparent 68%), radial-gradient(ellipse 58% 52% at 82% 76%, rgba(99, 102, 241, 0.44), transparent 70%)',
    lightMesh: 'radial-gradient(ellipse 62% 56% at 22% 18%, rgba(167, 139, 250, 0.46), transparent 68%), radial-gradient(ellipse 58% 52% at 82% 76%, rgba(129, 140, 248, 0.4), transparent 70%)',
    swatch: 'linear-gradient(135deg, #171039 0%, #5b21b6 52%, #818cf8 100%)',
  },
  sakura: {
    id: 'sakura',
    name: 'Sakura Dusk',
    accent: '#f472b6',
    secondary: '#c084fc',
    canvas: '#2a1324',
    paper: '#fdf0f6',
    lightAccent: '#a22c68',
    mesh: 'radial-gradient(ellipse 60% 56% at 18% 22%, rgba(244, 114, 182, 0.5), transparent 68%), radial-gradient(ellipse 56% 54% at 84% 28%, rgba(251, 182, 206, 0.34), transparent 68%), radial-gradient(ellipse 60% 58% at 48% 88%, rgba(168, 85, 247, 0.38), transparent 70%)',
    lightMesh: 'radial-gradient(ellipse 62% 58% at 16% 20%, rgba(249, 168, 212, 0.56), transparent 68%), radial-gradient(ellipse 58% 54% at 86% 26%, rgba(216, 180, 254, 0.46), transparent 68%), radial-gradient(ellipse 62% 56% at 50% 88%, rgba(254, 205, 211, 0.52), transparent 70%)',
    swatch: 'linear-gradient(135deg, #3b1730 0%, #db2777 52%, #fbcfe8 100%)',
  },
  aurora: {
    id: 'aurora',
    name: 'Aurora',
    accent: '#10b981',
    secondary: '#06b6d4',
    image: '/optimized/aurora-bg-1600.webp',
    canvas: '#042c24',
    paper: '#dbf8ec',
    lightAccent: '#08745a',
    mesh: 'radial-gradient(ellipse 60% 55% at 24% 16%, rgba(16, 185, 129, 0.46), transparent 68%), radial-gradient(ellipse 56% 52% at 80% 78%, rgba(6, 182, 212, 0.42), transparent 70%)',
    lightMesh: 'radial-gradient(ellipse 60% 55% at 24% 16%, rgba(52, 211, 153, 0.42), transparent 68%), radial-gradient(ellipse 56% 52% at 80% 78%, rgba(34, 211, 238, 0.38), transparent 70%)',
    swatch: 'linear-gradient(135deg, #042c24 0%, #059669 50%, #06b6d4 100%)',
  },
  ember: {
    id: 'ember',
    name: 'Ember Vinyl',
    accent: '#fb923c',
    secondary: '#f43f5e',
    canvas: '#281312',
    paper: '#fff3e8',
    lightAccent: '#a23d13',
    mesh: 'radial-gradient(ellipse 62% 58% at 20% 24%, rgba(251, 146, 60, 0.48), transparent 68%), radial-gradient(ellipse 56% 52% at 82% 28%, rgba(244, 63, 94, 0.36), transparent 68%), radial-gradient(ellipse 58% 54% at 46% 86%, rgba(180, 83, 9, 0.38), transparent 70%)',
    lightMesh: 'radial-gradient(ellipse 62% 58% at 18% 22%, rgba(253, 186, 116, 0.54), transparent 68%), radial-gradient(ellipse 56% 52% at 84% 26%, rgba(253, 164, 175, 0.46), transparent 68%), radial-gradient(ellipse 58% 54% at 46% 88%, rgba(254, 215, 170, 0.52), transparent 70%)',
    swatch: 'linear-gradient(135deg, #2d1410 0%, #ea580c 50%, #fbbf24 100%)',
  },
  sunset: {
    id: 'sunset',
    name: 'Sunset',
    accent: '#f97316',
    secondary: '#e11d48',
    image: '/optimized/sunset-bg-1600.webp',
    canvas: '#411720',
    paper: '#fff0db',
    lightAccent: '#a54114',
    mesh: 'radial-gradient(ellipse 60% 56% at 18% 22%, rgba(249, 115, 22, 0.48), transparent 68%), radial-gradient(ellipse 58% 52% at 84% 72%, rgba(225, 29, 72, 0.42), transparent 70%)',
    lightMesh: 'radial-gradient(ellipse 60% 56% at 18% 22%, rgba(251, 146, 60, 0.46), transparent 68%), radial-gradient(ellipse 58% 52% at 84% 72%, rgba(251, 113, 133, 0.4), transparent 70%)',
    swatch: 'linear-gradient(135deg, #411720 0%, #e11d48 48%, #fb923c 100%)',
  },
  cyber: {
    id: 'cyber',
    name: 'Neon Tokyo',
    accent: '#38bdf8',
    secondary: '#e879f9',
    canvas: '#0d1026',
    paper: '#eef6ff',
    lightAccent: '#1d4ed8',
    mesh: 'radial-gradient(ellipse 62% 56% at 14% 20%, rgba(56, 189, 248, 0.48), transparent 68%), radial-gradient(ellipse 56% 52% at 86% 24%, rgba(232, 121, 249, 0.46), transparent 68%), radial-gradient(ellipse 60% 54% at 50% 88%, rgba(99, 102, 241, 0.4), transparent 70%)',
    lightMesh: 'radial-gradient(ellipse 62% 56% at 14% 20%, rgba(125, 211, 252, 0.52), transparent 68%), radial-gradient(ellipse 56% 52% at 86% 24%, rgba(240, 171, 252, 0.48), transparent 68%), radial-gradient(ellipse 60% 54% at 50% 88%, rgba(165, 180, 252, 0.44), transparent 70%)',
    swatch: 'linear-gradient(135deg, #0c0e28 0%, #2563eb 48%, #e879f9 100%)',
  },
  rose: {
    id: 'rose',
    name: 'Rose Noir',
    accent: '#ec4899',
    secondary: '#a855f7',
    image: '/optimized/rose-bg-1600.webp',
    canvas: '#3c1130',
    paper: '#fce8f3',
    lightAccent: '#9b2468',
    mesh: 'radial-gradient(ellipse 62% 56% at 22% 20%, rgba(236, 72, 153, 0.46), transparent 68%), radial-gradient(ellipse 58% 54% at 82% 76%, rgba(168, 85, 247, 0.42), transparent 70%)',
    lightMesh: 'radial-gradient(ellipse 62% 56% at 22% 20%, rgba(244, 114, 182, 0.46), transparent 68%), radial-gradient(ellipse 58% 54% at 82% 76%, rgba(192, 132, 252, 0.42), transparent 70%)',
    swatch: 'linear-gradient(135deg, #3c1130 0%, #ec4899 50%, #a855f7 100%)',
  },
  forest: {
    id: 'forest',
    name: 'Moss & Rain',
    accent: '#34d399',
    secondary: '#60a5fa',
    canvas: '#0b211c',
    paper: '#edf7f2',
    lightAccent: '#136145',
    mesh: 'radial-gradient(ellipse 62% 56% at 18% 22%, rgba(52, 211, 153, 0.4), transparent 68%), radial-gradient(ellipse 56% 52% at 84% 26%, rgba(96, 165, 250, 0.34), transparent 68%), radial-gradient(ellipse 60% 56% at 48% 88%, rgba(16, 185, 129, 0.3), transparent 70%)',
    lightMesh: 'radial-gradient(ellipse 62% 56% at 18% 22%, rgba(110, 231, 183, 0.48), transparent 68%), radial-gradient(ellipse 56% 52% at 84% 26%, rgba(147, 197, 253, 0.44), transparent 68%), radial-gradient(ellipse 60% 56% at 48% 88%, rgba(167, 243, 208, 0.46), transparent 70%)',
    swatch: 'linear-gradient(135deg, #0b241d 0%, #059669 52%, #93c5fd 100%)',
  },
  ocean: {
    id: 'ocean',
    name: 'Deep Ocean',
    accent: '#0ea5e9',
    secondary: '#14b8a6',
    image: '/optimized/ocean-bg-1600.webp',
    canvas: '#082a42',
    paper: '#e0f5ff',
    lightAccent: '#075f90',
    mesh: 'radial-gradient(ellipse 60% 56% at 22% 20%, rgba(14, 165, 233, 0.46), transparent 68%), radial-gradient(ellipse 58% 54% at 82% 78%, rgba(20, 184, 166, 0.42), transparent 70%)',
    lightMesh: 'radial-gradient(ellipse 60% 56% at 22% 20%, rgba(56, 189, 248, 0.46), transparent 68%), radial-gradient(ellipse 58% 54% at 82% 78%, rgba(45, 212, 191, 0.4), transparent 70%)',
    swatch: 'linear-gradient(135deg, #082a42 0%, #0284c7 50%, #2dd4bf 100%)',
  },
  champagne: {
    id: 'champagne',
    name: 'Pearl Silk',
    accent: '#d6a46c',
    secondary: '#c48cb3',
    canvas: '#241c1d',
    paper: '#fbf6f0',
    lightAccent: '#7c5332',
    mesh: 'radial-gradient(ellipse 62% 58% at 18% 20%, rgba(214, 164, 108, 0.44), transparent 68%), radial-gradient(ellipse 58% 54% at 84% 28%, rgba(196, 140, 179, 0.36), transparent 68%), radial-gradient(ellipse 60% 56% at 50% 88%, rgba(244, 212, 184, 0.24), transparent 70%)',
    lightMesh: 'radial-gradient(ellipse 62% 58% at 18% 20%, rgba(245, 208, 169, 0.62), transparent 68%), radial-gradient(ellipse 58% 54% at 84% 28%, rgba(232, 195, 220, 0.56), transparent 68%), radial-gradient(ellipse 60% 56% at 50% 88%, rgba(253, 230, 196, 0.52), transparent 70%)',
    swatch: 'linear-gradient(135deg, #f3e6d7 0%, #d6a46c 48%, #a67496 100%)',
  },
  minimal: {
    id: 'minimal',
    name: 'Minimal',
    accent: '#d4d4d8',
    secondary: '#a1a1aa',
    image: '/optimized/minimal-bg-1600.webp',
    canvas: '#232330',
    paper: '#f0eef3',
    lightAccent: '#505066',
    mesh: 'radial-gradient(ellipse 62% 58% at 24% 22%, rgba(212, 212, 216, 0.22), transparent 68%), radial-gradient(ellipse 56% 52% at 80% 78%, rgba(148, 163, 184, 0.2), transparent 70%)',
    lightMesh: 'radial-gradient(ellipse 62% 58% at 24% 22%, rgba(203, 213, 225, 0.52), transparent 68%), radial-gradient(ellipse 56% 52% at 80% 78%, rgba(226, 232, 240, 0.56), transparent 70%)',
    swatch: 'linear-gradient(135deg, #272734 0%, #64748b 52%, #e2e8f0 100%)',
  },
};

// E (1.0.34): single theme registry. Picker, sidebar, room and the
// server enum (ROOM_THEMES) must list exactly these ids.
export const THEME_IDS = Object.keys(THEME_CONFIG);
export const DEFAULT_THEME = 'velvet';

export function themeConfig(theme) {
  return THEME_CONFIG[theme] || THEME_CONFIG[DEFAULT_THEME];
}

function ThemeBackground({ theme = 'velvet' }) {
  const current = themeConfig(theme);

  return (
    <div
      key={current.id}
      className="room-ambient"
      data-theme={current.id}
      aria-hidden="true"
      style={{ '--ambient-mesh': current.mesh }}
    >
      {current.image && <img src={current.image} alt="" className="room-ambient-image" />}
      <div className="room-ambient-mesh" />
      <div className="room-ambient-motion" />
    </div>
  );
}

export default memo(ThemeBackground);
