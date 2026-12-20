/**
 * Splits fragments that carry several frames into one fragment per frame and
 * hands them on evenly spaced.
 *
 * The iPhone's MP4 writer delivers 100 ms at a time: six frames at once at
 * 60 fps. Written to the virtual camera in one burst, most of them are replaced
 * before a call reads them (v4l2loopback keeps two), so Chrome got about 20 fps
 * out of 60. Android already sends one frame per fragment and passes untouched.
 */

/**
 * A bit faster than real time, so a late burst is caught up and no delay builds
 * up. Measured in Chrome at 60 fps: bursts 30 fps, 0.8 gives 46, 0.97 gives 56,
 * with the same screen-to-Chrome delay within the noise (~270-290 ms).
 */
const SPACING = 0.95;
const MAX_KEPT_BOX = 64 * 1024 * 1024;

interface Fragment {
  trackId: number;
  decodeTime: bigint;
  /** Offset of the first sample from the start of the moof. */
  dataOffset: number;
  samples: { size: number; duration: number; flags: number }[];
}

export class FrameSpreader {
  readonly #write: (data: Buffer) => void;
  #held = Buffer.alloc(0);
  #moof: Buffer | null = null;
  #fragment: Fragment | null = null;
  #timescale = 0;
  #sequence = 1;
  #queue: { data: Buffer; gapMs: number }[] = [];
  #timer: NodeJS.Timeout | null = null;
  #nextAt = 0;
  /** Set when the stream is not one we understand, or has nothing to split. */
  #transparent = false;

  constructor(write: (data: Buffer) => void) {
    this.#write = write;
  }

