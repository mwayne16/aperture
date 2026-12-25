import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../data/api';
import { api } from '../../data/dataLayer';
import { Sparkline } from './Sparkline';
import { sparklineCache } from './sparklineCache';

type Sparklines = Awaited<ReturnType<typeof api.getSparklines>>;

const lines = (symbol: string, closes: number[]): Sparklines => [{ symbol, closes }];

async function settle(): Promise<void> {
  // Symbols are collected for a moment, so a table's lines share one request.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(25);
  });
}

function sparklines(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('.sparkline')];
}

beforeEach(() => {
  vi.useFakeTimers();
  sparklineCache.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Sparkline', () => {
  it('draws the one-day closes, colored by the direction it is given', async () => {
    const getSparklines = vi.spyOn(api, 'getSparklines').mockResolvedValue(lines('AAPL', [10, 12, 11]));
    render(<Sparkline symbol="AAPL" direction={-1} />);
    expect(sparklines()[0]).toHaveAttribute('data-status', 'loading');
    await settle();
    expect(getSparklines).toHaveBeenCalledWith(['AAPL']);
    const line = document.querySelector('.sparkline__line');
    expect(line?.getAttribute('d')).toMatch(/^M2 /);
    expect(sparklines()[0]).toHaveClass('is-loss');
    expect(sparklines()[0]).toHaveAttribute('aria-hidden', 'true');
  });

  it('falls back to the direction of the series itself', async () => {
    vi.spyOn(api, 'getSparklines').mockResolvedValue(lines('AAPL', [10, 12]));
    render(<Sparkline symbol="AAPL" />);
    await settle();
    expect(sparklines()[0]).toHaveClass('is-gain');
  });

  it('fetches a symbol once for every sparkline that shows it', async () => {
    const getSparklines = vi.spyOn(api, 'getSparklines').mockResolvedValue(lines('MSFT', [1, 2, 3]));
    const { unmount } = render(
      <>
        <Sparkline symbol="MSFT" />
        <Sparkline symbol="MSFT" />
      </>,
    );
    await settle();
    expect(getSparklines).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('.sparkline__line')).toHaveLength(2);
    unmount();

    // A remount draws straight from the cache.
    render(<Sparkline symbol="MSFT" />);
    expect(sparklines()[0]).toHaveAttribute('data-status', 'ready');
    expect(getSparklines).toHaveBeenCalledTimes(1);
  });

  it('asks for every symbol on screen in one request', async () => {
    const getSparklines = vi
      .spyOn(api, 'getSparklines')
      .mockResolvedValue([...lines('AAPL', [1, 2]), ...lines('MSFT', [2, 1])]);
    render(
      <>
        <Sparkline symbol="AAPL" />
        <Sparkline symbol="MSFT" />
        <Sparkline symbol="NONE" />
      </>,
    );
    await settle();
    expect(getSparklines).toHaveBeenCalledExactlyOnceWith(['AAPL', 'MSFT', 'NONE']);
    expect(sparklines().map((line) => line.dataset.status)).toEqual(['ready', 'ready', 'unavailable']);
  });

  it('asks again once the closes expire, so an open page keeps up with the day', async () => {
    const getSparklines = vi.spyOn(api, 'getSparklines').mockResolvedValue(lines('AAPL', [1, 2]));
    render(<Sparkline symbol="AAPL" />);
    await settle();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60_000);
    });
    await settle();
    expect(getSparklines).toHaveBeenCalledTimes(2);
  });

  it('shows a dash when history fails or is empty, and asks again next time', async () => {
    const getSparklines = vi
      .spyOn(api, 'getSparklines')
      .mockRejectedValueOnce(new ApiError('PROVIDER_ERROR', 'No history.', 502))
      .mockResolvedValueOnce(lines('NVDA', []));
    const first = render(<Sparkline symbol="NVDA" />);
    await settle();
    expect(sparklines()[0]).toHaveAttribute('data-status', 'unavailable');
    expect(screen.getByText('—')).toBeInTheDocument();
    first.unmount();

    render(<Sparkline symbol="NVDA" />);
    await settle();
    expect(getSparklines).toHaveBeenCalledTimes(2);
    expect(sparklines()[0]).toHaveAttribute('data-status', 'unavailable');
  });

  it('draws the baseline inside the range', async () => {
    vi.spyOn(api, 'getSparklines').mockResolvedValue(lines('SPY', [10, 11]));
    render(<Sparkline symbol="SPY" baseline={9} height={20} />);
    await settle();
    expect(document.querySelector('.sparkline__baseline')).toHaveAttribute('y1', '18');
  });

  it('ignores an answer that arrives after it unmounts', async () => {
    let resolve!: (value: Sparklines) => void;
    vi.spyOn(api, 'getSparklines').mockReturnValue(new Promise((res) => (resolve = res)));
    const { unmount } = render(<Sparkline symbol="TSLA" />);
    unmount();
    resolve(lines('TSLA', [1, 2]));
    await settle();
    expect(sparklineCache.peek('TSLA')).toEqual([1, 2]);
  });

  describe('when it starts off screen', () => {
    let trigger: ((visible: boolean) => void) | null = null;
    const original = globalThis.IntersectionObserver;

    beforeEach(() => {
      class FakeObserver {
        constructor(private readonly callback: IntersectionObserverCallback) {
          trigger = (visible) => {
            this.callback(
              [{ isIntersecting: visible } as IntersectionObserverEntry],
              this as unknown as IntersectionObserver,
            );
          };
        }
        observe() {
          return undefined;
        }
        disconnect() {
          trigger = null;
        }
      }
      globalThis.IntersectionObserver = FakeObserver as unknown as typeof IntersectionObserver;
    });

    afterEach(() => {
      globalThis.IntersectionObserver = original;
    });

    it('waits until it scrolls near the viewport before fetching', async () => {
      const getSparklines = vi.spyOn(api, 'getSparklines').mockResolvedValue(lines('AMD', [1, 2]));
      render(<Sparkline symbol="AMD" />);
      await settle();
      expect(getSparklines).not.toHaveBeenCalled();
      act(() => {
        trigger?.(false);
      });
      expect(getSparklines).not.toHaveBeenCalled();
      act(() => {
        trigger?.(true);
      });
      await settle();
      expect(getSparklines).toHaveBeenCalledTimes(1);
      expect(sparklines()[0]).toHaveAttribute('data-status', 'ready');
      expect(trigger).toBeNull();
    });
  });
});
