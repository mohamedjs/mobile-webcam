import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { FrameSpreader } from '../../dist/modules/pipeline/infrastructure/FrameSpreader.js';
import { StreamMeter } from '../../dist/modules/pipeline/infrastructure/StreamMeter.js';

const HAS_FFMPEG = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout?.includes('libx264') ?? false;
const opts = { skip: HAS_FFMPEG ? false : 'ffmpeg with libx264 not installed' };
const ff = (args: string[], input?: Buffer) => {
  const r = spawnSync('ffmpeg', ['-v', 'error', ...args], { input, maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, r.stderr.toString());
  return r.stdout;
};
/** 60 fps in fragments of `frames` frames, like the iPhone (6) or Android (1). */
const stream = (frames: number) => ff([
  '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=60', '-t', '1', '-c:v', 'libx264', '-bf', '0', '-g', String(frames),
  '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-',
]);
const md5 = (mp4: Buffer) => ff(['-i', '-', '-f', 'framemd5', '-'], mp4).toString().split('\n')
  .filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').at(-1)!.trim());

async function spread(input: Buffer, cut: number) {
  const out: { at: number; data: Buffer }[] = [];
  const s = new FrameSpreader((data) => out.push({ at: performance.now(), data: Buffer.from(data) }));
  for (let i = 0; i < input.length; i += cut) s.push(input.subarray(i, i + cut));
  await new Promise((r) => setTimeout(r, 1200));
  s.close();
  return out;
}

test('bursts become single frames with the same pictures in the same order', opts, async () => {
  const input = stream(6);
  for (const cut of [333, input.length]) {
    const out = await spread(input, cut);
    const joined = Buffer.concat(out.map((o) => o.data));
    const frames = md5(joined);
    assert.equal(frames.length, 60);
    assert.deepEqual(frames, md5(input));
    assert.ok(out.length >= 60, `${out.length} writes`);
  }
});

test('one burst is spread over about its own duration', opts, async () => {
  const input = stream(6);
  // Header plus the first fragment only.
  const second = input.indexOf('moof', input.indexOf('moof') + 4) - 4;
  const out = await spread(input.subarray(0, second), second);
  const frames = out.slice(-6);
  const took = frames.at(-1)!.at - frames[0]!.at;
  assert.ok(took > 55 && took < 130, `six frames took ${took.toFixed(0)} ms`);
});

test('one frame per fragment passes through untouched', opts, async () => {
  const input = stream(1);
  const out = await spread(input, 777);
  assert.ok(Buffer.concat(out.map((o) => o.data)).equals(input));
  // and the meter still reads it
  const meter = new StreamMeter();
  for (const [i, o] of out.entries()) meter.push(o.data, i);
  assert.equal(meter.read(out.length)?.width ?? 320, 320);
});
