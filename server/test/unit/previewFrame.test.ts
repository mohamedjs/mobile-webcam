import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewFrame } from '../../dist/modules/video-device/domain/previewFrame.js';

test('the preview keeps shape and colour at every size', () => {
  for (const [w, h, pw, ph] of [[1280, 720, 1280, 720], [1920, 1080, 960, 540], [3840, 2160, 960, 540]] as const) {
    const frame = Buffer.alloc((w * h * 3) / 2, 90);
    frame.fill(200, 0, (w * h) / 2); // top half bright
    for (let i = w * h + 1; i < frame.length; i += 2) frame[i] = 160;
    const p = previewFrame(frame, w, h, false);
    assert.deepEqual([p.readUInt32LE(0), p.readUInt32LE(4), p.length], [pw, ph, 16 + (pw * ph * 3) / 2]);
    const y = (row: number) => p[16 + row * pw + 5];
    assert.deepEqual([y(0), y(ph / 2 - 1), y(ph / 2), y(ph - 1)], [200, 200, 90, 90]);
    assert.deepEqual([...p.subarray(16 + pw * ph, 16 + pw * ph + 2), p.at(-2), p.at(-1)], [90, 160, 90, 160]);
  }
});
