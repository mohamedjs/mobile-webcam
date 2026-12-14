import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '@mobile-webcam/shared';
import {
  DAY_MS,
  DEFAULT_LOOK_SETTINGS,
  TRIAL_DURATION_MS,
  advanceTrialRecord,
  checkPatchEntitlement,
  clampLookForTier,
  clampSettingsForTier,
  createTrialRecord,
  evaluateTrial,
  generateEd25519KeyPair,
  hashMachineId,
  signLicenseToken,
  verifyLicenseToken,
  type LicensePayload,
} from '../dist/index.js';

// ── Ed25519 License Token Tests ──────────────────────────────────────────────

test('Ed25519 token verifies offline for matching machine', () => {
  const { publicKeyPem, privateKeyPem } = generateEd25519KeyPair();
  const machineHash = hashMachineId('test-machine-alpha');
  const payload: LicensePayload = {
    v: 1,
    licenseId: 'lic_123456',
    instanceId: 'inst_abc',
    plan: 'pro',
    machineHash,
    issuedAt: '2026-12-01T00:00:00.000Z',
    maxDevices: 3,
  };
  const token = signLicenseToken(payload, privateKeyPem);
  const res = verifyLicenseToken(token, publicKeyPem, machineHash);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.deepEqual(res.payload, payload);
  }
});

test('Ed25519 token rejects tampered payload', () => {
  const { publicKeyPem, privateKeyPem } = generateEd25519KeyPair();
  const machineHash = hashMachineId('test-machine-alpha');
  const token = signLicenseToken(
    {
      v: 1,
      licenseId: 'lic_1',
      instanceId: 'inst_1',
      plan: 'pro',
      machineHash,
      issuedAt: '2026-12-01T00:00:00.000Z',
      maxDevices: 3,
    },
    privateKeyPem,
  );
  const [prefix, payloadB64, sigB64] = token.split('.');
  const obj = JSON.parse(Buffer.from(payloadB64!, 'base64url').toString('utf8'));
  obj.maxDevices = 999;
  const tamperedB64 = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const tampered = `${prefix}.${tamperedB64}.${sigB64}`;

  const res = verifyLicenseToken(tampered, publicKeyPem, machineHash);
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.reason, 'invalid_signature');
});

test('Ed25519 token rejects wrong machine fingerprint', () => {
  const { publicKeyPem, privateKeyPem } = generateEd25519KeyPair();
  const machineA = hashMachineId('machine-a');
  const machineB = hashMachineId('machine-b');
  const token = signLicenseToken(
    {
      v: 1,
      licenseId: 'lic_2',
      instanceId: 'inst_2',
      plan: 'pro',
      machineHash: machineA,
      issuedAt: '2026-12-01T00:00:00.000Z',
      maxDevices: 3,
    },
    privateKeyPem,
  );

  const res = verifyLicenseToken(token, publicKeyPem, machineB);
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.reason, 'machine_mismatch');
});

test('Ed25519 token rejects different signing key and malformed tokens', () => {
  const k1 = generateEd25519KeyPair();
  const k2 = generateEd25519KeyPair();
  const machineHash = hashMachineId('machine-x');
  const token = signLicenseToken(
    {
      v: 1,
      licenseId: 'lic_3',
      instanceId: 'inst_3',
      plan: 'pro',
      machineHash,
      issuedAt: '2026-12-01T00:00:00.000Z',
      maxDevices: 3,
    },
    k1.privateKeyPem,
  );

  const wrongKey = verifyLicenseToken(token, k2.publicKeyPem, machineHash);
  assert.equal(wrongKey.ok, false);
  if (!wrongKey.ok) assert.equal(wrongKey.reason, 'invalid_signature');

  const malformed = verifyLicenseToken('NOT-A-TOKEN', k1.publicKeyPem, machineHash);
  assert.equal(malformed.ok, false);
  if (!malformed.ok) assert.equal(malformed.reason, 'malformed');
});

