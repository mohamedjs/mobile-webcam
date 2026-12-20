import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname, platform } from 'node:os';
import { dirname, join } from 'node:path';
import {
  DAY_MS,
  DEFAULT_LOOK_SETTINGS,
  TRIAL_DURATION_MS,
  advanceTrialRecord,
  computeMachineFingerprint,
  createTrialRecord,
  evaluateTrial,
  hasAccess,
  looksLikeSignedToken,
  mergeLook,
  verifyLicenseToken,
  type DesktopLookSettings,
  type EntitlementState,
  type LicensePayload,
  type TrialEvaluation,
  type TrialRecord,
} from '@mobile-webcam/licensing';
import { AppError } from '../../kernel/errors/AppError.js';
import type { EventBus } from '../../kernel/events/EventBus.js';
import type { Logger } from '../../kernel/logging/logger.js';
import { BUY_PRO_URL, EMBEDDED_PUBLIC_KEY_PEM, LICENSE_SERVER_URL, resolvePublicKeyPem } from './constants.js';

interface StoredLicense {
  key?: string;
  instanceId?: string;
  token: string;
  activatedAt: string;
  lastValidatedAt?: string;
}

export interface SavedPreset {
  id: string;
  name: string;
  look: DesktopLookSettings;
  resolution: string;
  fps: number;
  createdAt: string;
}

export interface LicenseStatus {
  tier: EntitlementState;
  /** False once the trial is over and no license is active: the app is locked. */
  unlocked: boolean;
  buyUrl: string;
  deviceLabel: string;
  machineHashShort: string;
  license: {
    active: boolean;
    licenseId: string;
    instanceId: string;
    issuedAt: string;
    maxDevices: number;
    keyMasked?: string;
  } | null;
  trial: TrialEvaluation;
}

function deviceLabelForPlatform(): string {
  if (process.platform === 'darwin') return 'Mac';
  if (process.platform === 'win32') return 'Windows PC';
  return 'Linux computer';
}

function maskKey(key?: string): string | undefined {
  if (!key) return undefined;
  const clean = key.trim();
  if (clean.length <= 8) return '****';
  return `${clean.slice(0, 8)}••••${clean.slice(-4)}`;
}

function atomicWriteJson(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  renameSync(tmp, filePath);
}

