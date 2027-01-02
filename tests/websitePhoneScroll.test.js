import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p) => readFileSync(p, 'utf8');
describe('website phone scroll + hero circles', () => {
  it('restores page scroll on phone web, Android app untouched', () => {
    const css = read('src/android1022.css');
    expect(css).toContain('html:not([data-android-app="true"])');
    expect(css).toContain('overflow-y: visible !important');
    // original Android lock still present
    expect(css).toContain('overflow: hidden !important; overscroll-behavior: none;');
  });
  it('hero has no two-circle background image', () => {
    expect(read('src/components/LandingPage.jsx')).not.toContain('duet-hero-motion.jpg');
    expect(read('src/components/DuetMotion.jsx')).not.toContain('duet-hero-motion.jpg');
    expect(read('src/components/DuetMotion.jsx')).not.toContain('duet-open-intro-ring');
  });
});
