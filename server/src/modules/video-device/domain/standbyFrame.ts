import { inflateSync } from 'node:zlib';
import { STANDBY_BITMAP } from './standbyBitmap.js';

/** Dark grey in video range; black would look like a dead camera. */
const BACKGROUND = 28;

/** One NV12 picture that says the phone is not sending. */
export function standbyFrame(width: number, height: number): Buffer {
  const { width: bw, height: bh } = STANDBY_BITMAP;
  const bitmap = inflateSync(Buffer.from(STANDBY_BITMAP.deflated, 'base64'));
  const luma = width * height;
  const frame = Buffer.alloc((luma * 3) / 2, BACKGROUND);
  frame.fill(128, luma);

  const w = Math.round(Math.min(width * 0.5, (height * 0.3 * bw) / bh));
  const h = Math.round((w * bh) / bw);
  const left = (width - w) >> 1;
  const top = (height - h) >> 1;
  for (let y = 0; y < h; y++) {
    const sy = Math.min(bh - 1, Math.floor((y * bh) / h)) * bw;
    const row = (top + y) * width + left;
    for (let x = 0; x < w; x++) {
      const v = bitmap[sy + Math.min(bw - 1, Math.floor((x * bw) / w))]!;
      if (v > BACKGROUND) frame[row + x] = v;
    }
  }
  return frame;
}
