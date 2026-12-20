import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DEFAULT_FEED_PORT } from '@mobile-webcam/shared';
import type { EventBus } from '../../kernel/events/EventBus.js';
import type { Logger } from '../../kernel/logging/logger.js';
import { AppError } from '../../kernel/errors/AppError.js';
import { videoDevicePath, type AppConfig } from '../config/index.js';
import { FrameFeed } from './infrastructure/FrameFeed.js';
import { WindowsCamera } from './infrastructure/WindowsCamera.js';

export { FrameFeed };

const run = promisify(execFile);

/** native/webcamo-v4l2.c: next to the bundle when packaged, in dist/native in dev. */
function findHelper(): string | null {
  const here = typeof __dirname === 'string' ? __dirname : dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.WEBCAMO_V4L2_HELPER,
    join(here, 'webcamo-v4l2'),
    join(here, 'native', 'webcamo-v4l2'),
    join(here, '..', '..', 'native', 'webcamo-v4l2'),
  ];
  return candidates.find((p): p is string => Boolean(p) && existsSync(p as string)) ?? null;
}

export const HOST_CAMERA_STATES = ['needs-approval', 'active', 'restart', 'move-app', 'failed'] as const;
export type HostCameraState = (typeof HOST_CAMERA_STATES)[number];

/** WEBCAMO_OUTPUT=feed tries the Windows and macOS path on Linux. */
const USE_FEED = process.platform !== 'linux' || process.env.WEBCAMO_OUTPUT === 'feed';

export class VideoDeviceModule {
  readonly #log: Logger;
  readonly #bus: EventBus;
  readonly #config: AppConfig;
  readonly #helper = process.platform === 'linux' ? findHelper() : null;
  /** Windows and macOS: where the frames go. Linux writes to /dev/videoN. */
  readonly feed: FrameFeed | null;
  readonly #camera: WindowsCamera | null;
  /** macOS: what the desktop app was told when it asked for the camera. */
  hostState: HostCameraState | null = null;

  constructor(deps: { log: Logger; bus: EventBus; config: AppConfig }) {
    this.#log = deps.log.child({ module: 'video-device' });
    this.#bus = deps.bus;
    this.#config = deps.config;
    this.feed = USE_FEED ? new FrameFeed({ log: this.#log }) : null;
    this.#camera = process.platform === 'win32'
      ? new WindowsCamera({
        log: this.#log,
        onFailure: (message) => this.#bus.emit({
          type: 'pipeline.error', code: 'video_device_unavailable', message, fatal: false,
        }),
      })
      : null;
    if (process.platform === 'linux' && !this.#helper) {
      this.#log.warn('webcamo-v4l2 helper not found; the virtual camera may need a module reload after a restart');
    }
  }

