// The iPhone connection used on Windows and macOS, against a fake Apple service.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { decodePlist, encodePlist, type Plist } from '../../dist/kernel/apple/plist.js';
import { UsbmuxAdapter } from '../../dist/modules/discovery/infrastructure/UsbmuxAdapter.js';
import { UsbmuxTunnel } from '../../dist/modules/tunnel/infrastructure/UsbmuxTunnel.js';
import { createLogger } from '../../dist/kernel/logging/logger.js';

const VALUES: Record<string, string> = { DeviceName: 'Mona’s <iPhone> & co', ProductType: 'iPhone14,5', ProductVersion: '26.1' };
type Dict = { [k: string]: Plist };

/** usbmuxd: one USB phone and one on Wi-Fi; port 8080 echoes, 62078 is lockdownd. */
const muxer = net.createServer((s) => {
  let mode: 'mux' | 'echo' | 'lockdown' = 'mux';
  let box = Buffer.alloc(0);
  s.on('error', () => {});
  s.on('data', (d) => {
    if (mode === 'echo') { s.write(d); return; }
    box = Buffer.concat([box, d]);
    for (;;) {
      const head = mode === 'mux' ? 16 : 4;
      if (box.length < head) return;
      const total = mode === 'mux' ? box.readUInt32LE(0) : 4 + box.readUInt32BE(0);
      if (box.length < total) return;
      const msg = decodePlist(box.subarray(head, total)) as Dict;
      box = box.subarray(total);
      if (mode === 'lockdown') {
        const body = encodePlist({ Request: 'GetValue', Value: VALUES[String(msg.Key)]! });
        const n = Buffer.alloc(4);
        n.writeUInt32BE(body.length);
        s.write(n.subarray(0, 1)); // split on purpose
        setImmediate(() => s.write(Buffer.concat([n.subarray(1), body])));
        continue;
      }
      const port = Number(msg.PortNumber);
      const real = ((port & 0xff) << 8) | (port >> 8);
      const ok = msg.DeviceID === 7 && [8080, 62078].includes(real);
      const body = encodePlist(msg.MessageType === 'ListDevices'
        ? { DeviceList: [
          { DeviceID: 3, MessageType: 'Attached', Properties: { ConnectionType: 'Network', DeviceID: 3, SerialNumber: 'WIFI' } },
          { DeviceID: 7, MessageType: 'Attached', Properties: { ConnectionType: 'USB', DeviceID: 7, SerialNumber: 'UDID-7' } },
        ] }
        : { MessageType: 'Result', Number: ok ? 0 : 3 });
      const h = Buffer.alloc(16);
      [16 + body.length, 1, 8, 1].forEach((v, i) => h.writeUInt32LE(v, i * 4));
      // The phone's first bytes may come glued to the answer.
      s.write(Buffer.concat([h, body, ...(ok && real === 8080 ? [Buffer.from('hello ')] : [])]));
      if (ok) mode = real === 8080 ? 'echo' : 'lockdown';
    }
  });
});

before(async () => {
  muxer.listen(0, '127.0.0.1');
  await once(muxer, 'listening');
  process.env.WEBCAMO_USBMUX = `127.0.0.1:${(muxer.address() as net.AddressInfo).port}`;
});
after(() => { muxer.close(); });

test('plist survives a round trip', () => {
  const v = { a: 'x < & >', n: 5, t: true, f: false, list: ['1', {}, []], empty: '' };
  assert.deepEqual(JSON.parse(JSON.stringify(decodePlist(encodePlist(v)))), v);
});

test('finds the phone on the cable and reads its name', async () => {
  const adapter = new UsbmuxAdapter();
  assert.deepEqual(await adapter.list(), ['UDID-7']);
  assert.equal(adapter.serviceMissing, false);
  assert.deepEqual(await adapter.describe('UDID-7'), {
    udid: 'UDID-7', name: VALUES.DeviceName, model: 'iPhone14,5', ios: '26.1', osVersion: '26.1', platform: 'ios',
  });
});

test('the tunnel carries data both ways and closes with the phone app', async () => {
  const tunnel = new UsbmuxTunnel(createLogger({ level: 'silent', pretty: false }));
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as net.AddressInfo;
  await new Promise((r) => probe.close(r));

  await tunnel.open(port, 8080, 'UDID-7');
  const s = net.connect(port, '127.0.0.1');
  const big = Buffer.alloc(300_000, 'z');
  s.write(big);
  let got = Buffer.alloc(0);
  for await (const d of s) { got = Buffer.concat([got, d as Buffer]); if (got.length >= big.length + 6) break; }
  assert.equal(got.subarray(0, 6).toString(), 'hello ');
  assert.ok(got.subarray(6).equals(big));
  await tunnel.close();

  await tunnel.open(port, 9999, 'UDID-7');
  const refused = net.connect(port, '127.0.0.1');
  refused.on('error', () => {});
  await once(refused, 'close');
  await tunnel.close();
});

test('tells when Apple’s USB service is not installed', async () => {
  const keep = process.env.WEBCAMO_USBMUX;
  process.env.WEBCAMO_USBMUX = '127.0.0.1:1';
  const adapter = new UsbmuxAdapter();
  assert.deepEqual(await adapter.list(), []);
  assert.equal(adapter.serviceMissing, true);
  process.env.WEBCAMO_USBMUX = keep;
});
