import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const TRIAL_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

export interface TrialRegistryEntry {
  startedAt: number;
  expiresAt: number;
  alreadyRegistered: boolean;
}

/**
 * Best-effort machine-fingerprint trial registry so reinstalling the desktop
 * app on the same machine preserves the original trial start date.
 */
export class TrialStore {
  readonly #records = new Map<string, number>();
  readonly #filePath: string | null;

  constructor(dataDir?: string) {
    this.#filePath = dataDir ? join(dataDir, 'trials.json') : null;
    if (this.#filePath && existsSync(this.#filePath)) {
      try {
        const parsed = JSON.parse(readFileSync(this.#filePath, 'utf8')) as Record<string, number>;
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'number' && Number.isFinite(v)) this.#records.set(k, v);
        }
      } catch {
        // start clean if corrupted
      }
    }
  }

  register(machineHash: string, nowMs = Date.now()): TrialRegistryEntry {
    const key = machineHash.toLowerCase();
    const existing = this.#records.get(key);
    if (existing !== undefined) {
      return {
        startedAt: existing,
        expiresAt: existing + TRIAL_DURATION_MS,
        alreadyRegistered: true,
      };
    }
    this.#records.set(key, nowMs);
    this.#persist();
    return {
      startedAt: nowMs,
      expiresAt: nowMs + TRIAL_DURATION_MS,
      alreadyRegistered: false,
    };
  }

  #persist(): void {
    if (!this.#filePath) return;
    try {
      const dir = this.#filePath.slice(0, this.#filePath.lastIndexOf('/'));
      if (dir) mkdirSync(dir, { recursive: true });
      const tmp = `${this.#filePath}.tmp`;
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.#records), null, 2), { mode: 0o600 });
      renameSync(tmp, this.#filePath);
    } catch {
      // non-fatal
    }
  }
}