  push(chunk: Buffer): void {
    if (this.#transparent) { this.#write(chunk); return; }
    const data = this.#held.length > 0 ? Buffer.concat([this.#held, chunk]) : chunk;
    let pos = 0;
    while (data.length - pos >= 8) {
      const size = data.readUInt32BE(pos);
      if (size < 8 || size > MAX_KEPT_BOX) { this.#giveUp(data.subarray(pos)); return; }
      if (data.length - pos < size) break;
      this.#box(data.subarray(pos, pos + size));
      pos += size;
      if (this.#transparent) { this.#write(data.subarray(pos)); return; }
    }
    this.#held = Buffer.from(data.subarray(pos));
  }

  close(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#queue = [];
  }

  #box(box: Buffer): void {
    const type = box.toString('latin1', 4, 8);
    if (type === 'moov') {
      const at = box.indexOf('mdhd', 0, 'latin1');
      if (at > 0) this.#timescale = box.readUInt32BE(at + (box[at + 4] === 1 ? 24 : 16));
    }
    if (type === 'moof') {
      const fragment = this.#timescale > 0 ? parseMoof(box) : null;
      if (!fragment || fragment.samples.length < 2) {
        // Decided once, on the first fragment: one frame each, or unknown.
        if (this.#sequence === 1) { this.#transparent = true; this.#write(box); return; }
        this.#emit(box, 0);
        return;
      }
      this.#moof = Buffer.from(box);
      this.#fragment = fragment;
      return;
    }
    if (type === 'mdat' && this.#moof && this.#fragment) {
      this.#split(this.#moof, this.#fragment, box);
      this.#moof = null;
      this.#fragment = null;
      return;
    }
    this.#emit(Buffer.from(box), 0);
  }

  #split(moof: Buffer, fragment: Fragment, mdat: Buffer): void {
    let at = fragment.dataOffset - moof.length;
    let time = fragment.decodeTime;
    // Still holding more than one burst: this side is behind, so stop spacing.
    const behind = this.#queue.length > fragment.samples.length;
    for (const sample of fragment.samples) {
      const payload = mdat.subarray(at, at + sample.size);
      const data = buildFragment(this.#sequence++, fragment.trackId, time, sample, payload);
      this.#emit(data, behind ? 0 : ((sample.duration * 1000) / this.#timescale) * SPACING);
      at += sample.size;
      time += BigInt(sample.duration);
    }
  }

  #emit(data: Buffer, gapMs: number): void {
    this.#queue.push({ data, gapMs });
    if (!this.#timer) this.#drain();
  }

  #drain(): void {
    this.#timer = null;
    for (let next = this.#queue[0]; next; next = this.#queue[0]) {
      const now = performance.now();
      const wait = next.gapMs > 0 ? this.#nextAt - now : 0;
      if (wait > 0.5) {
        this.#timer = setTimeout(() => this.#drain(), Math.max(1, Math.floor(wait)));
        return;
      }
      this.#queue.shift();
      this.#nextAt = Math.max(now, this.#nextAt) + next.gapMs;
      this.#write(next.data);
    }
  }

  #giveUp(rest: Buffer): void {
    for (const q of this.#queue) this.#write(q.data);
    this.close();
    this.#transparent = true;
    this.#write(rest);
  }
}

/** Null when the fragment is not a single video track with one run of samples. */
function parseMoof(moof: Buffer): Fragment | null {
  const trafs = children(moof, 8, moof.length).filter((b) => b.type === 'traf');
  if (trafs.length !== 1) return null;
  const boxes = children(moof, trafs[0]!.start + 8, trafs[0]!.end);
  const tfhd = boxes.find((b) => b.type === 'tfhd');
  const tfdt = boxes.find((b) => b.type === 'tfdt');
  const truns = boxes.filter((b) => b.type === 'trun');
  if (!tfhd || !tfdt || truns.length !== 1) return null;

  const tfhdFlags = moof.readUInt32BE(tfhd.start + 8) & 0xffffff;
  if (tfhdFlags & 0x1) return null; // explicit base offset: not a live fragment
  let at = tfhd.start + 12;
  const trackId = moof.readUInt32BE(at); at += 4;
  if (tfhdFlags & 0x2) at += 4;
  let duration = 0, size = 0, flags = 0;
  if (tfhdFlags & 0x8) { duration = moof.readUInt32BE(at); at += 4; }
  if (tfhdFlags & 0x10) { size = moof.readUInt32BE(at); at += 4; }
  if (tfhdFlags & 0x20) flags = moof.readUInt32BE(at);

  const decodeTime = moof[tfdt.start + 8] === 1
    ? moof.readBigUInt64BE(tfdt.start + 12)
    : BigInt(moof.readUInt32BE(tfdt.start + 12));

  const trun = truns[0]!;
  const trunFlags = moof.readUInt32BE(trun.start + 8) & 0xffffff;
  // Composition offsets mean reordered frames, which neither phone sends.
  if (!(trunFlags & 0x1) || trunFlags & 0x800) return null;
  const count = moof.readUInt32BE(trun.start + 12);
  const dataOffset = moof.readInt32BE(trun.start + 16);
  at = trun.start + 20;
  let firstFlags: number | null = null;
  if (trunFlags & 0x4) { firstFlags = moof.readUInt32BE(at); at += 4; }
  const perSample = [0x100, 0x200, 0x400].filter((f) => trunFlags & f).length * 4;
  if (count > 1000 || at + count * perSample > trun.end) return null;

  const samples: Fragment['samples'] = [];
  for (let i = 0; i < count; i++) {
    const s = { size, duration, flags: i === 0 && firstFlags !== null ? firstFlags : flags };
    if (trunFlags & 0x100) { s.duration = moof.readUInt32BE(at); at += 4; }
    if (trunFlags & 0x200) { s.size = moof.readUInt32BE(at); at += 4; }
    if (trunFlags & 0x400) { s.flags = moof.readUInt32BE(at); at += 4; }
    samples.push(s);
  }
  return { trackId, decodeTime, dataOffset, samples };
}

function children(buf: Buffer, from: number, to: number): { type: string; start: number; end: number }[] {
  const out = [];
  for (let pos = from; pos + 8 <= to;) {
    const size = buf.readUInt32BE(pos);
    if (size < 8 || pos + size > to) break;
    out.push({ type: buf.toString('latin1', pos + 4, pos + 8), start: pos, end: pos + size });
    pos += size;
  }
  return out;
}

const u32 = (...values: number[]): Buffer => {
  const b = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4));
  return b;
};
const box = (type: string, ...body: Buffer[]): Buffer => {
  const size = body.reduce((n, b) => n + b.length, 8);
  return Buffer.concat([u32(size), Buffer.from(type, 'latin1'), ...body], size);
};

function buildFragment(
  sequence: number,
  trackId: number,
  decodeTime: bigint,
  sample: { size: number; duration: number; flags: number },
  payload: Buffer,
): Buffer {
  const time = Buffer.alloc(8);
  time.writeBigUInt64BE(decodeTime);
  const build = (dataOffset: number) => box('moof',
    box('mfhd', u32(0, sequence)),
    box('traf',
      box('tfhd', u32(0x020000, trackId)), // default-base-is-moof
      box('tfdt', u32(0x01000000), time),
      box('trun', u32(0x000701, 1, dataOffset, sample.duration, sample.size, sample.flags)),
    ),
  );
  const moof = build(build(0).length + 8);
  return Buffer.concat([moof, box('mdat', payload)]);
}
