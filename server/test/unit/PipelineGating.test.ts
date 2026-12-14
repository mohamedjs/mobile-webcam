import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import { DEFAULT_SETTINGS, type Capabilities, type Settings } from '@mobile-webcam/shared';
import {
  DAY_MS,
  DEFAULT_LOOK_SETTINGS,
  generateEd25519KeyPair,
  hashMachineId,
  signLicenseToken,
} from '@mobile-webcam/licensing';
import { EventBus } from '../../dist/kernel/events/EventBus.js';
import { createLogger } from '../../dist/kernel/logging/logger.js';
import { AppError } from '../../dist/kernel/errors/AppError.js';
import { DEFAULT_CONFIG } from '../../dist/modules/config/index.js';
import { DeviceControlModule, type PhoneClient } from '../../dist/modules/device-control/index.js';
import { LicensingModule } from '../../dist/modules/licensing/index.js';
import { PipelineModule, buildFfmpegArgs } from '../../dist/modules/pipeline/index.js';
import { MockProvider } from '../../../license-server/dist/providers/MockProvider.js';
import { createLicenseServer } from '../../../license-server/dist/server.js';

const tmpBase = mkdtempSync(join(tmpdir(), 'webcamo-gating-test-'));
after(() => {
  rmSync(tmpBase, { recursive: true, force: true });
});

const CAPS: Capabilities = {
  lenses: [
    { id: 'back-wide', label: '1x Wide', position: 'back', minZoom: 1, maxZoom: 8 },
    { id: 'front', label: 'Front', position: 'front', minZoom: 1, maxZoom: 2 },
  ],
  resolutions: [
    { width: 1280, height: 720, maxFps: 60 },
    { width: 1920, height: 1080, maxFps: 60 },
    { width: 3840, height: 2160, maxFps: 30 },
  ],
  cinematic: {
    supported: true,
    tier: 2,
    resolutions: [{ width: 1920, height: 1080 }],
    maxFps: 30,
    minAperture: 2.0,
    maxAperture: 16,
  },
  stabilization: ['off', 'standard'],
  hdr: true,
};

function makeFakeControl(log: ReturnType<typeof createLogger>, bus: EventBus) {
  let settings: Settings = structuredClone({
    ...DEFAULT_SETTINGS,
    resolution: { width: 1280, height: 720 },
    fps: 30,
  });
  const client: PhoneClient = {
    async health() {
      return {
        ok: true,
        app: 'webcamo',
        version: '1.0.0',
        protocol: 1,
        device: { model: 'TestPhone', ios: '18.0', name: 'Test', platform: 'ios' },
        streaming: true,
        battery: 1,
        thermalState: 'nominal',
      };
    },
    async capabilities() { return CAPS; },
    async settings() { return structuredClone(settings); },
    async patchSettings(patch) {
      settings = {
        ...settings,
        ...patch,
        resolution: { ...settings.resolution, ...patch.resolution },
        blurFallback: { ...settings.blurFallback, ...patch.blurFallback },
        cinematic: { ...settings.cinematic, ...patch.cinematic },
        exposure: { ...settings.exposure, ...patch.exposure },
        focus: { ...settings.focus, ...patch.focus },
        whiteBalance: { ...settings.whiteBalance, ...patch.whiteBalance },
      };
      return structuredClone(settings);
    },
    async focusAt() {},
    async telemetry() {
      return { fps: 30, bitrate: 4_000_000, droppedFrames: 0, droppedSegments: 0, thermalState: 'nominal', battery: 1, clients: 1 };
    },
  };
  const control = new DeviceControlModule({ log, bus, baseUrl: () => 'http://127.0.0.1:1', token: () => '', client });
  return control;
}

