// An Android phone on a cable, for CI: speaks adb's own protocol, so the real
// adb finds it (it looks for emulators on port 5555) and forwards a port to the
// Webcamo app. Start it before adb's server. Usage: node fake-android.mjs
import net from 'node:net';
import { app, describe, frameCount } from './fake-phone-app.mjs';

describe({ model: 'CI Android', ios: 'Android 16', name: 'CI Android', platform: 'android', osVersion: '16' });
const PROPS = { 'ro.product.model': 'CI Android', 'ro.build.version.release': '16' };
const VERSION = 0x01000001;
const MAX_DATA = 256 * 1024;
const code = (s) => Buffer.from(s, 'latin1').readUInt32LE(0);
const [CNXN, OPEN, OKAY, WRTE, CLSE] = ['CNXN', 'OPEN', 'OKAY', 'WRTE', 'CLSE'].map(code);

// "Phone ports": the app behind a real socket, so streams behave as on a phone.
const phone = net.createServer((s) => app.emit('connection', s));
await new Promise((r) => phone.listen(0, '127.0.0.1', r));

const adbd = net.createServer((host) => {
  const streams = new Map();
  let nextId = 1;
  let box = Buffer.alloc(0);
  host.setNoDelay(true);
  host.on('error', () => {});
  host.on('close', () => { for (const s of streams.values()) s.local?.destroy(); });

  const send = (cmd, a, b, data = Buffer.alloc(0)) => {
    const h = Buffer.alloc(24);
    let sum = 0;
    for (const x of data) sum = (sum + x) >>> 0;
    [cmd, a, b, data.length, sum, (cmd ^ 0xffffffff) >>> 0].forEach((v, i) => h.writeUInt32LE(v, i * 4));
    host.write(Buffer.concat([h, data]));
  };
  // One write at a time per stream: the next one waits for the other side's OKAY.
  const flush = (s) => {
    if (s.busy || s.closed) return;
    if (s.queue.length === 0) {
      if (s.ended) { s.closed = true; send(CLSE, s.id, s.peer); streams.delete(s.id); }
      return;
    }
    const all = Buffer.concat(s.queue);
    s.queue = all.length > MAX_DATA ? [all.subarray(MAX_DATA)] : [];
    s.busy = true;
    send(WRTE, s.id, s.peer, all.subarray(0, MAX_DATA));
  };

  const handle = (cmd, a, b, data) => {
    if (cmd === CNXN) {
      send(CNXN, VERSION, MAX_DATA, Buffer.from('device::ro.product.name=ci;ro.product.model=CI;ro.product.device=ci;features=\0'));
    } else if (cmd === OPEN) {
      const service = data.toString().replace(/\0$/, '');
      const s = { id: nextId++, peer: a, queue: [], busy: false, ended: false, closed: false, local: null };
      const prop = /^shell:.*getprop (\S+)/.exec(service);
      if (prop) {
        streams.set(s.id, s);
        send(OKAY, s.id, a);
        s.queue.push(Buffer.from(`${PROPS[prop[1]] ?? ''}\n`));
        s.ended = true;
        flush(s);
      } else if (service === 'tcp:8080') {
        s.local = net.connect(phone.address().port, '127.0.0.1');
        streams.set(s.id, s);
        s.local.on('connect', () => send(OKAY, s.id, a));
        s.local.on('data', (d) => { s.queue.push(d); flush(s); });
        s.local.on('error', () => {});
        s.local.on('close', () => { s.ended = true; flush(s); });
      } else {
        send(CLSE, 0, a);
      }
    } else if (cmd === OKAY) {
      const s = streams.get(b);
      if (s) { s.busy = false; flush(s); }
    } else if (cmd === WRTE) {
      const s = streams.get(b);
      if (!s) { send(CLSE, 0, a); return; }
      s.local?.write(data);
      send(OKAY, s.id, a);
    } else if (cmd === CLSE) {
      const s = streams.get(b);
      if (s) { s.closed = true; s.local?.destroy(); streams.delete(b); }
    }
  };
  host.on('data', (d) => {
    box = Buffer.concat([box, d]);
    while (box.length >= 24) {
      const n = 24 + box.readUInt32LE(12);
      if (box.length < n) return;
      const m = box.subarray(0, n);
      box = box.subarray(n);
      handle(m.readUInt32LE(0), m.readUInt32LE(4), m.readUInt32LE(8), m.subarray(24));
    }
  });
});
adbd.listen(5555, '127.0.0.1', () => console.log(`fake Android phone, ${frameCount} frames`));
