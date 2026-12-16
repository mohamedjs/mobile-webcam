import net from 'node:net';
import type { Logger } from '../../../kernel/logging/logger.js';
import { previewFrame } from '../domain/previewFrame.js';
import { standbyFrame } from '../domain/standbyFrame.js';

const HELLO = 0x31464357; // "WCF1"
const FRAME = 0x52464357; // "WCFR"
const HELLO_BYTES = 16;
const HEADER_BYTES = 32;
const MAX_CLIENTS = 16;
/** A connection that does not introduce itself is not a camera. */
const HELLO_TIMEOUT_MS = 2000;

export interface FrameFormat {
  width: number;
  height: number;
  fps: number;
}

/** A frame buffer, reused once nobody is sending it any more. */
interface Frame {
  header: Buffer;
  data: Buffer;
  users: number;
}

interface Client {
  socket: net.Socket;
  format: FrameFormat | null;
  sending: boolean;
  waiting: Frame | null;
}

/**
 * Raw NV12 frames for the camera driver on Windows and macOS, over loopback TCP.
 * Wire format and reasons: docs/design/106-frame-feed.md. The reader is
 * native/framefeed.
 */
export class FrameFeed {
  readonly #log: Logger;
  #server: net.Server | null = null;
  #port = 0;
  readonly #clients = new Set<Client>();
  readonly #previews = new Set<() => void>();

  #format: FrameFormat = { width: 1280, height: 720, fps: 30 };
  #current: Frame | null = null;
  #filling: Frame | null = null;
  #filled = 0;
  #pool: Frame[] = [];
  #sequence = 0;
  #live = false;

  constructor(deps: { log: Logger }) {
    this.#log = deps.log.child({ component: 'frame-feed' });
    this.standby(this.#format);
  }

  get port(): number { return this.#port; }
  /** Complete frames received from ffmpeg and standby pictures, ever. */
  get frames(): number { return this.#sequence; }

  /** What a program using the camera negotiated, or null when nobody is. */
  get consumer(): FrameFormat | null {
    let last: FrameFormat | null = null;
    for (const c of this.#clients) if (c.format) last = c.format;
    return last;
  }

  async start(port: number): Promise<void> {
    if (this.#server) return;
    const server = net.createServer((s) => this.#accept(s));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject);
        server.on('error', (err) => this.#log.error({ err }, 'frame feed error'));
        resolve();
      });
    });
    this.#server = server;
    this.#port = (server.address() as net.AddressInfo).port;
    this.#log.info({ port: this.#port }, 'frame feed listening');
  }

  async stop(): Promise<void> {
    for (const c of this.#clients) c.socket.destroy();
    const server = this.#server;
    this.#server = null;
    if (server) await new Promise<void>((r) => server.close(() => r()));
  }

  /** Calls back after every new frame; `previewFrame` then gives a small copy. */
  onFrame(listener: () => void): () => void {
    this.#previews.add(listener);
    return () => this.#previews.delete(listener);
  }

  previewFrame(): Buffer {
    const { header, data } = this.#current!;
    return previewFrame(data, header.readUInt32LE(8), header.readUInt32LE(12), header.readUInt32LE(20) === 1);
  }

  /** A new ffmpeg run starts: frames of this size follow. */
  begin(format: FrameFormat): void {
    this.#format = { ...format };
    this.#filling = null;
    this.#filled = 0;
    this.#live = true;
  }

  /** Bytes from ffmpeg's stdout; frames may be split anywhere. */
  push(chunk: Buffer): void {
    if (!this.#live) return; // the tail of a run that was already replaced
    let at = 0;
    while (at < chunk.length) {
      this.#filling ??= this.#take((this.#format.width * this.#format.height * 3) / 2);
      const { data } = this.#filling;
      const n = chunk.copy(data, this.#filled, at);
      at += n;
      this.#filled += n;
      if (this.#filled === data.length) {
        const frame = this.#filling;
        this.#filling = null;
        this.#filled = 0;
        this.#publish(frame, false);
      }
    }
  }

  /** No picture from the phone: show the standby card instead of a frozen face. */
  standby(size: { width: number; height: number }): void {
    this.#live = false;
    this.#filling = null;
    this.#filled = 0;
    this.#format = { width: size.width, height: size.height, fps: this.#format.fps };
    this.#publish({ header: Buffer.alloc(HEADER_BYTES), data: standbyFrame(size.width, size.height), users: 0 }, true);
  }

  #take(bytes: number): Frame {
    const i = this.#pool.findIndex((f) => f.data.length === bytes);
    if (i >= 0) return this.#pool.splice(i, 1)[0]!;
    this.#pool = []; // another size: the old buffers are of no use
    return { header: Buffer.alloc(HEADER_BYTES), data: Buffer.allocUnsafeSlow(bytes), users: 0 };
  }

  #release(frame: Frame): void {
    frame.users -= 1;
    if (frame.users === 0 && frame.data.length === (this.#format.width * this.#format.height * 3) / 2 && this.#pool.length < 4) {
      this.#pool.push(frame);
    }
  }

  #publish(frame: Frame, standby: boolean): void {
    this.#sequence += 1;
    const { width, height, fps } = this.#format;
    [FRAME, HEADER_BYTES, width, height, fps, standby ? 1 : 0, frame.data.length, this.#sequence >>> 0]
      .forEach((v, i) => frame.header.writeUInt32LE(v, i * 4));

    frame.users += 1;
    const old = this.#current;
    this.#current = frame;
    if (old) this.#release(old);
    for (const c of this.#clients) this.#offer(c, frame);
    for (const listener of this.#previews) listener();
  }

  #offer(client: Client, frame: Frame): void {
    frame.users += 1;
    if (client.sending) {
      // Slow reader: it gets the newest frame next, never a queue of old ones.
      if (client.waiting) this.#release(client.waiting);
      client.waiting = frame;
      return;
    }
    client.sending = true;
    client.socket.cork();
    client.socket.write(frame.header);
    client.socket.write(frame.data, () => {
      this.#release(frame);
      client.sending = false;
      const next = client.waiting;
      client.waiting = null;
      if (!next) return;
      if (!client.socket.destroyed) this.#offer(client, next);
      this.#release(next);
    });
    client.socket.uncork();
  }

  #accept(socket: net.Socket): void {
    socket.setNoDelay(true);
    let client: Client | null = null;
    let inbox = Buffer.alloc(0);
    const timer = setTimeout(() => { if (!client) socket.destroy(); }, HELLO_TIMEOUT_MS);

    socket.on('data', (chunk) => {
      inbox = Buffer.concat([inbox, chunk]);
      while (inbox.length >= HELLO_BYTES) {
        const [magic, width, height, fps] = [0, 4, 8, 12].map((o) => inbox.readUInt32LE(o)) as [number, number, number, number];
        inbox = inbox.subarray(HELLO_BYTES);
        if (magic !== HELLO || this.#clients.size >= MAX_CLIENTS) { socket.destroy(); return; }
        const format = width && height ? { width, height, fps } : null;
        if (client) {
          client.format = format;
        } else {
          client = { socket, format, sending: false, waiting: null };
          this.#clients.add(client);
          if (this.#current) this.#offer(client, this.#current);
        }
        if (format) this.#log.info({ format }, 'a program is using the camera');
      }
    });
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      clearTimeout(timer);
      if (!client) return;
      this.#clients.delete(client);
      if (client.waiting) this.#release(client.waiting);
      client.waiting = null;
    });
  }
}
