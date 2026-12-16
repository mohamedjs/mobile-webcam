// An iPhone on a cable, for CI: Apple's USB service with one phone that runs
// the Webcamo app and sends a recorded H.264 stream, one frame per fragment.
// Usage: node packaging/ci/fake-iphone.mjs [port]   (27015 is Apple's on Windows)
import { readFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { decodePlist, encodePlist } from '../../server/dist/kernel/apple/plist.js';
import { DEFAULT_SETTINGS, PROTOCOL_VERSION } from '../../packages/shared/dist/index.js';

const clip = readFileSync(new URL('./assets/phone-720p30.mp4', import.meta.url));
const frames = [];
let init = null;
for (let at = 0, start = 0; at < clip.length;) {
  const size = clip.readUInt32BE(at);
  const type = clip.toString('latin1', at + 4, at + 8);
  if (type === 'moof' && !init) { init = clip.subarray(0, at); start = at; }
  at += size;
  if (type === 'mdat') { frames.push(clip.subarray(start, at)); start = at; }
}

let settings = { ...DEFAULT_SETTINGS, resolution: { width: 1280, height: 720 }, fps: 30 };
const app = http.createServer(async (req, res) => {
  const json = (body) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  switch (`${req.method} ${req.url}`) {
    case 'GET /health': return json({
      ok: true, app: 'webcamo', version: '1.0.0', protocol: PROTOCOL_VERSION, streaming: true, battery: 1, thermalState: 'nominal',
      device: { model: 'iPhone14,5', ios: '26.1', name: 'CI iPhone', platform: 'ios' },
    });
    case 'GET /capabilities': return json({
      lenses: [{ id: 'back-wide', label: 'Wide', position: 'back', minZoom: 1, maxZoom: 5 }],
      resolutions: [{ width: 1280, height: 720, maxFps: 60 }],
      cinematic: { supported: false, tier: 0, resolutions: [], maxFps: 30, minAperture: 2, maxAperture: 16 },
      stabilization: ['off'], hdr: false,
    });
    case 'GET /settings': return json(settings);
    case 'PATCH /settings': {
      let body = '';
      for await (const c of req) body += c;
      settings = { ...settings, ...JSON.parse(body) };
      return json(settings);
    }
    case 'GET /telemetry': return json({
      fps: 30, bitrate: 1e6, droppedFrames: 0, droppedSegments: 0, thermalState: 'nominal', battery: 1, clients: 1,
    });
    case 'GET /stream.mp4': {
      console.log('stream requested');
      const s = req.socket;
      s.setNoDelay(true);
      s.write('HTTP/1.1 200 OK\r\nContent-Type: video/mp4\r\nConnection: close\r\n\r\n');
      s.write(init);
      const t0 = performance.now();
      let n = 0;
      const timer = setInterval(() => {
        while (n < ((performance.now() - t0) * 30) / 1000) {
          if (n >= frames.length) { s.destroy(); return; } // the app reconnects
          s.write(frames[n++]);
        }
      }, 5);
      s.on('close', () => clearInterval(timer));
      s.on('error', () => {});
      return undefined;
    }
    default: res.writeHead(404); return res.end();
  }
});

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
muxer.listen(port, '127.0.0.1', () => console.log(`fake iPhone on ${port}, ${frames.length} frames`));
