import crypto from 'node:crypto';

export const TOKEN_PREFIX = 'WEBCAMO1';
export const MAX_DEVICES = 3;

export interface LicenseTokenPayload {
  v: 1;
  licenseId: string;
  instanceId: string;
  plan: 'pro';
  machineHash: string;
  issuedAt: string;
  maxDevices: number;
}

export function signToken(payload: LicenseTokenPayload, privateKeyPem: string): string {
  const canonical = JSON.stringify({
    v: payload.v,
    licenseId: payload.licenseId,
    instanceId: payload.instanceId,
    plan: payload.plan,
    machineHash: payload.machineHash.toLowerCase(),
    issuedAt: payload.issuedAt,
    maxDevices: payload.maxDevices,
  });
  const payloadB64 = Buffer.from(canonical, 'utf8').toString('base64url');
  const sig = crypto.sign(null, Buffer.from(payloadB64, 'utf8'), privateKeyPem);
  return `${TOKEN_PREFIX}.${payloadB64}.${sig.toString('base64url')}`;
}

export function verifyWebhookSignature(rawBody: string, signatureHeader: string, secret: string): boolean {
  if (!signatureHeader || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  const clean = signatureHeader.trim().replace(/^sha256=/i, '');
  const a = Buffer.from(clean, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && a.length === 32 && crypto.timingSafeEqual(a, b);
}
