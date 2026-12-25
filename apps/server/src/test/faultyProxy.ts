import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';

interface Link {
  client: Socket;
  upstream: Socket;
}

/**
 * A TCP proxy in front of a real service that tests can break on purpose: `cut` drops every connection and
 * refuses new ones, `freeze` keeps them open but lets nothing through, and `restore` ends either.
 */
export class FaultyProxy {
  private readonly target: URL;
  private readonly links = new Set<Link>();
  private server: Server | null = null;
  private frozen = false;
  private port = 0;

  private constructor(target: URL) {
    this.target = target;
  }

  /** Starts a proxy for the service at `targetUrl`. */
  static async start(targetUrl: string): Promise<FaultyProxy> {
    const proxy = new FaultyProxy(new URL(targetUrl));
    await proxy.listen();
    return proxy;
  }

  /** The service's URL, through the proxy. */
  get url(): string {
    const url = new URL(this.target);
    url.hostname = '127.0.0.1';
    url.port = String(this.port);
    return url.href;
  }

  async cut(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (server === null) return;
    for (const { client } of this.links) client.destroy();
    await new Promise((resolve) => server.close(resolve));
  }

  freeze(): void {
    this.frozen = true;
    for (const link of this.links) this.hold(link);
  }

  async restore(): Promise<void> {
    if (this.server === null) await this.listen();
    if (!this.frozen) return;
    this.frozen = false;
    for (const link of this.links) this.pass(link);
  }

  private async listen(): Promise<void> {
    const server = createServer((client) => {
      const upstream = connect(Number(this.target.port), this.target.hostname);
      const link = { client, upstream };
      this.links.add(link);
      const end = () => {
        this.links.delete(link);
        client.destroy();
        upstream.destroy();
      };
      for (const socket of [client, upstream]) socket.on('error', end).on('close', end);
      if (!this.frozen) this.pass(link);
    });
    await new Promise<void>((resolve) => server.listen(this.port, '127.0.0.1', resolve));
    this.port = (server.address() as AddressInfo).port;
    this.server = server;
  }

  private pass({ client, upstream }: Link): void {
    client.pipe(upstream);
    upstream.pipe(client);
  }

  private hold({ client, upstream }: Link): void {
    client.unpipe(upstream);
    upstream.unpipe(client);
    client.pause();
    upstream.pause();
  }
}
