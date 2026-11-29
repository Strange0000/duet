// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { toBlob } from 'html-to-image';
import { recapImage } from '../src/components/MonthlyRecap';
import { previousMonth } from '../src/services/historyClient';

vi.mock('html-to-image', () => ({ toBlob: vi.fn() }));

it('exports the rendered recap as a named PNG', async () => {
  const card = document.createElement('article');
  toBlob.mockResolvedValue(new Blob(['captured recap'], { type: 'image/png' }));
  const file = await recapImage(card, '2026-11');
  expect(toBlob).toHaveBeenCalledWith(card, { pixelRatio: 2, backgroundColor: '#fff' });
  expect(file).toMatchObject({ name: 'duet-recap-2026-11.png', type: 'image/png', size: 14 });
});

it('uses the previous calendar month across the year boundary', () => {
  expect(previousMonth(new Date(2027, 0, 1)).value).toBe('2026-12');
});
