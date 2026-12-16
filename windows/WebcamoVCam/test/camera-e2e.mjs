// End to end on a real Windows: the daemon's own code feeds the camera, and a
// program opens it the way a call does. Needs the driver registered and
// `npm run build` done. Usage: node windows/WebcamoVCam/test/camera-e2e.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventBus } from '../../../server/dist/kernel/events/EventBus.js';
import { createLogger } from '../../../server/dist/kernel/logging/logger.js';
import { DEFAULT_CONFIG } from '../../../server/dist/modules/config/index.js';
import { VideoDeviceModule } from '../../../server/dist/modules/video-device/index.js';
import { findVcamCtl } from '../../../server/dist/modules/video-device/infrastructure/WindowsCamera.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = createLogger({ level: 'info', pretty: false });
const bus = new EventBus(log);
bus.on('pipeline.error', (e) => console.error('reported to the user:', e.message));
const video = new VideoDeviceModule({ log, bus, config: DEFAULT_CONFIG });

function probe(mode, frames) {
  return new Promise((resolve) => {
    const p = spawn(findVcamCtl(), ['--probe', mode, String(frames)]);
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => { out += 'TIMEOUT'; p.kill(); }, 40_000);
    p.on('close', (code) => {
      clearTimeout(timer);
      const list = [...out.matchAll(/^frame (\d+) ms=([\d.]+) age=([-\d.]+) size=(\d+)x(\d+) bytes=(\d+) topLeft=(\d+) center=(\d+) u=(\d+) v=(\d+)/gm)]
        .map((m) => m.slice(1).map(Number))
        .map(([n, ms, age, w, h, bytes, topLeft, center, u, v]) => ({ n, ms, age, w, h, bytes, topLeft, center, u, v }));
      const rate = Number(/rate=([\d.]+)/.exec(out)?.[1]);
      console.log(`--- probe ${mode}: exit ${code}, ${list.length} frames, ${rate} fps`);
      console.log(out.split(/\r?\n/).filter((l, i, a) => !l.startsWith('frame') || i > a.length - 6).join('\n'));
      resolve({ code, frames: list, rate });
    });
  });
}

/** Flat pictures, each with its own brightness and a fixed colour. */
function play(width, height, fps, u, v) {
  const luma = width * height;
  const pictures = Array.from({ length: 8 }, (_, i) => {
    const b = Buffer.alloc((luma * 3) / 2, 60 + i * 20);
    for (let k = luma; k < b.length; k += 2) { b[k] = u; b[k + 1] = v; }
    return b;
  });
  video.feed.begin({ width, height, fps });
  const start = performance.now();
  let n = 0;
  const t = setInterval(() => {
    while (((performance.now() - start) * fps) / 1000 > n) video.feed.push(pictures[n++ % 8]);
  }, 2);
  return () => clearInterval(t);
}

let code = 1;
try {
  await video.ensure();
  for (let i = 0; i < 100 && !(await video.exists()); i++) await sleep(200);
  assert.ok(await video.exists(), 'the camera was not created');

  const idle = await probe('1280x720@30', 10);
  assert.equal(idle.code, 0);
  assert.equal(idle.frames.at(-1).topLeft, 28, 'standby card when there is no phone');

  let stop = play(1920, 1080, 30, 90, 160);
  for (const [mode, fps] of [['1920x1080@30', 30], ['1280x720@30', 30]]) {
    const r = await probe(mode, 90);
    assert.equal(r.code, 0);
    const last = r.frames.slice(-60);
    assert.ok(last.every((f) => f.topLeft === f.center && f.u === 90 && f.v === 160), `${mode}: whole frames, right colour`);
    assert.ok(new Set(last.map((f) => f.center)).size >= 6, `${mode}: the picture moves`);
    assert.ok(Math.abs(r.rate - fps) < 3, `${mode}: ${r.rate} fps`);
  }

  const open = probe('1920x1080@30', 180);
  await sleep(2500);
  stop();
  stop = play(1280, 720, 60, 170, 80);
  const changed = await open;
  assert.equal(changed.code, 0, 'a size change must not end the call');
  assert.ok(changed.frames.some((f) => f.u === 90) && changed.frames.at(-1).u === 170, 'both pictures were seen');

  const fast = await probe('1280x720@60', 180);
  assert.ok(fast.rate > 50, `60 fps: ${fast.rate}`);
  stop();
  console.log('\nCAMERA END TO END: PASS');
  code = 0;
} catch (e) {
  console.error('\nCAMERA END TO END: FAIL', e);
}
await video.shutdown();
process.exit(code);
