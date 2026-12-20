import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '@mobile-webcam/shared';
import { buildFfmpegArgs } from '../../dist/modules/pipeline/index.js';

const build = (profile: 'fmp4' | 'mjpeg') =>
  buildFfmpegArgs({
    profile,
    baseUrl: 'http://127.0.0.1:18080',
    token: '',
    settings: DEFAULT_SETTINGS,
    targets: { videoDevice: '/dev/video9', platform: 'linux' },
  });

// After -i these would configure the output, and the H.264 decoder would fall
// back to frame threading: one frame of delay per core (~400 ms measured on a
// 12-core laptop at 30 fps).
for (const profile of ['fmp4', 'mjpeg'] as const) {
  test(`decoder threading is set before the input (${profile})`, () => {
    const args = build(profile);
    const input = args.indexOf('-i');
    assert.ok(input > 0);
    for (const opt of ['-threads', '-thread_type', '-flags:v']) {
      const at = args.indexOf(opt);
      assert.ok(at >= 0 && at < input, `${opt} must come before -i`);
    }
    assert.equal(args[args.indexOf('-thread_type') + 1], 'slice');
  });

  // Without it the output side holds every frame until the next one arrives.
  test(`the output uses one thread (${profile})`, () => {
    const args = build(profile);
    const at = args.lastIndexOf('-threads');
    assert.ok(at > args.indexOf('-i'));
    assert.equal(args[at + 1], '1');
  });
}

// The ffmpeg we ship for Windows and macOS is an LGPL build: filters that need
// a GPL one would make every stream with a look fail there.
test('the look uses only filters an LGPL ffmpeg has', () => {
  const args = buildFfmpegArgs({
    profile: 'fmp4', baseUrl: 'http://127.0.0.1:1', token: '', settings: DEFAULT_SETTINGS,
    look: { lut: 'kodak', contrast: 20, saturation: 20, wbKelvin: 6500, studioLight: true, keyLight: 50, vignette: 50, blur: 0 } as never,
    targets: { videoDevice: '', platform: 'win32', rawOutput: true },
  });
  const filters = args[args.indexOf('-vf') + 1]!.split(/(?<!\\),/).map((f) => f.split('=')[0]);
  assert.deepEqual(filters, ['scale', 'pad', 'lutyuv', 'vignette', 'format']);
  assert.deepEqual(args.slice(-3), ['-f', 'rawvideo', 'pipe:1']);
});
