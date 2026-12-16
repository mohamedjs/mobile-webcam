// An iPhone on a cable, for CI: Apple's USB service with one phone that runs
// the Webcamo app.
// Usage: node packaging/ci/fake-iphone.mjs [port]   (27015 is Apple's on Windows)
import net from 'node:net';
import { decodePlist, encodePlist } from '../../server/dist/kernel/apple/plist.js';
import { app, describe, frameCount } from './fake-phone-app.mjs';

describe({ model: 'iPhone14,5', ios: '26.1', name: 'CI iPhone', platform: 'ios' });

const VALUES = { DeviceName: 'CI iPhone', ProductType: 'iPhone14,5', ProductVersion: '26.1' };
function lockdown(s) {
  s.on('data', (d) => {
    const { Key } = decodePlist(d.subarray(4));
    const body = encodePlist({ Request: 'GetValue', Value: VALUES[Key] });
    const n = Buffer.alloc(4);
    n.writeUInt32BE(body.length);
    s.write(Buffer.concat([n, body]));
  });
}

const muxer = net.createServer((s) => {
  s.on('error', () => {});
  s.once('data', (d) => {
    const msg = decodePlist(d.subarray(16));
    const port = ((msg.PortNumber & 0xff) << 8) | (msg.PortNumber >> 8);
    const ok = port === 8080 || port === 62078;
    const body = encodePlist(msg.MessageType === 'ListDevices'
      ? { DeviceList: [{ DeviceID: 1, MessageType: 'Attached', Properties: { ConnectionType: 'USB', DeviceID: 1, SerialNumber: 'CI-IPHONE' } }] }
      : { MessageType: 'Result', Number: ok ? 0 : 3 });
    const h = Buffer.alloc(16);
    [16 + body.length, 1, 8, 1].forEach((v, i) => h.writeUInt32LE(v, i * 4));
    s.write(Buffer.concat([h, body]));
    if (msg.MessageType !== 'Connect' || !ok) return;
    if (port === 8080) app.emit('connection', s);
    else lockdown(s);
  });
});
const port = Number(process.argv[2]) || 27015;
muxer.listen(port, '127.0.0.1', () => console.log(`fake iPhone on ${port}, ${frameCount} frames`));
