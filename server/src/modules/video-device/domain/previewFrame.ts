/** Enough for the dashboard; 4K60 raw frames would only keep the browser busy. */
const PREVIEW_HEIGHT = 540;
const HEADER_BYTES = 16;

/**
 * A small copy of an NV12 frame for the dashboard: 16 bytes of header (width,
 * height, standby, 0 as u32) and the picture.
 */
export function previewFrame(data: Buffer, width: number, height: number, standby: boolean): Buffer {
  const step = Math.max(1, Math.round(height / PREVIEW_HEIGHT));
  const w = Math.floor(width / step) & ~1;
  const h = Math.floor(height / step) & ~1;
  const out = Buffer.allocUnsafe(HEADER_BYTES + (w * h * 3) / 2);
  [w, h, standby ? 1 : 0, 0].forEach((v, i) => out.writeUInt32LE(v, i * 4));

  if (step === 1) {
    data.copy(out, HEADER_BYTES, 0, (w * h * 3) / 2);
    return out;
  }
  const half = step >> 1;
  let to = HEADER_BYTES;
  for (let y = 0; y < h; y++) {
    const a = y * step * width;
    const b = a + half * width;
    for (let x = 0; x < w; x++) {
      const c = x * step;
      out[to++] = (data[a + c]! + data[a + c + half]! + data[b + c]! + data[b + c + half]!) >> 2;
    }
  }
  const chroma = width * height;
  for (let y = 0; y < h / 2; y++) {
    const row = chroma + y * step * width;
    for (let x = 0; x < w / 2; x++) {
      const c = row + x * step * 2;
      out[to++] = data[c]!;
      out[to++] = data[c + 1]!;
    }
  }
  return out;
}
