import { expect, it } from 'vitest';
import { describeListenError } from './listenErrors.js';

const failure = (code: string) => Object.assign(new Error(`listen ${code}: 127.0.0.1:4100`), { code });

it('says what to do about a port that is taken or reserved', () => {
  expect(describeListenError(failure('EADDRINUSE'), '127.0.0.1', 4100)).toBe(
    'Port 4100 is already in use, probably by another copy of this server. Stop that one (in Docker: docker ' +
      'compose stop server), or set SERVER_PORT in .env to a free port.',
  );
  expect(describeListenError(failure('EACCES'), '127.0.0.1', 4100)).toBe(
    'Port 4100 is reserved by the operating system. Set SERVER_PORT in .env to another port.',
  );
});

it('names the address for anything else', () => {
  expect(describeListenError(failure('EADDRNOTAVAIL'), '10.9.9.9', 4100)).toBe(
    'Could not listen on 10.9.9.9:4100: listen EADDRNOTAVAIL: 127.0.0.1:4100',
  );
});
