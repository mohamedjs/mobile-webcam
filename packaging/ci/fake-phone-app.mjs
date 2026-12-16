// The Webcamo phone app, for CI: its HTTP interface and a recorded H.264 stream,
// one frame per fragment. fake-iphone.mjs and fake-android.mjs put it on a cable.
import { readFileSync } from 'node:fs';
import http from 'node:http';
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
export const frameCount = frames.length;

let device = {};
export const describe = (d) => { device = d; };

export const app = http.createServer(async (req, res) => {
  const json = (body) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  switch (`${req.method} ${req.url}`) {
    case 'GET /health': return json({
      ok: true, app: 'webcamo', version: '1.0.0', protocol: PROTOCOL_VERSION, streaming: true, battery: 1, thermalState: 'nominal',
      device,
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
