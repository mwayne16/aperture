import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHttpApi } from './httpApi';

const api = createHttpApi('http://127.0.0.1:4100');
const fetchMock = vi.fn<typeof fetch>();

const answer = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  );

function lastRequest(): { method: string | undefined; path: string; body: unknown } {
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  const { pathname, search } = url as URL;
  return {
    method: init?.method,
    path: pathname + search,
    body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('requests', () => {
  it('sends changes as JSON and encodes crypto pairs in the path', async () => {
    fetchMock.mockImplementation(() => answer({ symbols: [], updatedAt: '' }));
    await api.addSymbol('BTC/USD');
    expect(lastRequest()).toEqual({
      method: 'POST',
      path: '/watchlist/symbols',
      body: { symbol: 'BTC/USD' },
    });
    await api.removeSymbol('BTC/USD');
    expect(lastRequest()).toMatchObject({ method: 'DELETE', path: '/watchlist/symbols/BTC%2FUSD' });
  });

  it('unwraps lists and leaves out parameters that are not set', async () => {
    fetchMock.mockImplementation(() => answer({ news: [] }));
    await expect(api.getNews()).resolves.toEqual([]);
    expect(lastRequest().path).toBe('/news');
    await api.getNews({ symbols: ['AAPL', 'MSFT'], limit: 5 });
    expect(lastRequest().path).toBe('/news?symbols=AAPL%2CMSFT&limit=5');
  });

  it('accepts an answer without a body', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(api.deleteAlert('a1')).resolves.toBeUndefined();
  });

  it('asks the server nothing for an empty search or an empty list of symbols', async () => {
    await expect(api.searchInstruments('  ')).resolves.toEqual([]);
    await expect(api.getSnapshots([])).resolves.toEqual([]);
    await expect(api.getSparklines([])).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('failures', () => {
  it("passes on the server's own code, message and details", async () => {
    const error = { code: 'CONFLICT', message: 'Your watchlist is full.', details: [] };
    fetchMock.mockImplementation(() => answer({ error }, 409));
    await expect(api.addSymbol('AAPL')).rejects.toMatchObject({ ...error, status: 409 });
  });

  it('reads an unknown instrument as null', async () => {
    fetchMock.mockImplementation(() => answer({ error: { code: 'NOT_FOUND', message: 'Unknown.' } }, 404));
    await expect(api.getInstrument('NOPE')).resolves.toBeNull();
  });

  it('says so when another program answers on the port', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 500 }));
    await expect(api.listAlerts()).rejects.toMatchObject({ code: 'INTERNAL' });
    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 200 }));
    await expect(api.listAlerts()).rejects.toMatchObject({ code: 'INTERNAL' });
  });

  it('reports a server that is not running', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(api.getWatchlist()).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      message: "Can't reach the Aperture server. Check that it is running.",
    });
  });

  it('gives up on a server that never answers', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(pendingUntilAborted);
    const request = expect(api.getWatchlist()).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      message: 'The Aperture server took too long to answer.',
    });
    await vi.advanceTimersByTimeAsync(20_000);
    await request;
  });

  it('reports a cancelled request as ABORTED', async () => {
    fetchMock.mockImplementation(pendingUntilAborted);
    const controller = new AbortController();
    const request = expect(api.getHistory('AAPL', '1D', controller.signal)).rejects.toMatchObject({
      code: 'ABORTED',
    });
    controller.abort();
    await request;
  });
});

function pendingUntilAborted(_url: unknown, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => {
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });
}
