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

/** A pipeline whose ffmpeg is never reached: these tests are about access only. */
async function setup(name: string) {
  const log = createLogger({ level: 'silent', pretty: false });
  const bus = new EventBus(log);
  const { publicKeyPem, privateKeyPem } = generateEd25519KeyPair();
  const machineHash = hashMachineId(name);
  const clock = { now: Date.UTC(2026, 11, 1, 10, 0, 0) };
  const licensing = new LicensingModule({
    log, bus, publicKeyPem, machineHash,
    dataDir: join(tmpBase, name, 'data'),
    configDir: join(tmpBase, name, 'config'),
    licenseServerUrl: 'http://127.0.0.1:1', // offline
    now: () => clock.now,
  });
  await licensing.start();
  const control = makeFakeControl(log, bus);
  await control.waitForReady({ attempts: 1, delayMs: 1 });
  const video = {
    path: '/dev/null',
    async exists() { return true; },
    async ensure() {},
    async release() {},
    async forceFormat(w: number, h: number) { return { width: w, height: h }; },
    async actualFormat() { return null; },
  };
  const pipeline = new PipelineModule({
    log, bus, control, licensing,
    config: { ...DEFAULT_CONFIG, directMode: true }, // "streaming" without ffmpeg
    tunnel: { baseUrl: 'http://127.0.0.1:1', isOpen: true, async open() {}, async close() {} } as never,
    video: video as never,
    outputPlatform: 'win32',
  });
  const token = () => signLicenseToken({
    v: 1, licenseId: 'lic_1', instanceId: 'inst_1', plan: 'pro', machineHash,
    issuedAt: new Date(clock.now).toISOString(), maxDevices: 3,
  }, privateKeyPem);
  return { licensing, control, pipeline, clock, token };
}

const locked = (err: unknown) => AppError.is(err) && err.code === 'license_required';

test('everything works in the trial and everything is locked after it', async () => {
  const { licensing, control, pipeline, clock, token } = await setup('lock');

  assert.equal(licensing.entitlementState, 'trial');
  assert.equal(licensing.getStatus().trial.daysLeft, 7);
  await pipeline.applySettings({ resolution: { width: 1920, height: 1080 }, fps: 60 });
  assert.equal(control.settings?.fps, 60);
  licensing.updateLook({ lut: 'kodak' });

  clock.now += 8 * DAY_MS;
  assert.equal(licensing.entitlementState, 'expired');
  assert.equal(licensing.getStatus().unlocked, false);
  // Not only the big features: even a mirror toggle is refused.
  await assert.rejects(() => pipeline.start(), locked);
  await assert.rejects(() => pipeline.applySettings({ mirror: true }), locked);
  assert.throws(() => licensing.updateLook({ contrast: 5 }), locked);
  assert.throws(() => licensing.savePreset({ name: 'x', look: {}, resolution: '1280x720', fps: 30 }), locked);

  await licensing.activate(token());
  assert.equal(licensing.entitlementState, 'licensed');
  await pipeline.applySettings({ resolution: { width: 3840, height: 2160 }, fps: 30 });
  assert.equal(control.settings?.resolution.width, 3840);
  // The look chosen in the trial is still there.
  assert.equal(licensing.look.lut, 'kodak');
  licensing.stop();
});

test('a trial that ends during a call does not cut it, but blocks the next start', async () => {
  const { licensing, pipeline, clock } = await setup('mid-call');
  await pipeline.start();
  assert.equal(pipeline.state, 'STREAMING');
  clock.now += 8 * DAY_MS;
  assert.equal(licensing.unlocked, false);
  assert.equal(pipeline.state, 'STREAMING');
  await pipeline.stop();
  await assert.rejects(() => pipeline.start(), locked);
  licensing.stop();
});

test('changing the resolution lowers the frame rate and raises the bitrate as needed', async () => {
  const { licensing, control, pipeline } = await setup('complete');
  await pipeline.applySettings({ resolution: { width: 1920, height: 1080 }, fps: 60 });
  assert.equal(control.settings?.bitrate, 12_000_000);
  // This phone does 4K at 30 only.
  await pipeline.applySettings({ resolution: { width: 3840, height: 2160 } });
  assert.equal(control.settings?.fps, 30);
  assert.equal(control.settings?.bitrate, 20_000_000);
  // iOS ignores stabilization until the camera restarts, so something must restart it.
  await pipeline.applySettings({ stabilization: 'off' });
  assert.equal(control.settings?.stabilization, 'off');
  assert.notEqual(control.settings?.bitrate, 20_000_000);
  licensing.stop();
});

test('the look reaches the ffmpeg output', () => {
  const vf = (look: Partial<typeof DEFAULT_LOOK_SETTINGS>) => {
    const args = buildFfmpegArgs({
      profile: 'fmp4', baseUrl: 'http://127.0.0.1:8080', token: '',
      settings: { ...DEFAULT_SETTINGS, fps: 60 },
      outputSize: { width: 1920, height: 1080 },
      look: { ...DEFAULT_LOOK_SETTINGS, ...look },
      targets: { videoDevice: '/dev/video9', platform: 'linux' },
    });
    return args[args.indexOf('-vf') + 1] ?? '';
  };
  const neutral = vf({});
  assert.ok(neutral.includes('scale=1920:1080') && !/eq=|lutyuv|vignette/.test(neutral));
  // Every control changes the output.
  for (const look of [
    { lut: 'kodak' }, { lut: 'teal' }, { lut: 'studio' }, { lut: 'mono' }, { lut: 'warm' },
    { contrast: 10 }, { saturation: -20 }, { wbKelvin: 6200 }, { studioLight: true },
  ] as const) assert.notEqual(vf(look), neutral, JSON.stringify(look));
  assert.match(vf({ studioLight: true, vignette: 40 }), /vignette=/);
  // Warm adds red (V up) and removes blue (U down); teal is the opposite.
  // What a colourless pixel (128) turns into:
  const grey = (lut: 'warm' | 'teal', plane: 'u' | 'v') => {
    const m = new RegExp(`[=:]${plane}=clip\\(val\\*([\\d.]+)([+-][\\d.]+)`).exec(vf({ lut }));
    return 128 * Number(m?.[1]) + Number(m?.[2]);
  };
  assert.ok(grey('warm', 'u') < 126 && grey('warm', 'v') > 130);
  assert.ok(grey('teal', 'u') > 130 && grey('teal', 'v') < 126);
  // 45 ms per 1080p frame: never again in a 60 fps path.
  for (const lut of ['kodak', 'teal', 'warm'] as const) assert.ok(!vf({ lut }).includes('colorbalance'));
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
    assert.equal(activated.tier, 'licensed');
    assert.equal(activated.license?.active, true);
    mod1.stop();

    // Reload completely offline -> still licensed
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
    assert.equal(modOffline.entitlementState, 'licensed');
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
    assert.equal(afterDeact.tier, 'expired');
    mod2.stop();
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
});
