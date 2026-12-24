import { expect, it } from 'vitest';
import { pageResult, parsePage } from '../src/services/pagination.js';

it('keeps historical defaults when no paging params are sent', () => {
  expect(parsePage({}, 50)).toEqual({ offset: 0, limit: 50 });
  expect(parsePage({}, 100)).toEqual({ offset: 0, limit: 100 });
  expect(parsePage(undefined, 50)).toEqual({ offset: 0, limit: 50 });
});

it('parses offset/limit and clamps them to safe bounds', () => {
  expect(parsePage({ offset: '50', limit: '25' }, 50)).toEqual({ offset: 50, limit: 25 });
  expect(parsePage({ offset: '999999', limit: '500' }, 50)).toEqual({ offset: 10000, limit: 100 });
});

it('rejects invalid paging params', () => {
  for (const query of [{ offset: '-1' }, { offset: 'x' }, { limit: '0' }, { limit: '1.5' }, { limit: '' }]) {
    expect(parsePage(query, 50)).toBeNull();
  }
});

it('slices a limit+1 probe into a page with hasMore', () => {
  expect(pageResult([1, 2, 3], { offset: 0, limit: 2 }))
    .toEqual({ rows: [1, 2], hasMore: true, offset: 0, limit: 2 });
  expect(pageResult([3], { offset: 2, limit: 2 }))
    .toEqual({ rows: [3], hasMore: false, offset: 2, limit: 2 });
});
