import { ManagedProcess } from '../../../kernel/process/ManagedProcess.js';
import { tool } from '../../../kernel/platform/tools.js';
import type { Logger } from '../../../kernel/logging/logger.js';

export interface FfmpegStats {
  fps: number;
  bitrateKbits: number;
  droppedFrames: number;
}

/** ffmpeg's -stats line, e.g. "frame= 900 fps= 30 q=-0.0 size=... bitrate=N/A drop=2" */
const FPS_RE = /fps=\s*([\d.]+)/;
const BITRATE_RE = /bitrate=\s*([\d.]+)kbits\/s/;
const DROP = /drop=\s*(\d+)/;

export class FfmpegProcess {
  readonly #log: Logger;
  #proc: ManagedProcess | null = null;
  #stats: FfmpegStats = { fps: 0, bitrateKbits: 0, droppedFrames: 0 };
  /** ffmpeg's own last words — the actual cause, e.g. "HTTP error 409". */
  #lastStderr: string[] = [];

  constructor(deps: { log: Logger }) {
    this.#log = deps.log.child({ component: 'ffmpeg' });
  }

  get stats(): FfmpegStats {
    return { ...this.#stats };
  }

  get running(): boolean {
    return this.#proc?.state === 'running' || this.#proc?.state === 'starting';
  }

  /**
   * One-shot: no internal restarts. The pipeline state machine decides whether
   * to respawn, because only it can also restart the OUTPUT side (re-pin V4L2
   * caps). docs/04 §5.1.
   */
  start(args: string[], onExit: (reason: string) => void, onFrameData?: (chunk: Buffer) => void): void {
    if (this.#proc) return;
    this.#stats = { fps: 0, bitrateKbits: 0, droppedFrames: 0 };
    this.#lastStderr = [];

    this.#proc = new ManagedProcess({
      name: 'ffmpeg',
      command: tool('ffmpeg'),
      args,
      log: this.#log,
      restart: { maxFailures: 0 },
      ...(onFrameData ? { onStdoutData: onFrameData } : {}),
      onStderrLine: (line) => {
        this.#parseStats(line);
        this.#lastStderr.push(line);
        if (this.#lastStderr.length > 8) this.#lastStderr.shift();
      },
      onGaveUp: (reason) => {
        this.#proc = null;
        // Pass ffmpeg's stderr through. The restart-policy text ("1 failures
        // within 60000ms") says nothing about WHY, and callers need to branch on
        // the real cause — a 409 cannot be fixed by retrying.
        const detail = this.#lastStderr.join(' | ');
        onExit(detail ? `${reason} :: ${detail}` : reason);
      },
    });
    this.#proc.start();
  }

  #parseStats(line: string): void {
    const f = FPS_RE.exec(line);
    if (f) this.#stats.fps = Number.parseFloat(f[1] ?? '0');
    const b = BITRATE_RE.exec(line);
    if (b) this.#stats.bitrateKbits = Number.parseFloat(b[1] ?? '0');
    const d = DROP.exec(line);
    if (d) this.#stats.droppedFrames = Number.parseInt(d[1] ?? '0', 10);

    if (/error|failed|Invalid|Cannot/i.test(line)) {
      this.#log.warn({ line }, 'ffmpeg reported a problem');
    }
  }

  async stop(): Promise<void> {
    if (!this.#proc) return;
    const p = this.#proc;
    this.#proc = null;
    await p.stop();
  }
}
