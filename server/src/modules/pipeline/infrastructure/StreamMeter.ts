export interface MeasuredStream {
  width: number;
  height: number;
  fps: number;
}

/** Frame rate is averaged over this long. */
const WINDOW_MS = 2000;
/** Below this the average is mostly noise, so nothing is reported yet. */
const MIN_SPAN_MS = 700;
/** moov and moof are a few hundred bytes; anything huge is not our stream. */
const MAX_KEPT_BOX = 1024 * 1024;

/**
 * Reads the size and frame rate out of a fragmented MP4 passing by.
 *
 * The phone's own counters cannot be trusted for this (the iOS app counts 100 ms
 * segments, so it always says 10), and the requested settings only say what was
 * asked for. This counts the frames that arrived.
 */
export class StreamMeter {
  /** Bytes of the box being collected, or of a split box header. */
  #held = Buffer.alloc(0);
  /** Bytes left of a box we do not need (mdat and friends). */
  #skip = 0;
  #size: { width: number; height: number } | null = null;
  #arrivals: { at: number; frames: number }[] = [];

  push(chunk: Buffer, at: number): void {
    let data = chunk;
    if (this.#skip > 0) {
      const n = Math.min(this.#skip, data.length);
      this.#skip -= n;
      data = data.subarray(n);
    }
    if (data.length === 0) return;
    if (this.#held.length > 0) data = Buffer.concat([this.#held, data]);

    let pos = 0;
    while (data.length - pos >= 8) {
      let size = data.readUInt32BE(pos);
      const type = data.toString('latin1', pos + 4, pos + 8);
      if (size === 1) {
        if (data.length - pos < 16) break;
        size = Number(data.readBigUInt64BE(pos + 8));
      }
      // 0 means "until the end of the file"; a live stream never ends.
      if (size < 8) { pos = data.length; this.#skip = Number.MAX_SAFE_INTEGER; break; }

      const available = data.length - pos;
      const wanted = (type === 'moov' || type === 'moof') && size <= MAX_KEPT_BOX;
      if (!wanted) {
        const n = Math.min(size, available);
        this.#skip = size - n;
        pos += n;
        continue;
      }
      if (available < size) break;
      const box = data.subarray(pos, pos + size);
      if (type === 'moov') this.#size = readSize(box) ?? this.#size;
      else this.#arrivals.push({ at, frames: countFrames(box) });
      pos += size;
    }
    this.#held = Buffer.from(data.subarray(pos));
  }

  read(now: number): MeasuredStream | null {
    while (this.#arrivals.length > 0 && now - this.#arrivals[0]!.at > WINDOW_MS) this.#arrivals.shift();
    if (!this.#size) return null;
    const first = this.#arrivals[0];
    const last = this.#arrivals.at(-1);
    if (!first || !last || last.at - first.at < MIN_SPAN_MS) return null;
    // The first arrival only marks the start: its frames belong to the time before it.
    const frames = this.#arrivals.reduce((n, a) => n + a.frames, 0) - first.frames;
    return { ...this.#size, fps: Math.round((frames * 10_000) / (last.at - first.at)) / 10 };
  }
}

/** Width and height from the avc1 (or hvc1) sample entry inside moov. */
function readSize(moov: Buffer): { width: number; height: number } | null {
  for (const name of ['avc1', 'avc3', 'hvc1', 'hev1']) {
    // The name also appears in ftyp-like brand lists, so take the one with a sane size.
    for (let at = moov.indexOf(name, 0, 'latin1'); at >= 0; at = moov.indexOf(name, at + 4, 'latin1')) {
      if (at + 32 > moov.length) break;
      const width = moov.readUInt16BE(at + 28);
      const height = moov.readUInt16BE(at + 30);
      if (width >= 16 && height >= 16) return { width, height };
    }
  }
  return null;
}

/** Total sample count over every trun box in a moof. */
function countFrames(moof: Buffer): number {
  let frames = 0;
  const walk = (start: number, end: number): void => {
    for (let pos = start; pos + 8 <= end;) {
      const size = moof.readUInt32BE(pos);
      if (size < 8 || pos + size > end) return;
      const type = moof.toString('latin1', pos + 4, pos + 8);
      if (type === 'traf') walk(pos + 8, pos + size);
      else if (type === 'trun' && size >= 16) frames += moof.readUInt32BE(pos + 12);
      pos += size;
    }
  };
  walk(8, moof.length);
  return frames;
}
