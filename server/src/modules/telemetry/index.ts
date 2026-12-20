import type { MetricsSample, ThermalState } from '@mobile-webcam/shared';
import type { EventBus } from '../../kernel/events/EventBus.js';
import type { Logger } from '../../kernel/logging/logger.js';
import type { DeviceControlModule } from '../device-control/index.js';
import type { PipelineModule } from '../pipeline/index.js';

const MAX_SAMPLES = 300;
const SAMPLE_MS = 1000;
/** Consecutive bad samples before acting — one spike must not trigger degradation. */
const DEGRADE_AFTER = 5;
/** Consecutive cool samples before the original quality is restored. */
const RESTORE_AFTER = 60;

export class TelemetryModule {
  readonly #log: Logger;
  readonly #bus: EventBus;
  readonly #control: DeviceControlModule;
  readonly #pipeline: PipelineModule;

  readonly #samples: MetricsSample[] = [];
  #timer: NodeJS.Timeout | null = null;
  #badStreak = 0;
  #coolStreak = 0;
  #lastBytes = 0;

  constructor(deps: {
    log: Logger;
    bus: EventBus;
    control: DeviceControlModule;
    pipeline: PipelineModule;
  }) {
    this.#log = deps.log.child({ module: 'telemetry' });
    this.#bus = deps.bus;
    this.#control = deps.control;
    this.#pipeline = deps.pipeline;
  }

  get samples(): MetricsSample[] {
    return [...this.#samples];
  }

  get latest(): MetricsSample | null {
    return this.#samples.at(-1) ?? null;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.#collect(), SAMPLE_MS);
  }

  stop(): void {
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
  }

  async #collect(): Promise<void> {
    if (this.#pipeline.state !== 'STREAMING') return;

    const ff = this.#pipeline.ffmpegStats;
    let thermalState: ThermalState = 'nominal';
    let battery: number | null = null;
    let droppedSegments = 0;

    try {
      const t = await this.#control.client.telemetry();
      thermalState = t.thermalState;
      battery = t.battery;
      droppedSegments = t.droppedSegments;
    } catch {
      // Phone telemetry is best-effort; ffmpeg stats alone are still useful.
    }

    // ffmpeg reports bitrate=N/A when writing to a device, so measure what
    // actually arrives from the phone instead.
    const bytes = this.#pipeline.inputBytes;
    const delta = bytes >= this.#lastBytes ? bytes - this.#lastBytes : bytes;
    this.#lastBytes = bytes;
    const bitrate = bytes > 0 ? Math.round((delta * 8 * 1000) / SAMPLE_MS) : ff.bitrateKbits * 1000;

    const measured = this.#pipeline.measured;
    const sample: MetricsSample = {
      at: Date.now(),
      // ffmpeg's own number is an average since it started, so a change took
      // minutes to show. Use what arrived in the last two seconds.
      fps: measured?.fps ?? ff.fps,
      input: measured ? { width: measured.width, height: measured.height } : null,
      output: this.#pipeline.outputSize,
      bitrate,
      droppedFrames: ff.droppedFrames,
      droppedSegments,
      latencyMs: null,
      thermalState,
      battery,
    };

    this.#samples.push(sample);
    if (this.#samples.length > MAX_SAMPLES) this.#samples.shift();
    this.#bus.emit({ type: 'telemetry.sample', sample });

    await this.#evaluate(sample);
  }

  async #evaluate(sample: MetricsSample): Promise<void> {
    // Only heat lowers quality, and only at "critical". ffmpeg's drop= counter
    // also counts frames it skips to stay real-time, so acting on it kept
    // lowering healthy streams for good. At "serious" iOS already throttles
    // the phone itself; every step down here restarts the phone's camera, and
    // on older iPhone builds that restart crashed the system media daemon.
    const thermal = sample.thermalState === 'critical';

    if (!thermal) {
      this.#badStreak = 0;
      if (!this.#pipeline.degraded) return;
      this.#coolStreak += 1;
      if (this.#coolStreak < RESTORE_AFTER) return;
      this.#coolStreak = 0;
      try {
        await this.#pipeline.restoreQuality();
      } catch (e) {
        this.#log.error({ err: e }, 'restoring quality failed');
      }
      return;
    }

    this.#coolStreak = 0;
    this.#badStreak += 1;
    if (this.#badStreak < DEGRADE_AFTER) return;

    this.#badStreak = 0;
    this.#log.warn({ thermalState: sample.thermalState }, 'sustained thermal pressure');
    try {
      await this.#pipeline.degrade('thermal');
    } catch (e) {
      this.#log.error({ err: e }, 'degrade failed');
    }
  }
}