  get path(): string {
    return videoDevicePath(this.#config);
  }

  async exists(): Promise<boolean> {
    if (USE_FEED) return this.#camera?.ready ?? (this.hostState === null || this.hostState === 'active');
    try {
      await access(this.path);
      return true;
    } catch {
      return false;
    }
  }

  async label(): Promise<string | null> {
    if (USE_FEED) return 'Webcamo Virtual Camera';
    try {
      const raw = await readFile(
        `/sys/devices/virtual/video4linux/video${this.#config.video.deviceNr}/name`,
        'utf8',
      );
      return raw.trim();
    } catch {
      return null;
    }
  }

  /**
   * Verify the device is present and correctly labelled.
   *
   * Deliberately does NOT modprobe: loading kernel modules needs root, and a
   * service that silently sudo's is worse than one that tells you to run setup.
   */
  async ensure(): Promise<void> {
    if (this.feed) {
      try {
        await this.feed.start(Number(process.env.WEBCAMO_FEED_PORT) || DEFAULT_FEED_PORT);
      } catch (cause) {
        throw new AppError({
          code: 'video_device_unavailable',
          message: `Port ${DEFAULT_FEED_PORT} is used by another program, so the camera gets no picture.`,
          cause,
        });
      }
      this.#camera?.start();
      this.#bus.emit({ type: 'video.device.ready', path: this.path, label: 'Webcamo Virtual Camera' });
      this.#log.info({ path: this.path, label: 'Webcamo Virtual Camera' }, 'video device ready (virtual)');
      return;
    }
    if (!(await this.exists())) {
      throw new AppError({
        code: 'video_device_unavailable',
        message: `${this.path} does not exist. Run: npm run setup:linux`,
      });
    }
    const label = await this.label();
    if (label !== this.#config.video.label) {
      this.#log.warn(
        { expected: this.#config.video.label, actual: label },
        'unexpected device label; consumers may not find it',
      );
    }
    this.#bus.emit({ type: 'video.device.ready', path: this.path, label: label ?? '?' });
    this.#log.info({ path: this.path, label }, 'video device ready');
  }

  /**
   * The format the device is ACTUALLY in right now.
   *
   * `pinCaps` can silently fail to take effect — v4l2loopback with
   * `exclusive_caps=1` locks the format to whatever the first producer
   * negotiated, so a placeholder feed at 720p can leave the device at 720p even
   * after we ask for 1080p. Writing frames of a different width into it does not
   * error: every row lands at the wrong offset and the picture shears into green
   * and magenta. So the pipeline scales to THIS value, never to the requested
   * one.
   */
  async actualFormat(): Promise<{ width: number; height: number } | null> {
    if (USE_FEED) return null;
    try {
      const { stdout } = await run('v4l2-ctl', ['-d', this.path, '--get-fmt-video'], {
        timeout: 5000,
      });
      const m = /Width\/Height\s*:\s*(\d+)\/(\d+)/.exec(stdout);
      if (!m) return null;
      return { width: Number(m[1]), height: Number(m[2]) };
    } catch (e) {
      this.#log.warn({ err: e }, 'could not read device format');
      return null;
    }
  }

  /**
   * Release the device and set its size and frame rate BEFORE a producer opens
   * it. Returns the format the device really has: while a call keeps the camera
   * open the driver refuses a new size and answers with the old one.
   */
  async #prepare(width: number, height: number, fps: number): Promise<{ width: number; height: number } | null> {
    if (!this.#helper) return this.actualFormat();
    try {
      const { stdout } = await run(this.#helper, ['prepare', this.path, String(width), String(height), String(fps)], {
        timeout: 5000,
      });
      const m = /^(\d+)x(\d+)/.exec(stdout);
      return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
    } catch (e) {
      this.#log.warn({ err: e }, 'could not prepare the virtual camera');
      return this.actualFormat();
    }
  }

  /** App exit: the camera disappears from other programs. */
  async shutdown(): Promise<void> {
    await this.#camera?.stop();
    await this.feed?.stop();
  }

  /** Make the device usable again after a producer has exited. */
  async release(): Promise<void> {
    if (!this.#helper || !(await this.exists())) return;
    await run(this.#helper, ['reset', this.path], { timeout: 5000 }).catch((e) => {
      this.#log.warn({ err: e }, 'could not release the virtual camera');
    });
  }

  /**
   * Set the format, retrying for a moment: a producer or preview that has just
   * been stopped can still hold the node, and its old size then wins for the
   * rest of the session.
   */
  async forceFormat(
    width: number,
    height: number,
    fps: number,
    attempts = 5,
  ): Promise<{ width: number; height: number } | null> {
    if (USE_FEED) return { width, height };
    let actual: { width: number; height: number } | null = null;
    for (let i = 0; i < attempts; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 250));
      actual = await this.#prepare(width, height, fps);
      if (actual?.width === width && actual.height === height) return actual;
    }
    this.#log.warn(
      { requested: { width, height }, actual },
      'another program holds the camera at its old size; the stream is scaled to it',
    );
    return actual;
  }
}
