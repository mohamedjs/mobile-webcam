import net from 'node:net';
import { connectDevice, listDevices } from '../../../kernel/apple/usbmux.js';
import type { Logger } from '../../../kernel/logging/logger.js';

/** What iproxy does on Linux: a local port that leads to a port on the iPhone. */
export class UsbmuxTunnel {
  readonly #log: Logger;
  #server: net.Server | null = null;
  #sockets = new Set<net.Socket>();

  constructor(log: Logger) {
    this.#log = log.child({ adapter: 'usbmux-tunnel' });
  }

  get isOpen(): boolean { return this.#server !== null; }

  async open(localPort: number, devicePort: number, udid: string | undefined): Promise<void> {
    if (this.#server) return;
    const server = net.createServer({ pauseOnConnect: true }, (local) => void this.#join(local, devicePort, udid));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(localPort, '127.0.0.1', () => { server.off('error', reject); resolve(); });
    });
    server.on('error', (err) => this.#log.error({ err }, 'tunnel error'));
    this.#server = server;
    this.#log.info({ localPort, devicePort }, 'USB tunnel open');
  }

  async #join(local: net.Socket, devicePort: number, udid: string | undefined): Promise<void> {
    local.setNoDelay(true);
    local.on('error', () => {});
    this.#track(local);
    try {
      // Looked up every time: the id changes when the cable is plugged in again.
      const devices = await listDevices();
      const device = udid ? devices.find((d) => d.udid === udid) : devices[0];
      if (!device) throw new Error('the iPhone is not connected');
      const phone = await connectDevice(device.id, devicePort);
      this.#track(phone);
      phone.on('error', () => {});
      phone.on('close', () => local.destroy());
      local.on('close', () => phone.destroy());
      if (local.destroyed || !this.#server) { phone.destroy(); return; }
      local.pipe(phone);
      phone.pipe(local);
    } catch (err) {
      this.#log.debug({ err }, 'could not reach the app on the iPhone');
      local.destroy();
    }
  }

  #track(socket: net.Socket): void {
    this.#sockets.add(socket);
    socket.on('close', () => this.#sockets.delete(socket));
  }

  async close(): Promise<void> {
    const server = this.#server;
    this.#server = null;
    for (const s of this.#sockets) s.destroy();
    if (server) await new Promise<void>((r) => server.close(() => r()));
  }
}
