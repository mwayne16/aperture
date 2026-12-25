import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_DOCUMENT_URL, rendererFile } from './rendererFiles';

const FOLDER = resolve('out/renderer');

describe('rendererFile', () => {
  it('finds the document and its assets inside the renderer folder', () => {
    expect(rendererFile(APP_DOCUMENT_URL, FOLDER)).toBe(resolve(FOLDER, 'index.html'));
    expect(rendererFile('app://aperture/assets/index-a%20b.js', FOLDER)).toBe(
      resolve(FOLDER, 'assets/index-a b.js'),
    );
  });

  it.each([
    'app://aperture/',
    'app://aperture/..%2F..%2Fpackage.json',
    'app://aperture/..%5C..%5Cpackage.json',
    'app://aperture/%2e%2e/%2e%2e%2f%2e%2e%2fsecret',
    'app://aperture/%E0%A4%A',
    'app://other/index.html',
    'not a url',
  ])('never leaves the folder for %s', (url) => {
    expect(rendererFile(url, FOLDER)).toBeNull();
  });
});