export interface LicensingModuleDeps {
  log: Logger;
  bus: EventBus;
  dataDir: string;
  configDir: string;
  publicKeyPem?: string;
  licenseServerUrl?: string;
  buyUrl?: string;
  machineHash?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export class LicensingModule {
  readonly #log: Logger;
  readonly #bus: EventBus;
  readonly #dataDir: string;
  readonly #configDir: string;
  readonly #licenseFile: string;
  readonly #trialFile: string;
  readonly #presetsFile: string;
  readonly #machineHash: string;
  readonly #publicKeyPem: string;
  readonly #licenseServerUrl: string;
  readonly #buyUrl: string;
  readonly #fetchImpl: typeof fetch;
  readonly #now: () => number;

  #trialRecord: TrialRecord | null = null;
  #storedLicense: StoredLicense | null = null;
  #verifiedLicense: LicensePayload | null = null;

  #trialTickTimer: NodeJS.Timeout | null = null;
  #accessTimer: NodeJS.Timeout | null = null;
  #lastState: EntitlementState | null = null;

  #look: DesktopLookSettings = { ...DEFAULT_LOOK_SETTINGS };
  #presets: SavedPreset[] = [];

  constructor(deps: LicensingModuleDeps) {
    this.#log = deps.log.child({ module: 'licensing' });
    this.#bus = deps.bus;
    this.#dataDir = deps.dataDir;
    this.#configDir = deps.configDir;
    this.#licenseFile = join(this.#dataDir, 'license.json');
    this.#trialFile = join(this.#dataDir, 'trial.json');
    this.#presetsFile = join(this.#configDir, 'presets.json');
    this.#machineHash = deps.machineHash ?? computeMachineFingerprint({ dataDir: this.#dataDir });
    this.#publicKeyPem = deps.publicKeyPem ?? resolvePublicKeyPem();
    this.#licenseServerUrl = (deps.licenseServerUrl ?? LICENSE_SERVER_URL).replace(/\/$/, '');
    this.#buyUrl = deps.buyUrl ?? BUY_PRO_URL;
    this.#fetchImpl = deps.fetchImpl ?? fetch;
    this.#now = deps.now ?? (() => Date.now());
  }

  get machineHash(): string {
    return this.#machineHash;
  }

  get look(): DesktopLookSettings {
    return { ...this.#look };
  }

  get entitlementState(): EntitlementState {
    if (this.#verifiedLicense) return 'licensed';
    return this.#evaluateCurrentTrial().active ? 'trial' : 'expired';
  }

  get unlocked(): boolean {
    return hasAccess(this.entitlementState);
  }

  /** Throws when the trial is over and there is no license. */
  requireAccess(): void {
    if (this.unlocked) return;
    throw new AppError({
      code: 'license_required',
      message: 'Your 7-day trial has ended. Enter a license key to keep using Webcamo.',
    });
  }

  async start(): Promise<void> {
    mkdirSync(this.#dataDir, { recursive: true });
    mkdirSync(this.#configDir, { recursive: true });

    this.#loadOrInitTrial();
    this.#loadLocalLicense();
    this.#loadPresets();

    // Update monotonic lastSeenAt periodically so clock rollbacks are detected.
    this.#trialTickTimer = setInterval(() => this.#touchTrial(), 15 * 60 * 1000);
    this.#trialTickTimer.unref();

    // Nothing else notices the moment the trial runs out while the app is open.
    this.#lastState = this.entitlementState;
    this.#accessTimer = setInterval(() => {
      if (this.entitlementState !== this.#lastState) this.#emitChanged();
    }, 60_000);
    this.#accessTimer.unref();

    // Best-effort online tasks (never block offline startup).
    void this.#syncTrialWithServer();
    void this.#revalidateOnlineOpportunistically();
  }

  stop(): void {
    if (this.#accessTimer) {
      clearInterval(this.#accessTimer);
      this.#accessTimer = null;
    }
    if (this.#trialTickTimer) {
      clearInterval(this.#trialTickTimer);
      this.#trialTickTimer = null;
    }
  }

  getStatus(): LicenseStatus {
    const trial = this.#evaluateCurrentTrial();
    const tier = this.entitlementState;
    return {
      tier,
      unlocked: hasAccess(tier),
      buyUrl: this.#buyUrl,
      deviceLabel: deviceLabelForPlatform(),
      machineHashShort: this.#machineHash.slice(0, 12),
      license: this.#verifiedLicense
        ? {
            active: true,
            licenseId: this.#verifiedLicense.licenseId,
            instanceId: this.#verifiedLicense.instanceId,
            issuedAt: this.#verifiedLicense.issuedAt,
            maxDevices: this.#verifiedLicense.maxDevices,
            keyMasked: maskKey(this.#storedLicense?.key),
          }
        : null,
      trial,
    };
  }

  /**
   * Activates a Creem/provider license key online (returning an Ed25519 token)
   * OR verifies a pasted offline `WEBCAMO1.<payload>.<sig>` token directly.
   */
  async activate(input: string): Promise<LicenseStatus> {
    const trimmed = input.trim();
    if (!trimmed) {
      throw new AppError({ code: 'invalid_setting', message: 'Please enter a license key.' });
    }

    if (!this.#publicKeyPem) {
      throw new AppError({
        code: 'internal',
        message: 'License public key is not configured in this build.',
      });
    }

    let token: string;
    let key: string | undefined;
    let instanceId: string | undefined;

    if (looksLikeSignedToken(trimmed)) {
      token = trimmed;
    } else {
      let res: Response;
      try {
        res = await this.#fetchImpl(`${this.#licenseServerUrl}/activate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            key: trimmed,
            machine: this.#machineHash,
            deviceName: `${hostname()} (${platform()})`,
          }),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        throw new AppError({
          code: 'internal',
          message:
            'Could not reach the license server. Check your internet connection — after activating once, Webcamo works offline forever.',
        });
      }

      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || !data.ok || typeof data.token !== 'string') {
        throw new AppError({
          code: 'unauthorized',
          message: typeof data.error === 'string' ? data.error : 'License activation failed.',
        });
      }
      token = data.token;
      key = trimmed;
      instanceId = typeof data.instanceId === 'string' ? data.instanceId : undefined;
    }

    const verified = verifyLicenseToken(token, this.#publicKeyPem, this.#machineHash);
    if (!verified.ok) {
      throw new AppError({ code: 'unauthorized', message: verified.message });
    }

    const stored: StoredLicense = {
      ...(key ? { key } : {}),
      instanceId: instanceId ?? verified.payload.instanceId,
      token,
      activatedAt: new Date(this.#now()).toISOString(),
      lastValidatedAt: new Date(this.#now()).toISOString(),
    };
    atomicWriteJson(this.#licenseFile, stored);
    this.#storedLicense = stored;
    this.#verifiedLicense = verified.payload;

    this.#emitChanged();
    this.#log.info({ licenseId: verified.payload.licenseId }, 'license activated');
    return this.getStatus();
  }

  /**
   * Deactivates this computer on the license server (freeing one of the 3 slots)
   * and deletes the local license token.
   */
  async deactivate(opts: { forceLocal?: boolean } = {}): Promise<LicenseStatus> {
    if (!this.#storedLicense && !this.#verifiedLicense) {
      return this.getStatus();
    }

    const stored = this.#storedLicense;
    if (stored?.key && stored.instanceId) {
      try {
        const res = await this.#fetchImpl(`${this.#licenseServerUrl}/deactivate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: stored.key, instanceId: stored.instanceId }),
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok && res.status !== 404 && !opts.forceLocal) {
          const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
          throw new AppError({
            code: 'internal',
            message:
              typeof data.error === 'string'
                ? data.error
                : 'Could not deactivate on license server. Try again while online.',
          });
        }
      } catch (e) {
        if (AppError.is(e)) throw e;
        if (!opts.forceLocal) {
          throw new AppError({
            code: 'internal',
            message:
              'Connect to the internet to free this device slot on the license server, or pass forceLocal to remove locally.',
          });
        }
      }
    }

    this.#removeLocalLicense();
    this.#emitChanged();
    this.#log.info('license deactivated on this device');
    return this.getStatus();
  }

  updateLook(patch: unknown): DesktopLookSettings {
    this.requireAccess();
    this.#look = mergeLook(this.#look, patch);
    this.#savePresetsFile();
    this.#bus.emit({ type: 'look.changed' });
    return this.look;
  }

  listPresets(): SavedPreset[] {
    return [...this.#presets];
  }

  savePreset(input: { name: string; look: unknown; resolution: string; fps: number }): SavedPreset {
    this.requireAccess();
    const preset: SavedPreset = {
      id: `preset_${Date.now().toString(36)}`,
      name: input.name.trim().slice(0, 40) || 'Custom Preset',
      look: mergeLook(DEFAULT_LOOK_SETTINGS, input.look),
      resolution: input.resolution,
      fps: input.fps,
      createdAt: new Date(this.#now()).toISOString(),
    };
    this.#presets.push(preset);
    this.#savePresetsFile();
    return preset;
  }

  deletePreset(id: string): boolean {
    const before = this.#presets.length;
    this.#presets = this.#presets.filter((p) => p.id !== id);
    if (this.#presets.length !== before) {
      this.#savePresetsFile();
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ internals

  #emitChanged(): void {
    const tier = this.entitlementState;
    this.#lastState = tier;
    this.#bus.emit({ type: 'license.changed', tier, unlocked: hasAccess(tier) });
  }

  #evaluateCurrentTrial(): TrialEvaluation {
    // Deterministic state override for screenshot/QA runs only. A shipped build
    // (one with an embedded key) ignores it, or it would be a free license.
    const override = EMBEDDED_PUBLIC_KEY_PEM ? undefined : process.env.WEBCAMO_TRIAL_OVERRIDE;
    const now = this.#now();
    if (override === 'trial-5d') {
      const startedAt = now - 2 * DAY_MS - 60_000;
      return {
        valid: true,
        active: true,
        expired: false,
        tampered: false,
        clockRollback: false,
        startedAt,
        expiresAt: startedAt + TRIAL_DURATION_MS,
        remainingMs: 5 * DAY_MS - 60_000,
        daysLeft: 5,
        expiryPromptShown: false,
      };
    }
    if (override === 'expired') {
      const startedAt = now - 8 * DAY_MS;
      return {
        valid: true,
        active: false,
        expired: true,
        tampered: false,
        clockRollback: false,
        startedAt,
        expiresAt: startedAt + TRIAL_DURATION_MS,
        remainingMs: 0,
        daysLeft: 0,
        expiryPromptShown: false,
      };
    }
    if (!this.#trialRecord) {
      this.#loadOrInitTrial();
    }
    return evaluateTrial(this.#trialRecord, this.#machineHash, now);
  }

  #loadOrInitTrial(): void {
    const now = this.#now();
    if (existsSync(this.#trialFile)) {
      try {
        const parsed = JSON.parse(readFileSync(this.#trialFile, 'utf8')) as unknown;
        const evalRes = evaluateTrial(parsed, this.#machineHash, now);
        if (evalRes.valid) {
          this.#trialRecord = advanceTrialRecord(parsed as TrialRecord, this.#machineHash, now);
          atomicWriteJson(this.#trialFile, this.#trialRecord);
          return;
        }
        // Tampered trial file: keep it invalid (do NOT overwrite with a fresh 7-day trial!)
        this.#trialRecord = parsed as TrialRecord;
        this.#log.warn('trial file failed tamper check; treating trial as expired');
        return;
      } catch {
        // Corrupted JSON -> treat as tampered/expired rather than resetting trial
        this.#trialRecord = {
          v: 1,
          machineHash: this.#machineHash,
          startedAt: 1,
          lastSeenAt: 1,
          expiryPromptShown: false,
          serverSynced: false,
          hmac: '0'.repeat(64),
        };
        return;
      }
    }

    // First launch: start a fresh 7-day trial.
    this.#trialRecord = createTrialRecord(this.#machineHash, now);
    atomicWriteJson(this.#trialFile, this.#trialRecord);
    this.#log.info('started 7-day trial');
  }

  #touchTrial(): void {
    if (!this.#trialRecord) return;
    const check = evaluateTrial(this.#trialRecord, this.#machineHash, this.#now());
    if (!check.valid) return;
    this.#trialRecord = advanceTrialRecord(this.#trialRecord, this.#machineHash, this.#now());
    try {
      atomicWriteJson(this.#trialFile, this.#trialRecord);
    } catch {
      // non-fatal
    }
  }

  async #syncTrialWithServer(): Promise<void> {
    if (!this.#trialRecord) return;
    const check = evaluateTrial(this.#trialRecord, this.#machineHash, this.#now());
    if (!check.valid || this.#trialRecord.serverSynced) return;
    try {
      const res = await this.#fetchImpl(`${this.#licenseServerUrl}/trial/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ machine: this.#machineHash }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { ok?: boolean; startedAt?: number };
      if (data.ok && typeof data.startedAt === 'number' && Number.isFinite(data.startedAt)) {
        this.#trialRecord = advanceTrialRecord(this.#trialRecord, this.#machineHash, this.#now(), {
          startedAt: data.startedAt,
          serverSynced: true,
        });
        atomicWriteJson(this.#trialFile, this.#trialRecord);
        this.#emitChanged();
      }
    } catch {
      // Offline is expected and fully supported; retry next launch.
    }
  }

  #loadLocalLicense(): void {
    if (!existsSync(this.#licenseFile) || !this.#publicKeyPem) return;
    try {
      const stored = JSON.parse(readFileSync(this.#licenseFile, 'utf8')) as StoredLicense;
      if (!stored?.token) return;
      const res = verifyLicenseToken(stored.token, this.#publicKeyPem, this.#machineHash);
      if (res.ok) {
        this.#storedLicense = stored;
        this.#verifiedLicense = res.payload;
        this.#log.info({ licenseId: res.payload.licenseId }, 'loaded verified offline license');
      } else {
        this.#log.warn({ reason: res.reason }, 'stored license token failed offline verification');
      }
    } catch (e) {
      this.#log.warn({ err: e }, 'could not read stored license file');
    }
  }

  async #revalidateOnlineOpportunistically(): Promise<void> {
    const stored = this.#storedLicense;
    if (!stored?.key || !stored.instanceId) return;
    try {
      const res = await this.#fetchImpl(`${this.#licenseServerUrl}/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: stored.key,
          instanceId: stored.instanceId,
          machine: this.#machineHash,
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return; // Never block user on server/network errors.
      const data = (await res.json()) as { ok?: boolean; valid?: boolean; token?: string };
      if (data.ok && data.valid === false) {
        this.#log.warn('license server reported license revoked/deactivated; reverting local license');
        this.#removeLocalLicense();
        this.#emitChanged();
        return;
      }
      if (data.ok && data.valid && typeof data.token === 'string' && this.#publicKeyPem) {
        const verified = verifyLicenseToken(data.token, this.#publicKeyPem, this.#machineHash);
        if (verified.ok) {
          stored.token = data.token;
          stored.lastValidatedAt = new Date(this.#now()).toISOString();
          atomicWriteJson(this.#licenseFile, stored);
          this.#verifiedLicense = verified.payload;
        }
      }
    } catch {
      // Offline: keep verified local token active forever.
    }
  }

  #removeLocalLicense(): void {
    this.#storedLicense = null;
    this.#verifiedLicense = null;
    try {
      if (existsSync(this.#licenseFile)) unlinkSync(this.#licenseFile);
    } catch {
      // ignore
    }
  }

  /** Presets and the current look share one file, so the look survives a restart. */
  #savePresetsFile(): void {
    atomicWriteJson(this.#presetsFile, { look: this.#look, presets: this.#presets });
  }

  #loadPresets(): void {
    if (!existsSync(this.#presetsFile)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.#presetsFile, 'utf8')) as unknown;
      // 0.3.0 and older stored a bare array of presets.
      const file = (Array.isArray(parsed) ? { presets: parsed } : parsed) as {
        look?: unknown;
        presets?: SavedPreset[];
      };
      this.#look = mergeLook(DEFAULT_LOOK_SETTINGS, file?.look);
      this.#presets = Array.isArray(file?.presets)
        ? file.presets.map((p) => ({ ...p, look: mergeLook(DEFAULT_LOOK_SETTINGS, p.look) }))
        : [];
    } catch {
      this.#presets = [];
    }
  }
}
