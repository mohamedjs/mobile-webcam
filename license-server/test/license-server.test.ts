import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { verifyLicenseToken, hashMachineId } from '../../packages/licensing/dist/index.js';
import { MockProvider } from '../dist/providers/MockProvider.js';
import { createLicenseServer } from '../dist/server.js';
import { TrialStore } from '../dist/trialStore.js';

const { publicKey: publicKeyPem, privateKey: privateKeyPem } = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const provider = new MockProvider(['WEBCAMO-PRO-TEST-0001', 'WEBCAMO-PRO-REVOKE-0002']);
const webhookSecret = 'whsec_test_secret_123';
const receivedWebhooks: string[] = [];

const server = createLicenseServer({
  provider,
  privateKeyPem,
  trialStore: new TrialStore(),
  webhookSecret,
  onWebhookEvent: (e) => receivedWebhooks.push(e.type),
});

await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

test('GET /health reports mock provider', async () => {
  const res = await fetch(`${baseUrl}/health`);
  assert.equal(res.status, 200);
  const data = (await res.json()) as Record<string, unknown>;
  assert.equal(data.ok, true);
  assert.equal(data.provider, 'mock');
});

test('POST /activate issues Ed25519 token verifiable offline and enforces 3-device limit', async () => {
  const m1 = hashMachineId('macbook-1');
  const m2 = hashMachineId('linux-2');
  const m3 = hashMachineId('windows-3');
  const m4 = hashMachineId('extra-4');

  const r1 = await post('/activate', { key: 'WEBCAMO-PRO-TEST-0001', machine: m1, deviceName: 'MacBook' });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.ok, true);
  assert.equal(typeof r1.data.token, 'string');

  // Verify token offline with the public key
  const verified = verifyLicenseToken(r1.data.token as string, publicKeyPem, m1);
  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.equal(verified.payload.plan, 'pro');
    assert.equal(verified.payload.machineHash, m1);
    assert.equal(verified.payload.maxDevices, 3);
  }

  // Wrong machine fails offline verification
  const wrong = verifyLicenseToken(r1.data.token as string, publicKeyPem, m2);
  assert.equal(wrong.ok, false);

  // Devices 2 and 3 succeed
  const r2 = await post('/activate', { key: 'WEBCAMO-PRO-TEST-0001', machine: m2, deviceName: 'Linux' });
  assert.equal(r2.status, 200);
  const r3 = await post('/activate', { key: 'WEBCAMO-PRO-TEST-0001', machine: m3, deviceName: 'Windows' });
  assert.equal(r3.status, 200);

  // Device 4 is rejected with 409 activation_limit
  const r4 = await post('/activate', { key: 'WEBCAMO-PRO-TEST-0001', machine: m4, deviceName: 'Extra' });
  assert.equal(r4.status, 409);
  assert.equal(r4.data.code, 'activation_limit');

  // Deactivate device 1 -> frees a slot -> device 4 now succeeds
  const deact = await post('/deactivate', {
    key: 'WEBCAMO-PRO-TEST-0001',
    instanceId: r1.data.instanceId,
  });
  assert.equal(deact.status, 200);
  assert.equal(deact.data.ok, true);

  const r4Retry = await post('/activate', { key: 'WEBCAMO-PRO-TEST-0001', machine: m4, deviceName: 'Extra' });
  assert.equal(r4Retry.status, 200);
  assert.equal(r4Retry.data.ok, true);
});

test('POST /validate confirms active instances and detects revoked keys', async () => {
  const m = hashMachineId('revoke-test-machine');
  const act = await post('/activate', { key: 'WEBCAMO-PRO-REVOKE-0002', machine: m });
  assert.equal(act.status, 200);

  const v1 = await post('/validate', {
    key: 'WEBCAMO-PRO-REVOKE-0002',
    instanceId: act.data.instanceId,
    machine: m,
  });
  assert.equal(v1.status, 200);
  assert.equal(v1.data.valid, true);

  provider.revokeKey('WEBCAMO-PRO-REVOKE-0002');
  const v2 = await post('/validate', {
    key: 'WEBCAMO-PRO-REVOKE-0002',
    instanceId: act.data.instanceId,
    machine: m,
  });
  assert.equal(v2.status, 200);
  assert.equal(v2.data.valid, false);
});

test('POST /trial/register remembers original trial start date for a machine', async () => {
  const m = hashMachineId('reinstall-machine');
  const first = await post('/trial/register', { machine: m });
  assert.equal(first.status, 200);
  assert.equal(first.data.alreadyRegistered, false);

  const second = await post('/trial/register', { machine: m });
  assert.equal(second.status, 200);
  assert.equal(second.data.alreadyRegistered, true);
  assert.equal(second.data.startedAt, first.data.startedAt);
});

test('POST /webhooks/creem validates HMAC signature', async () => {
  const payload = JSON.stringify({ eventType: 'refund.created', object: { id: 'ref_1' } });
  const goodSig = crypto.createHmac('sha256', webhookSecret).update(payload).digest('hex');

  const badRes = await fetch(`${baseUrl}/webhooks/creem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'creem-signature': '00'.repeat(32) },
    body: payload,
  });
  assert.equal(badRes.status, 401);

  const goodRes = await fetch(`${baseUrl}/webhooks/creem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'creem-signature': goodSig },
    body: payload,
  });
  assert.equal(goodRes.status, 200);
  assert.ok(receivedWebhooks.includes('refund.created'));
});
