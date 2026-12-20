import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';

/** Both outputs piped; stdin only when asked for. */
type PipedChild = ChildProcessByStdio<Writable | null, Readable, Readable>;
import { createInterface } from 'node:readline';
import type { Logger } from '../logging/logger.js';
import { RestartPolicy, type RestartPolicyOptions } from './RestartPolicy.js';

export interface ManagedProcessOptions {
  name: string;
  command: string;
  args: string[];
  log: Logger;
  restart?: RestartPolicyOptions;
  /** ms the process must stay up before its start counts as successful. */
  healthyAfterMs?: number;
  /** ms to wait after SIGTERM before SIGKILL. */
  terminateGraceMs?: number;
  env?: NodeJS.ProcessEnv;
  onStdoutLine?: (line: string) => void;
  /** Raw stdout (video frames). Replaces onStdoutLine. */
  onStdoutData?: (chunk: Buffer) => void;
  /**
   * Keep the child's stdin open and close it to ask for a clean exit. Windows
   * has no SIGTERM: there kill() ends a process on the spot.
   */
  stopByStdin?: boolean;
  onStderrLine?: (line: string) => void;
  /** Called when the policy gives up. The caller escalates. */
  onGaveUp?: (reason: string) => void;
  /** Called after each successful (re)start. */
  onStarted?: () => void;
}

type State = 'stopped' | 'starting' | 'running' | 'stopping';

/**
 * Supervises one long-lived child (iproxy, ffmpeg).
 *
 * Deliberately not a generic process pool: this project has exactly two child
 * processes and both want the same behaviour.
 */
export class ManagedProcess {
  readonly #opts: Required<Pick<ManagedProcessOptions, 'healthyAfterMs' | 'terminateGraceMs'>> &
    ManagedProcessOptions;
  readonly #log: Logger;
  readonly #policy: RestartPolicy;

  #child: PipedChild | null = null;
  #state: State = 'stopped';
  #restartTimer: NodeJS.Timeout | null = null;
  /** Last few stderr lines, replayed at warn level if the process dies. */
  #recentStderr: string[] = [];
  #healthyTimer: NodeJS.Timeout | null = null;
  #wantRunning = false;

  constructor(opts: ManagedProcessOptions) {
    this.#opts = {
      healthyAfterMs: 5_000,
      terminateGraceMs: 3_000,
      ...opts,
    };
    this.#log = opts.log.child({ component: 'ManagedProcess', proc: opts.name });
    this.#policy = new RestartPolicy(opts.restart);
  }

  get state(): State {
    return this.#state;
  }

  get pid(): number | undefined {
    return this.#child?.pid;
  }

  start(): void {
    this.#wantRunning = true;
    if (this.#state === 'running' || this.#state === 'starting') return;
    this.#spawn();
  }

  #spawn(): void {
    this.#state = 'starting';
    this.#recentStderr = [];
    const { command, args, env } = this.#opts;
    this.#log.info({ command, args }, 'spawning');

    const child = spawn(command, args, {
      env: env ?? process.env,
      stdio: [this.#opts.stopByStdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      windowsHide: true,
    }) as PipedChild;
    this.#child = child;
    child.stdin?.on('error', () => {}); // the child may be gone already

    const { onStdoutData } = this.#opts;
    if (onStdoutData) {
      child.stdout.on('data', (chunk: Buffer) => { if (this.#child === child) onStdoutData(chunk); });
    } else {
      createInterface({ input: child.stdout }).on('line', (line) => {
        this.#log.debug({ stream: 'stdout' }, line);
        this.#opts.onStdoutLine?.(line);
      });
    }
    let stderrBuf = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderrBuf += chunk;
      const parts = stderrBuf.split(/\r\n|\r|\n/);
      stderrBuf = parts.pop() ?? '';
      for (const raw of parts) {
        const line = raw.trim();
        if (!line) continue;
        this.#log.debug({ stream: 'stderr' }, line);
        this.#recentStderr.push(line);
        if (this.#recentStderr.length > 10) this.#recentStderr.shift();
        this.#opts.onStderrLine?.(line);
      }
    });

    child.on('spawn', () => {
      this.#state = 'running';
      this.#log.info({ pid: child.pid }, 'started');
      this.#opts.onStarted?.();
      this.#healthyTimer = setTimeout(() => {
        this.#policy.recordSuccess();
        this.#log.debug('considered healthy; backoff reset');
      }, this.#opts.healthyAfterMs);
    });

    child.on('error', (err) => {
      this.#log.error({ err }, 'spawn error');
      // A program that does not exist never emits 'exit'.
      if (child.pid === undefined && this.#child === child) onEnd(null, null);
    });

    const onEnd = (code: number | null, signal: NodeJS.Signals | null) => {
      this.#clearHealthyTimer();
      this.#child = null;

      if (!this.#wantRunning || this.#state === 'stopping') {
        this.#state = 'stopped';
        this.#log.info({ code, signal }, 'stopped as requested');
        return;
      }

      this.#state = 'stopped';
      // Replay the child's own stderr at warn. Without this the reason for the
      // exit is invisible at the default log level, and the service reports
      // "gave up after N failures" while never saying why.
      this.#log.warn(
        { code, signal, stderr: this.#recentStderr },
        `exited unexpectedly${this.#recentStderr.length ? `: ${this.#recentStderr.at(-1)}` : ''}`,
      );

      const decision = this.#policy.recordFailure();
      if (!decision.restart) {
        this.#wantRunning = false;
        this.#log.error({ reason: decision.reason }, 'giving up');
        this.#opts.onGaveUp?.(decision.reason ?? 'restart policy exhausted');
        return;
      }

      this.#log.info({ delayMs: decision.delayMs }, 'restarting after backoff');
      this.#restartTimer = setTimeout(() => {
        this.#restartTimer = null;
        if (this.#wantRunning) this.#spawn();
      }, decision.delayMs);
    };
    child.on('exit', onEnd);
  }

  /**
   * SIGTERM, then SIGKILL after the grace period.
   *
   * The grace period is not decoration: ffmpeg needs it to release the V4L2
   * device. A hard kill can leave the device unusable until the module reloads.
   */
  async stop(): Promise<void> {
    this.#wantRunning = false;
    this.#clearRestartTimer();
    this.#clearHealthyTimer();

    const child = this.#child;
    if (!child) {
      this.#state = 'stopped';
      return;
    }

    this.#state = 'stopping';
    this.#log.info({ pid: child.pid }, 'stopping');

    await new Promise<void>((resolve) => {
      const killTimer = setTimeout(() => {
        this.#log.warn('grace period elapsed; SIGKILL');
        child.kill('SIGKILL');
      }, this.#opts.terminateGraceMs);

      child.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });

      if (child.stdin) child.stdin.end();
      else child.kill('SIGTERM');
    });

    this.#child = null;
    this.#state = 'stopped';
    this.#policy.reset();
  }

  #clearRestartTimer(): void {
    if (this.#restartTimer) {
      clearTimeout(this.#restartTimer);
      this.#restartTimer = null;
    }
  }

  #clearHealthyTimer(): void {
    if (this.#healthyTimer) {
      clearTimeout(this.#healthyTimer);
      this.#healthyTimer = null;
    }
  }
}
