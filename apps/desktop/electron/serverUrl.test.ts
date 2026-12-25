import { describe, expect, it } from 'vitest';
import { parseServerUrl } from './serverUrl';

describe('parseServerUrl', () => {
  it('accepts an address on this computer and drops any path', () => {
    expect(parseServerUrl('http://127.0.0.1:5000')).toBe('http://127.0.0.1:5000');
    expect(parseServerUrl(' http://localhost:4100/api ')).toBe('http://localhost:4100');
  });

  it.each([
    undefined,
    '',
    '  ',
    'nonsense',
    'https://example.com',
    'http://192.168.1.5:4100',
    'file:///C:/x',
  ])('falls back to the default for %s', (value) => {
    expect(parseServerUrl(value)).toBeNull();
  });
});