test('pipeline enforces Free 720p30 cap after 7-day trial expires and unlocks during 10s preview & Pro', async () => {
  const log = createLogger({ level: 'silent', pretty: false });
  const bus = new EventBus(log);
  const { publicKeyPem, privateKeyPem } = generateEd25519KeyPair();
  const machineHash = hashMachineId('pipeline-gate-machine');
  const dir = join(tmpBase, 'gate-1');

  let clock = Date.UTC(2026, 11, 1, 10, 0, 0);
  const licensing = new LicensingModule({
    log,
    bus,
    dataDir: join(dir, 'data'),
    configDir: join(dir, 'config'),
    publicKeyPem,
    machineHash,
    licenseServerUrl: 'http://127.0.0.1:1', // offline
    now: () => clock,
  });
  await licensing.start();

  const control = makeFakeControl(log, bus);
  await control.waitForReady({ attempts: 1, delayMs: 1 });

  const tunnel = { baseUrl: 'http://127.0.0.1:1', isOpen: true, async open() {}, async close() {} };
  const video = {
    path: '/dev/null',
    async exists() { return true; },
    async ensure() {},
    async forceFormat(w: number, h: number) { return { width: w, height: h }; },
    async actualFormat() { return null; },
    async pinCaps() {},
  };

  const pipeline = new PipelineModule({
    log,
    bus,
    config: DEFAULT_CONFIG,
    tunnel: tunnel as never,
    control,
    video: video as never,
    licensing,
    outputPlatform: 'win32',
  });

  // Day 0: trial is active -> 1080p60 & AI blur are unlocked!
  assert.equal(licensing.entitlementState, 'trial');
  assert.equal(licensing.getStatus().trial.daysLeft, 7);
  await pipeline.applySettings({ resolution: { width: 1920, height: 1080 }, fps: 60, blurFallback: { enabled: true } });
  assert.equal(control.settings?.resolution.height, 1080);
  assert.equal(control.settings?.fps, 60);

  // Advance clock 8 days -> trial expired -> Free tier
  clock += 8 * DAY_MS;
  assert.equal(licensing.entitlementState, 'free');

  // Free blocks 1080p, 60fps, AI blur, lens switch, zoom, look changes, presets
  await assert.rejects(
    () => pipeline.applySettings({ resolution: { width: 1920, height: 1080 } }),
    (err: unknown) => AppError.is(err) && err.code === 'pro_required',
  );
  await assert.rejects(
    () => pipeline.applySettings({ fps: 60 }),
    (err: unknown) => AppError.is(err) && err.code === 'pro_required',
  );
  await assert.rejects(
    () => pipeline.applySettings({ blurFallback: { enabled: true } }),
    (err: unknown) => AppError.is(err) && err.code === 'pro_required',
  );
  await assert.rejects(
    () => pipeline.applySettings({ lens: 'front' }),
    (err: unknown) => AppError.is(err) && err.code === 'pro_required',
  );
  assert.throws(
    () => licensing.updateLook({ lut: 'kodak', studioLight: true }),
    (err: unknown) => AppError.is(err) && err.code === 'pro_required',
  );

  // Free allows 720p30 + mirror + rotation
  await pipeline.applySettings({ resolution: { width: 1280, height: 720 }, fps: 30, mirror: true, rotation: 90 });
  assert.equal(control.settings?.mirror, true);

  // 10s Pro preview unlocks Pro temporarily
  licensing.startPreview('4K & LUT');
  assert.equal(licensing.entitlementState, 'preview');
  await pipeline.applySettings({ resolution: { width: 1920, height: 1080 }, fps: 60 });
  assert.equal(control.settings?.resolution.height, 1080);

  // Ending preview reverts to Free and re-blocks Pro
  licensing.endPreview();
  assert.equal(licensing.entitlementState, 'free');
  await assert.rejects(
    () => pipeline.applySettings({ zoom: 2.5 }),
    (err: unknown) => AppError.is(err) && err.code === 'pro_required',
  );

  // Offline Ed25519 token activation unlocks Pro forever (even offline)
  const offlineToken = signLicenseToken(
    {
      v: 1,
      licenseId: 'lic_offline_1',
      instanceId: 'inst_offline_1',
      plan: 'pro',
      machineHash,
      issuedAt: new Date(clock).toISOString(),
      maxDevices: 3,
    },
    privateKeyPem,
  );
  await licensing.activate(offlineToken);
  assert.equal(licensing.entitlementState, 'pro');
  await pipeline.applySettings({ resolution: { width: 3840, height: 2160 }, fps: 30, zoom: 2.0 });
  assert.equal(control.settings?.resolution.width, 3840);

  licensing.stop();
});

