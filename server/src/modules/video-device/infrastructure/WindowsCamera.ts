import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Logger } from '../../../kernel/logging/logger.js';
import { ManagedProcess } from '../../../kernel/process/ManagedProcess.js';

/** resources/vcam next to resources/server when installed; the CMake output in dev. */
export function findVcamCtl(): string | null {
  const here = typeof __dirname === 'string' ? __dirname : dirname(fileURLToPath(import.meta.url));
  const up = (n: number, ...rest: string[]) => join(here, ...Array<string>(n).fill('..'), ...rest);
  const exe = 'webcamo-vcam-ctl.exe';
  const candidates = [
    process.env.WEBCAMO_VCAM_CTL,
    up(1, 'vcam', exe),
    up(2, 'windows', 'WebcamoVCam', 'build', 'Release', exe),
    up(5, 'windows', 'WebcamoVCam', 'build', 'Release', exe),
  ];
  return candidates.find((p): p is string => Boolean(p) && existsSync(p as string)) ?? null;
}

const RETRY_MS = 15_000;

/**
 * Keeps the Windows camera alive. Windows removes a session camera as soon as
 * the program that created it ends, so a small helper holds it for as long as
 * the daemon runs (it exits when its stdin closes, also if we crash).
 */
export class WindowsCamera {
  readonly #log: Logger;
  readonly #onFailure: (message: string) => void;
  #proc: ManagedProcess | null = null;
  #ready = false;
  #lastLine = '';
  #reported = '';
  #retry: NodeJS.Timeout | null = null;

  constructor(deps: { log: Logger; onFailure: (message: string) => void }) {
    this.#log = deps.log.child({ component: 'windows-camera' });
    this.#onFailure = deps.onFailure;
  }

  get ready(): boolean { return this.#ready; }

  start(): void {
    if (this.#proc) return;
    if (this.#retry) clearTimeout(this.#retry);
    this.#retry = null;
    const command = findVcamCtl();
    if (!command) {
      this.#onFailure('The Webcamo camera driver is missing. Install Webcamo again.');
      return;
    }
    this.#proc = new ManagedProcess({
      name: 'vcam',
      command,
      args: ['--hold'],
      log: this.#log,
      stopByStdin: true,
      restart: { maxFailures: 3, windowMs: 60_000 },
      onStdoutLine: (line) => {
        if (!line.startsWith('READY')) return;
        this.#ready = true;
        this.#reported = '';
        this.#log.info('Windows camera ready');
      },
      onStderrLine: (line) => { this.#ready = false; this.#lastLine = line; },
      onGaveUp: (reason) => {
        this.#ready = false;
        this.#proc = null;
        const message = this.#lastLine || reason;
        if (message !== this.#reported) this.#onFailure(message);
        this.#reported = message;
        // The usual reason is a switch in Windows' privacy settings: notice by
        // ourselves when it is turned on.
        this.#retry = setTimeout(() => this.start(), RETRY_MS);
      },
    });
    this.#proc.start();
  }

  async stop(): Promise<void> {
    this.#ready = false;
    if (this.#retry) clearTimeout(this.#retry);
    await this.#proc?.stop();
    this.#proc = null;
  }
}
