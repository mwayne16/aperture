import { describe, expect, it } from 'vitest';
import { rowWindow } from './useVisibleRows';

const ROW = 48;
const VIEW = 900;

describe('rowWindow', () => {
  it('renders a short list whole', () => {
    expect(rowWindow(100, ROW, 0, VIEW)).toEqual({ start: 0, end: 100 });
  });

  it('covers the view at every scroll position without rendering many rows', () => {
    const count = 7_338;
    for (let top = -500; top <= count * ROW; top += 131) {
      const { start, end } = rowWindow(count, ROW, top, VIEW);
      expect(start).toBeLessThanOrEqual(Math.max(0, Math.floor(top / ROW)));
      expect(end).toBeGreaterThanOrEqual(Math.min(count, Math.ceil((top + VIEW) / ROW)));
      expect(end - start).toBeLessThanOrEqual(60);
    }
  });

  it('stays inside a list that got shorter while scrolled far down', () => {
    const { start, end } = rowWindow(150, ROW, 300_000, VIEW);
    expect(end).toBe(150);
    expect(end - start).toBeGreaterThan(VIEW / ROW);
  });
});