// ── 7-Day Trial Math & Tamper Tests ──────────────────────────────────────────

test('trial math: day 0, day 2, day 6 active; day 7+ expired', () => {
  const machine = hashMachineId('trial-machine');
  const t0 = Date.UTC(2026, 11, 1, 12, 0, 0);
  const rec = createTrialRecord(machine, t0);

  // Day 0 (just started)
  const day0 = evaluateTrial(rec, machine, t0 + 1000);
  assert.equal(day0.active, true);
  assert.equal(day0.expired, false);
  assert.equal(day0.daysLeft, 7);

  // Day 2 (2 days + 1 min elapsed -> 5 days left)
  const day2 = evaluateTrial(rec, machine, t0 + 2 * DAY_MS + 60_000);
  assert.equal(day2.active, true);
  assert.equal(day2.daysLeft, 5);

  // Day 6 (6 days + 12 hours elapsed -> 1 day left)
  const day6 = evaluateTrial(rec, machine, t0 + 6 * DAY_MS + 12 * 3600_000);
  assert.equal(day6.active, true);
  assert.equal(day6.expired, false);
  assert.equal(day6.daysLeft, 1);

  // Day 7 exact expiry
  const day7 = evaluateTrial(rec, machine, t0 + TRIAL_DURATION_MS);
  assert.equal(day7.active, false);
  assert.equal(day7.expired, true);
  assert.equal(day7.daysLeft, 0);

  // Day 10
  const day10 = evaluateTrial(rec, machine, t0 + 10 * DAY_MS);
  assert.equal(day10.active, false);
  assert.equal(day10.expired, true);
  assert.equal(day10.daysLeft, 0);
});

test('trial detects HMAC tampering and machine mismatch', () => {
  const machine = hashMachineId('trial-machine');
  const otherMachine = hashMachineId('other-machine');
  const t0 = Date.UTC(2026, 11, 1, 12, 0, 0);
  const rec = createTrialRecord(machine, t0);

  // Tamper startedAt forward to try to extend trial
  const tampered = { ...rec, startedAt: t0 + 30 * DAY_MS };
  const evalTampered = evaluateTrial(tampered, machine, t0 + 10 * DAY_MS);
  assert.equal(evalTampered.valid, false);
  assert.equal(evalTampered.tampered, true);
  assert.equal(evalTampered.active, false);
  assert.equal(evalTampered.expired, true);

  // Copied trial file to another machine fails verification
  const evalWrongMachine = evaluateTrial(rec, otherMachine, t0 + 1000);
  assert.equal(evalWrongMachine.valid, false);
  assert.equal(evalWrongMachine.tampered, true);
  assert.equal(evalWrongMachine.active, false);
});

test('trial detects clock rollback and prevents extending trial by rewinding clock', () => {
  const machine = hashMachineId('clock-machine');
  const t0 = Date.UTC(2026, 11, 1, 12, 0, 0);
  const rec0 = createTrialRecord(machine, t0);
  // Advance to day 5
  const rec5 = advanceTrialRecord(rec0, machine, t0 + 5 * DAY_MS);

  // Moderate clock rollback (20 minutes): flagged, effective time does NOT move backward
  const mild = evaluateTrial(rec5, machine, t0 + 5 * DAY_MS - 20 * 60_000);
  assert.equal(mild.clockRollback, true);
  assert.equal(mild.daysLeft, 2);

  // Severe clock rollback (user sets clock back 3 days to day 2): locks trial
  const severe = evaluateTrial(rec5, machine, t0 + 2 * DAY_MS);
  assert.equal(severe.clockRollback, true);
  assert.equal(severe.active, false);
  assert.equal(severe.expired, true);
  assert.equal(severe.daysLeft, 0);
});

// ── Gating Caps Tests ────────────────────────────────────────────────────────

