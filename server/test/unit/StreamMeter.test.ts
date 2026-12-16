import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StreamMeter } from '../../dist/modules/pipeline/infrastructure/StreamMeter.js';

const box = (type: string, ...body: Buffer[]): Buffer => {
  const payload = Buffer.concat(body);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(payload.length + 8, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, payload]);
};
const moov = (width: number, height: number): Buffer => {
  const entry = Buffer.alloc(78);
  entry.writeUInt16BE(width, 24);
  entry.writeUInt16BE(height, 26);
  return box('moov', box('trak', box('avc1', entry)));
};
/** One fragment with `frames` samples, as the iPhone (6) or Android (1) sends. */
const fragment = (frames: number, bytes = 5000): Buffer => {
  const trun = Buffer.alloc(8);
  trun.writeUInt32BE(frames, 4);
  return Buffer.concat([box('moof', box('mfhd', Buffer.alloc(8)), box('traf', box('trun', trun))), box('mdat', Buffer.alloc(bytes, 0x6d))]);
};

function feed(framesPerFragment: number, everyMs: number, cut: number) {
  const meter = new StreamMeter();
  let at = 0;
  meter.push(Buffer.concat([box('ftyp', Buffer.alloc(16)), moov(1920, 1080)]), at);
  for (; at < 3000; at += everyMs) {
    const f = fragment(framesPerFragment);
    for (let i = 0; i < f.length; i += cut) meter.push(f.subarray(i, i + cut), at);
  }
  return meter.read(at);
}

for (const cut of [7, 1000, 1 << 20]) {
  test(`reads size and fps from the stream (${cut}-byte chunks)`, () => {
    const iphone = feed(6, 100, cut);
    assert.equal(iphone?.width, 1920);
    assert.equal(iphone?.height, 1080);
    assert.ok(Math.abs(iphone!.fps - 60) < 1, `iPhone fps ${iphone!.fps}`);
    const android = feed(1, 33.3, cut);
    assert.ok(Math.abs(android!.fps - 30) < 1, `Android fps ${android!.fps}`);
  });
}

test('says nothing before it has seen enough, and forgets a dead stream', () => {
  const meter = new StreamMeter();
  meter.push(moov(1280, 720), 0);
  meter.push(fragment(6), 0);
  meter.push(fragment(6), 100);
  assert.equal(meter.read(100), null);
  for (let at = 200; at <= 1500; at += 100) meter.push(fragment(6), at);
  assert.ok(meter.read(1500));
  assert.equal(meter.read(10_000), null);
});
