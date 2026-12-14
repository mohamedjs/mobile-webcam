import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname, platform } from 'node:os';
import { join } from 'node:path';
import {
  DAY_MS,
  DEFAULT_LOOK_SETTINGS,
  PRO_PREVIEW_SECONDS,
  TRIAL_DURATION_MS,
  advanceTrialRecord,
  clampLookForTier,
  computeMachineFingerprint,
  createTrialRecord,
  evaluateTrial,
  hasProAccess,
  isNonDefaultLook,
  looksLikeSignedToken,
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
import { BUY_PRO_URL, LICENSE_SERVER_URL, resolvePublicKeyPem } from './constants.js';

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
  proUnlocked: boolean;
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
  preview: {
    active: boolean;
    secondsLeft: number;
    feature: string | null;
  };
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
  const dir = filePath.slice(0, filePath.lastIndexOf('/'));
  if (dir) mkdirSync(dir, { recursive: true });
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

  #previewSecondsLeft = 0;
  #previewFeature: string | null = null;
  #previewTimer: NodeJS.Timeout | null = null;
  #trialTickTimer: NodeJS.Timeout | null = null;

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
    return clampLookForTier(this.#look, this.entitlementState);
  }

  get entitlementState(): EntitlementState {
    if (this.#verifiedLicense) return 'pro';
    const trial = this.#evaluateCurrentTrial();
    if (trial.active) return 'trial';
    if (this.#previewSecondsLeft > 0) return 'preview';
    return 'free';
  }

  get hasProAccess(): boolean {
    return hasProAccess(this.entitlementState);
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

    // Best-effort online tasks (never block offline startup).
    void this.#syncTrialWithServer();
    void this.#revalidateOnlineOpportunistically();
  }

  stop(): void {
    if (this.#previewTimer) {
      clearInterval(this.#previewTimer);
      this.#previewTimer = null;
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
      proUnlocked: hasProAccess(tier),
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
      preview: {
        active: this.#previewSecondsLeft > 0,
        secondsLeft: this.#previewSecondsLeft,
        feature: this.#previewFeature,
      },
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

    this.endPreview();
    this.#emitChanged();
    this.#log.info({ licenseId: verified.payload.licenseId }, 'Pro license activated');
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
    if (!this.hasProAccess) {
      this.#look = { ...DEFAULT_LOOK_SETTINGS };
    }
    this.#emitChanged();
    this.#log.info('Pro license deactivated on this device');
    return this.getStatus();
  }

  /** Starts a server-backed 10-second Pro preview for Free users after trial expiry. */
  startPreview(feature = 'Pro Controls'): LicenseStatus {
    if (this.#verifiedLicense || this.#evaluateCurrentTrial().active) {
      return this.getStatus();
    }
    this.#previewSecondsLeft = PRO_PREVIEW_SECONDS;
    this.#previewFeature = feature;
    if (this.#previewTimer) clearInterval(this.#previewTimer);
    this.#previewTimer = setInterval(() => {
      this.#previewSecondsLeft -= 1;
      if (this.#previewSecondsLeft <= 0) {
        this.endPreview();
      } else {
        this.#emitChanged();
      }
    }, 1000);
    this.#previewTimer.unref();
    this.#emitChanged();
    return this.getStatus();
  }

  endPreview(): LicenseStatus {
    if (this.#previewTimer) {
      clearInterval(this.#previewTimer);
      this.#previewTimer = null;
    }
    const wasActive = this.#previewSecondsLeft > 0;
    this.#previewSecondsLeft = 0;
    this.#previewFeature = null;
    if (!this.hasProAccess) {
      this.#look = { ...DEFAULT_LOOK_SETTINGS };
    }
    if (wasActive) this.#emitChanged();
    return this.getStatus();
  }

  markExpiryPromptShown(): LicenseStatus {
    if (this.#trialRecord && !this.#trialRecord.expiryPromptShown) {
      this.#trialRecord = advanceTrialRecord(this.#trialRecord, this.#machineHash, this.#now(), {
        expiryPromptShown: true,
      });
      atomicWriteJson(this.#trialFile, this.#trialRecord);
    }
    return this.getStatus();
  }

  updateLook(patch: Partial<DesktopLookSettings>): DesktopLookSettings {
    if (!this.hasProAccess && isNonDefaultLook(patch)) {
      throw new AppError({
        code: 'pro_required',
        message: 'Webcamo Pro is required for LUTs, studio lighting, blur, and color grading.',
      });
    }
    this.#look = clampLookForTier({ ...this.#look, ...patch }, this.entitlementState);
    return this.look;
  }

  listPresets(): SavedPreset[] {
    return [...this.#presets];
  }

  savePreset(input: { name: string; look: DesktopLookSettings; resolution: string; fps: number }): SavedPreset {
    if (!this.hasProAccess) {
      throw new AppError({ code: 'pro_required', message: 'Webcamo Pro is required to save presets.' });
    }
    const preset: SavedPreset = {
      id: `preset_${Date.now().toString(36)}`,
      name: input.name.trim().slice(0, 40) || 'Custom Preset',
      look: { ...input.look },
      resolution: input.resolution,
      fps: input.fps,
      createdAt: new Date(this.#now()).toISOString(),
    };
    this.#presets.push(preset);
    atomicWriteJson(this.#presetsFile, this.#presets);
    return preset;
  }

  deletePreset(id: string): boolean {
    const before = this.#presets.length;
    this.#presets = this.#presets.filter((p) => p.id !== id);
    if (this.#presets.length !== before) {
      atomicWriteJson(this.#presetsFile, this.#presets);
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ internals

  #emitChanged(): void {
    this.#bus.emit({
      type: 'license.changed',
      tier: this.entitlementState,
      proUnlocked: this.hasProAccess,
      previewSecondsLeft: this.#previewSecondsLeft,
    });
  }

  #evaluateCurrentTrial(): TrialEvaluation {
    // Deterministic state override for screenshot/QA runs only.
    const override = process.env.WEBCAMO_TRIAL_OVERRIDE;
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

    // First launch: start a fresh 7-day full Pro trial.
    this.#trialRecord = createTrialRecord(this.#machineHash, now);
    atomicWriteJson(this.#trialFile, this.#trialRecord);
    this.#log.info('started 7-day full Pro trial');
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
        this.#log.info({ licenseId: res.payload.licenseId }, 'loaded verified offline Pro license');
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

  #loadPresets(): void {
    if (!existsSync(this.#presetsFile)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.#presetsFile, 'utf8'));
      if (Array.isArray(parsed)) this.#presets = parsed;
    } catch {
      this.#presets = [];
    }
  }
}
