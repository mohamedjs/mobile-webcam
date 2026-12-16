import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { createLogger } from '../../dist/kernel/logging/logger.js';
import { FrameFeed } from '../../dist/modules/video-device/index.js';
import { feedDump, runFeedDump, startFeedDump } from '../helpers/feedDump.ts';

const log = createLogger({ level: 'silent', pretty: false });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let feed: FrameFeed;
beforeEach(async () => { feed = new FrameFeed({ log }); await feed.start(0); });
afterEach(() => feed.stop());

/** A flat picture whose brightness is its number. */
const picture = (w: number, h: number, luma: number) => Buffer.alloc((w * h * 3) / 2, 128).fill(luma, 0, w * h);

/** Sends numbered pictures at a steady rate, cut at awkward places. */
function play(w: number, h: number, fps: number): () => void {
  feed.begin({ width: w, height: h, fps });
  const start = performance.now();
  let n = 0;
  const timer = setInterval(() => {
    while ((performance.now() - start) * fps / 1000 > n) {
      const p = picture(w, h, 40 + (n++ % 180));
      feed.push(p.subarray(0, 1001));
      feed.push(p.subarray(1001));
    }
  }, 2);
  return () => clearInterval(timer);
}

test('frames arrive whole, in order and at the sent rate', { skip: !feedDump }, async () => {
  const stop = play(1280, 720, 60);
  const lines = (await runFeedDump(feed.port, 1280, 720, 60, 2.5)).filter((l) => l.result === 1 && !l.standby);
  stop();
  assert.ok(lines.length > 130, `${lines.length} frames in 2.5 s`);
  for (const l of lines) {
    assert.equal(l.topLeft, l.center, 'one picture, not parts of two');
    assert.deepEqual([l.u, l.v], [128, 128]);
  }
  const gaps = lines.slice(1).map((l, i) => l.seq - lines[i]!.seq);
  assert.ok(gaps.every((g) => g > 0));
});

test('a call at 30 fps gets every second frame of 60', { skip: !feedDump }, async () => {
  const stop = play(640, 360, 60);
  const lines = (await runFeedDump(feed.port, 640, 360, 30, 3)).filter((l) => l.result === 1 && l.ms > 500);
  stop();
  const fps = (lines.length - 1) / ((lines.at(-1)!.ms - lines[0]!.ms) / 1000);
  assert.ok(Math.abs(fps - 30) < 2, `${fps.toFixed(1)} fps`);
});

test('a size change reaches an open reader, scaled to its own size', { skip: !feedDump }, async () => {
  const run = startFeedDump(feed.port, 1280, 720, 30, 3);
  let stop = play(1920, 1080, 30);
  await sleep(1300);
  stop();
  stop = play(640, 480, 30);
  const lines = (await run.done).filter((l) => l.result === 1 && !l.standby);
  stop();
  assert.deepEqual([...new Set(lines.map((l) => l.width))], [1920, 640]);
  assert.equal(lines[0]!.topLeft, lines[0]!.center); // same shape: no bars
  assert.equal(lines.at(-1)!.topLeft, 16); // 4:3 in 16:9: bar at the side
});

test('standby replaces a frozen picture, and a late chunk cannot undo it', { skip: !feedDump }, async () => {
  feed.begin({ width: 640, height: 360, fps: 30 });
  feed.push(picture(640, 360, 200));
  feed.push(picture(640, 360, 200).subarray(0, 5000));
  feed.standby({ width: 640, height: 360 });
  feed.push(picture(640, 360, 200));
  const lines = await runFeedDump(feed.port, 640, 360, 30, 0.6);
  assert.equal(lines[0]!.standby, 1);
  assert.ok(lines.every((l) => l.topLeft === 28));
});

test('without the desktop the reader draws a dark frame, then recovers', { skip: !feedDump }, async () => {
  const { port } = feed;
  await feed.stop();
  const run = startFeedDump(port, 640, 360, 30, 3);
  await sleep(700);
  feed = new FrameFeed({ log });
  await feed.start(port);
  const lines = await run.done;
  assert.equal(lines[0]!.result, -1);
  assert.equal(lines[0]!.center, 18);
  assert.ok(lines.some((l) => l.result === 1));
});

test('something that is not a camera is disconnected without a frame', async () => {
  const s = net.connect(feed.port, '127.0.0.1');
  let got = 0;
  s.on('data', (d) => { got += d.length; });
  s.on('error', () => {});
  s.write('GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n');
  await once(s, 'close');
  assert.equal(got, 0);
});

test('a reader that stops reading gets the newest frame, not a backlog', async () => {
  const s = net.connect(feed.port, '127.0.0.1');
  const hello = Buffer.alloc(16);
  [0x31464357, 1920, 1080, 30].forEach((v, i) => hello.writeUInt32LE(v, i * 4));
  s.write(hello);
  s.pause();
  await sleep(100);
  assert.deepEqual(feed.consumer, { width: 1920, height: 1080, fps: 30 });
  const before = process.memoryUsage().arrayBuffers;
  feed.begin({ width: 1920, height: 1080, fps: 30 });
  for (let i = 0; i < 100; i++) { feed.push(picture(1920, 1080, 100)); await sleep(1); }
  assert.ok(process.memoryUsage().arrayBuffers - before < 60e6, 'must not queue 100 frames');
  s.destroy();
  await sleep(50);
  assert.equal(feed.consumer, null);
});