test('gating clamps Free tier to 720p30 and disables Pro features', () => {
  const proSettings = {
    ...DEFAULT_SETTINGS,
    resolution: { width: 3840, height: 2160 },
    fps: 60,
    blurFallback: { enabled: true, intensity: 0.8 },
    cinematic: { enabled: true, aperture: 2.0 },
    zoom: 2.5,
    exposure: { mode: 'manual' as const, bias: 1.0, locked: true },
    focus: { mode: 'manual' as const, locked: true },
    whiteBalance: { mode: 'manual' as const, locked: true },
  };

  const freeResult = clampSettingsForTier(proSettings, 'free');
  assert.deepEqual(freeResult.settings.resolution, { width: 1280, height: 720 });
  assert.equal(freeResult.settings.fps, 30);
  assert.equal(freeResult.settings.blurFallback.enabled, false);
  assert.equal(freeResult.settings.cinematic.enabled, false);
  assert.equal(freeResult.settings.zoom, 1.0);
  assert.equal(freeResult.settings.exposure.mode, 'auto');
  assert.equal(freeResult.settings.focus.locked, false);
  assert.ok(freeResult.clampedFields.includes('resolution'));
  assert.ok(freeResult.clampedFields.includes('fps'));
  assert.ok(freeResult.clampedFields.includes('blurFallback'));

  // Trial, Preview, and Pro unlock everything
  for (const state of ['trial', 'preview', 'pro'] as const) {
    const unlocked = clampSettingsForTier(proSettings, state);
    assert.deepEqual(unlocked.settings.resolution, { width: 3840, height: 2160 });
    assert.equal(unlocked.settings.fps, 60);
    assert.equal(unlocked.settings.blurFallback.enabled, true);
    assert.deepEqual(unlocked.clampedFields, []);
  }
});

test('checkPatchEntitlement blocks Pro patches on Free and allows them on Trial/Preview/Pro', () => {
  const baseFree = {
    ...DEFAULT_SETTINGS,
    resolution: { width: 1280, height: 720 },
    fps: 30,
  };

  // Free allows 720p30, mirror, rotation, torch
  assert.equal(checkPatchEntitlement({ mirror: true, rotation: 90, torch: true }, baseFree, 'free').allowed, true);
  assert.equal(checkPatchEntitlement({ resolution: { width: 1280, height: 720 }, fps: 30 }, baseFree, 'free').allowed, true);

  // Free blocks 1080p, 60fps, AI blur, zoom, lens switch, manual locks
  assert.equal(checkPatchEntitlement({ resolution: { width: 1920, height: 1080 } }, baseFree, 'free').allowed, false);
  assert.equal(checkPatchEntitlement({ fps: 60 }, baseFree, 'free').allowed, false);
  assert.equal(checkPatchEntitlement({ blurFallback: { enabled: true } }, baseFree, 'free').allowed, false);
  assert.equal(checkPatchEntitlement({ zoom: 2.0 }, baseFree, 'free').allowed, false);
  assert.equal(checkPatchEntitlement({ lens: 'front' }, baseFree, 'free').allowed, false);
  assert.equal(checkPatchEntitlement({ focus: { locked: true } }, baseFree, 'free').allowed, false);

  // Trial, Preview, Pro allow all of those
  for (const state of ['trial', 'preview', 'pro'] as const) {
    assert.equal(
      checkPatchEntitlement(
        { resolution: { width: 3840, height: 2160 }, fps: 60, blurFallback: { enabled: true }, lens: 'front' },
        baseFree,
        state,
      ).allowed,
      true,
    );
  }
});

test('clampLookForTier resets LUTs, studio light, and grading on Free', () => {
  const styled = {
    ...DEFAULT_LOOK_SETTINGS,
    blur: true,
    studioLight: true,
    lut: 'kodak',
    contrast: 18,
    saturation: 15,
    wbKelvin: 6200,
    iso: 800,
  };
  assert.deepEqual(clampLookForTier(styled, 'free'), DEFAULT_LOOK_SETTINGS);
  assert.deepEqual(clampLookForTier(styled, 'trial'), styled);
  assert.deepEqual(clampLookForTier(styled, 'pro'), styled);
});
