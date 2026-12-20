import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ManagedProcess } from '../../../kernel/process/ManagedProcess.js';
import { tool } from '../../../kernel/platform/tools.js';
import type { Logger } from '../../../kernel/logging/logger.js';
import { buildPlaceholderArgs } from '../domain/FfmpegArgs.js';

const run = promisify(execFile);

/**
 * Feeds colour bars into the V4L2 device while the phone is unavailable.
 *
 * Not cosmetic: if /dev/videoN goes dark mid-call, Zoom and Meet drop the camera
 * permanently and the user must restart the whole app. A placeholder keeps the
 * call alive. docs/01 §6.4.
 */
export class PlaceholderFeed {
  readonly #log: Logger;
  #proc: ManagedProcess | null = null;

  constructor(deps: { log: Logger }) {
    this.#log = deps.log.child({ component: 'PlaceholderFeed' });
  }

  get running(): boolean {
    return this.#proc !== null;
  }

  start(opts: { videoDevice: string; width: number; height: number; fps: number; text?: string }): void {
    if (this.#proc) return;
    this.#log.info({ device: opts.videoDevice }, 'starting placeholder');
    this.#proc = new ManagedProcess({
      name: 'ffmpeg-placeholder',
      command: tool('ffmpeg'),
      args: buildPlaceholderArgs(opts),
      log: this.#log,
      restart: { maxFailures: 3, windowMs: 30_000 },
      onGaveUp: (reason) => this.#log.warn({ reason }, 'placeholder gave up'),
    });
    this.#proc.start();
  }

  async stop(): Promise<void> {
    if (this.#proc) {
      await this.#proc.stop();
      this.#proc = null;
      this.#log.info('placeholder stopped');
    }
    // Clean up any orphaned placeholder ffmpeg from a previously killed server
    // instance. Linux only: the other systems have no placeholder process.
    if (process.platform === 'linux') await run('pkill', ['-9', '-f', 'ffmpeg.*smptebars']).catch(() => {});
  }
}
