import { useLayoutEffect, useState, type RefObject } from 'react';

/** Up to this many rows are all rendered; drawing them is cheap and find-in-page keeps working. */
const RENDER_ALL_UP_TO = 100;
/** Rows drawn beyond each edge of the view, so scrolling and Tab always have a next row. */
const OVERSCAN = 12;

interface RowWindow {
  /** Index of the first rendered row. */
  start: number;
  /** Index after the last rendered row. */
  end: number;
}

/** The rows to render for a list scrolled so that `top` px of it are above a view of `height` px. */
export function rowWindow(count: number, rowHeight: number, top: number, height: number): RowWindow {
  if (count <= RENDER_ALL_UP_TO) return { start: 0, end: count };
  const first = Math.floor(Math.max(0, top) / rowHeight);
  const visible = Math.ceil(height / rowHeight);
  // ** Even steps mean most scroll events change nothing and re-render nothing.
  const start = Math.max(0, Math.min(first, count - visible) - OVERSCAN);
  const evenStart = start - (start % OVERSCAN);
  return { start: evenStart, end: Math.min(count, evenStart + visible + 3 * OVERSCAN) };
}

/** The nearest ancestor that scrolls, which is the page area in the app shell. */
function scrollParent(element: Element): Element | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === 'auto' || overflowY === 'scroll') return parent;
  }
  return null;
}

/**
 * Which rows of a long table to render, following the page's scroll position. The table body keeps its full
 * height with spacer rows, so the scrollbar and scroll position behave as if every row were there.
 */
export function useVisibleRows(
  body: RefObject<HTMLElement | null>,
  count: number,
  rowHeight: number,
): RowWindow {
  const [view, setView] = useState({ top: 0, height: 900 });

  useLayoutEffect(() => {
    const element = body.current;
    const scroller = element && scrollParent(element);
    if (!element || !scroller || count <= RENDER_ALL_UP_TO) return;
    const measure = () => {
      const top = scroller.getBoundingClientRect().top - element.getBoundingClientRect().top;
      const height = scroller.clientHeight;
      setView((previous) => {
        const before = rowWindow(count, rowHeight, previous.top, previous.height);
        const after = rowWindow(count, rowHeight, top, height);
        return before.start === after.start && before.end === after.end ? previous : { top, height };
      });
    };
    measure();
    scroller.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      scroller.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [body, count, rowHeight]);

  return rowWindow(count, rowHeight, view.top, view.height);
}