test('buildFfmpegArgs enforces maxFps cap on Free and applies look filters on Pro', () => {
  const freeArgs = buildFfmpegArgs({
    profile: 'fmp4',
    baseUrl: 'http://127.0.0.1:8080',
    token: '',
    settings: { ...DEFAULT_SETTINGS, resolution: { width: 1280, height: 720 }, fps: 60 },
    outputSize: { width: 1280, height: 720 },
    maxFps: 30,
    targets: { videoDevice: '/dev/video9', platform: 'linux' },
  });
  const freeVf = freeArgs[freeArgs.indexOf('-vf') + 1] ?? '';
  assert.ok(freeVf.includes('scale=1280:720'));
  assert.ok(freeVf.includes('fps=30'));
  assert.ok(!freeVf.includes('vignette='));
  assert.ok(freeArgs.includes('-an'));

  const proArgs = buildFfmpegArgs({
    profile: 'fmp4',
    baseUrl: 'http://127.0.0.1:8080',
    token: '',
    settings: { ...DEFAULT_SETTINGS, resolution: { width: 1920, height: 1080 }, fps: 60 },
    outputSize: { width: 1920, height: 1080 },
    look: { ...DEFAULT_LOOK_SETTINGS, studioLight: true, lut: 'kodak', contrast: 12, vignette: 40 },
    targets: { videoDevice: '/dev/video9', platform: 'linux' },
  });
  const proVf = proArgs[proArgs.indexOf('-vf') + 1] ?? '';
  assert.ok(proVf.includes('scale=1920:1080'));
  assert.ok(!proVf.includes('fps=30'));
  assert.ok(proVf.includes('eq='));
  assert.ok(proVf.includes('colorbalance='));
  assert.ok(proVf.includes('vignette='));
});

test('LicensingModule online activate -> offline reload -> deactivate round-trip', async () => {
  const { publicKeyPem, privateKeyPem } = generateEd25519KeyPair();
  const provider = new MockProvider(['WEBCAMO-PRO-ONLINE-9999']);
  const srv = createLicenseServer({ provider, privateKeyPem });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const licenseServerUrl = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;

  try {
    const log = createLogger({ level: 'silent', pretty: false });
    const bus = new EventBus(log);
    const machineHash = hashMachineId('online-machine');
    const dir = join(tmpBase, 'online-1');
    const now = Date.UTC(2026, 11, 1, 10, 0, 0);

    const mod1 = new LicensingModule({
      log,
      bus,
      dataDir: join(dir, 'data'),
      configDir: join(dir, 'config'),
      publicKeyPem,
      machineHash,
      licenseServerUrl,
      now: () => now + 10 * DAY_MS,
    });
    await mod1.start();
    const activated = await mod1.activate('WEBCAMO-PRO-ONLINE-9999');
    assert.equal(activated.tier, 'pro');
    assert.equal(activated.license?.active, true);
    mod1.stop();

    // Reload completely offline -> still verified Pro!
    const modOffline = new LicensingModule({
      log,
      bus,
      dataDir: join(dir, 'data'),
      configDir: join(dir, 'config'),
      publicKeyPem,
      machineHash,
      licenseServerUrl: 'http://127.0.0.1:1',
      now: () => now + 20 * DAY_MS,
    });
    await modOffline.start();
    assert.equal(modOffline.entitlementState, 'pro');
    modOffline.stop();

    // Online deactivate removes local token and frees slot
    const mod2 = new LicensingModule({
      log,
      bus,
      dataDir: join(dir, 'data'),
      configDir: join(dir, 'config'),
      publicKeyPem,
      machineHash,
      licenseServerUrl,
      now: () => now + 20 * DAY_MS,
    });
    await mod2.start();
    const afterDeact = await mod2.deactivate();
    assert.equal(afterDeact.license, null);
    assert.equal(afterDeact.tier, 'free');
    mod2.stop();
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
});
