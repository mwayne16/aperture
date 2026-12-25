/** Why the server couldn't listen on its address, and what to do about it. */
export function describeListenError(error: unknown, host: string, port: number): string {
  const { code, message } = error as NodeJS.ErrnoException;
  if (code === 'EADDRINUSE') {
    return (
      `Port ${String(port)} is already in use, probably by another copy of this server. Stop that one (in Docker: ` +
      'docker compose stop server), or set SERVER_PORT in .env to a free port.'
    );
  }
  // ** Windows reserves blocks of ports for Hyper-V and Docker, and refuses them even when nothing uses them.
  if (code === 'EACCES') {
    return `Port ${String(port)} is reserved by the operating system. Set SERVER_PORT in .env to another port.`;
  }
  return `Could not listen on ${host}:${String(port)}: ${message}`;
}
