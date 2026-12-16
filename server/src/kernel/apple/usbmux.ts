import net from 'node:net';
import { once } from 'node:events';
import { decodePlist, encodePlist, type Plist } from './plist.js';

/**
 * Talks to the iPhone over USB through the service that ships with the system:
 * built into macOS; part of Apple's "Apple Devices" or iTunes on Windows. With
 * this, neither needs libimobiledevice (docs/design/106-frame-feed.md).
 */

const TIMEOUT_MS = 3000;
const LOCKDOWN_PORT = 62078;
const HEADER_BYTES = 16;
const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;

type Dict = { [key: string]: Plist };

export interface MuxDevice {
  id: number;
  udid: string;
}

/** The USB service itself is not there (Windows without Apple's software). */
export class MuxUnavailable extends Error {}

function address(): net.NetConnectOpts {
  const custom = process.env.WEBCAMO_USBMUX; // tests: host:port
  if (custom) {
    const [host, port] = custom.split(':');
    return { host: host!, port: Number(port) };
  }
  return process.platform === 'win32' ? { host: '127.0.0.1', port: 27015 } : { path: '/var/run/usbmuxd' };
}

async function open(): Promise<net.Socket> {
  const socket = net.connect(address());
  try {
    await once(socket, 'connect', { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (cause) {
    socket.destroy();
    throw new MuxUnavailable('Apple USB service is not running', { cause });
  }
  return socket;
}

/** Exactly n bytes; whatever follows goes back into the socket. */
function read(socket: net.Socket, n: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let got = Buffer.alloc(0);
    const finish = (err: Error | null) => {
      clearTimeout(timer);
      socket.off('data', onData).off('close', onClose).off('error', onError);
      socket.pause();
      if (err) { reject(err); return; }
      if (got.length > n) socket.unshift(got.subarray(n));
      resolve(got.subarray(0, n));
    };
    const onData = (d: Buffer) => {
      got = Buffer.concat([got, d]);
      if (got.length >= n) finish(null);
    };
    const onClose = () => finish(new Error('connection closed by the Apple USB service'));
    const onError = (e: Error) => finish(e);
    const timer = setTimeout(() => finish(new Error('the Apple USB service does not answer')), TIMEOUT_MS);
    socket.on('data', onData).on('close', onClose).on('error', onError);
    socket.resume();
  });
}

async function request(socket: net.Socket, message: Dict): Promise<Dict> {
  const body = encodePlist({ ClientVersionString: 'webcamo', ProgName: 'webcamo', kLibUSBMuxVersion: 3, ...message });
  const header = Buffer.alloc(HEADER_BYTES);
  [HEADER_BYTES + body.length, 1, 8, 1].forEach((v, i) => header.writeUInt32LE(v, i * 4));
  socket.write(Buffer.concat([header, body]));
  const length = (await read(socket, HEADER_BYTES)).readUInt32LE(0) - HEADER_BYTES;
  if (length <= 0 || length > MAX_MESSAGE_BYTES) throw new Error('bad answer from the Apple USB service');
  return decodePlist(await read(socket, length)) as Dict;
}

/** iPhones on a cable. Those paired over Wi-Fi are left out. */
export async function listDevices(): Promise<MuxDevice[]> {
  const socket = await open();
  try {
    const { DeviceList } = await request(socket, { MessageType: 'ListDevices' });
    return (Array.isArray(DeviceList) ? (DeviceList as Dict[]) : [])
      .map((d) => d.Properties as Dict)
      .filter((p) => p?.ConnectionType === 'USB')
      .map((p) => ({ id: Number(p.DeviceID), udid: String(p.SerialNumber) }));
  } finally {
    socket.destroy();
  }
}

/** A plain TCP-like connection to a port on the phone. */
export async function connectDevice(id: number, port: number): Promise<net.Socket> {
  const socket = await open();
  try {
    const answer = await request(socket, {
      MessageType: 'Connect',
      DeviceID: id,
      PortNumber: ((port & 0xff) << 8) | (port >> 8), // network byte order
    });
    if (answer.Number !== 0) throw new Error(`the phone refused port ${port} (${String(answer.Number)})`);
    socket.setNoDelay(true);
    return socket;
  } catch (e) {
    socket.destroy();
    throw e;
  }
}

/** Name, model and iOS version: readable without pairing. */
export async function deviceInfo(id: number, keys: string[]): Promise<Record<string, string>> {
  const socket = await connectDevice(id, LOCKDOWN_PORT);
  const info: Record<string, string> = {};
  try {
    for (const key of keys) {
      const body = encodePlist({ Label: 'webcamo', Request: 'GetValue', Key: key });
      const size = Buffer.alloc(4);
      size.writeUInt32BE(body.length);
      socket.write(Buffer.concat([size, body]));
      const length = (await read(socket, 4)).readUInt32BE(0);
      if (length > MAX_MESSAGE_BYTES) throw new Error('bad answer from the phone');
      const { Value } = decodePlist(await read(socket, length)) as Dict;
      if (typeof Value === 'string') info[key] = Value;
    }
  } finally {
    socket.destroy();
  }
  return info;
}
