import crypto from 'node:crypto';

export const TOKEN_PREFIX = 'WEBCAMO1';
export const DEFAULT_MAX_DEVICES = 3;

export interface LicensePayload {
  v: 1;
  licenseId: string;
  instanceId: string;
  plan: 'pro';
  machineHash: string;
  issuedAt: string;
  maxDevices: number;
}

export type TokenVerifyFailureReason =
  | 'malformed'
  | 'invalid_signature'
  | 'invalid_payload'
  | 'machine_mismatch';

export type VerifyLicenseResult =
  | { ok: true; payload: LicensePayload }
  | { ok: false; reason: TokenVerifyFailureReason; message: string };

/**
 * Generate a fresh Ed25519 keypair (PEM). Used only in tests and local dev;
 * production keys are generated out-of-band and injected via env/build config.
 */
export function generateEd25519KeyPair(): { publicKeyPem: string; privateKeyPem: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKeyPem: publicKey, privateKeyPem: privateKey };
}

/** Canonical serialization so signing and verification hash identical bytes. */
function canonicalPayloadJson(payload: LicensePayload): string {
  return JSON.stringify({
    v: payload.v,
    licenseId: payload.licenseId,
    instanceId: payload.instanceId,
    plan: payload.plan,
    machineHash: payload.machineHash,
    issuedAt: payload.issuedAt,
    maxDevices: payload.maxDevices,
  });
}

/** Sign a license payload into an offline-verifiable `WEBCAMO1.<payload>.<sig>` token. */
export function signLicenseToken(payload: LicensePayload, privateKeyPem: string): string {
  const payloadB64 = Buffer.from(canonicalPayloadJson(payload), 'utf8').toString('base64url');
  const sig = crypto.sign(null, Buffer.from(payloadB64, 'utf8'), privateKeyPem);
  return `${TOKEN_PREFIX}.${payloadB64}.${sig.toString('base64url')}`;
}

function isValidPayload(raw: unknown): raw is LicensePayload {
  if (!raw || typeof raw !== 'object') return false;
  const p = raw as Record<string, unknown>;
  return (
    p.v === 1 &&
    p.plan === 'pro' &&
    typeof p.licenseId === 'string' && p.licenseId.length > 0 &&
    typeof p.instanceId === 'string' && p.instanceId.length > 0 &&
    typeof p.machineHash === 'string' && /^[a-f0-9]{64}$/i.test(p.machineHash) &&
    typeof p.issuedAt === 'string' && !Number.isNaN(Date.parse(p.issuedAt)) &&
    typeof p.maxDevices === 'number' && Number.isInteger(p.maxDevices) && p.maxDevices >= 1
  );
}

/**
 * Offline Ed25519 verification. Never hits the network.
 * Checks structure, Ed25519 signature over the exact base64url payload bytes,
 * payload schema, and optional machine fingerprint binding.
 */
export function verifyLicenseToken(
  token: string,
  publicKeyPem: string,
  expectedMachineHash?: string,
): VerifyLicenseResult {
  if (typeof token !== 'string') {
    return { ok: false, reason: 'malformed', message: 'License token must be a string' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX || !parts[1] || !parts[2]) {
    return { ok: false, reason: 'malformed', message: 'Invalid license token format' };
  }

  const [, payloadB64, sigB64] = parts;
  let sigBuf: Buffer;
  try {
    sigBuf = Buffer.from(sigB64, 'base64url');
    if (sigBuf.length !== 64) {
      return { ok: false, reason: 'malformed', message: 'Invalid Ed25519 signature length' };
    }
  } catch {
    return { ok: false, reason: 'malformed', message: 'Malformed base64url signature' };
  }

  let validSig = false;
  try {
    validSig = crypto.verify(null, Buffer.from(payloadB64, 'utf8'), publicKeyPem, sigBuf);
  } catch {
    return { ok: false, reason: 'invalid_signature', message: 'Signature verification error' };
  }
  if (!validSig) {
    return { ok: false, reason: 'invalid_signature', message: 'License signature is invalid or tampered' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'invalid_payload', message: 'License payload is not valid JSON' };
  }

  if (!isValidPayload(parsed)) {
    return { ok: false, reason: 'invalid_payload', message: 'License payload missing required fields' };
  }

  if (
    expectedMachineHash !== undefined &&
    parsed.machineHash.toLowerCase() !== expectedMachineHash.toLowerCase()
  ) {
    return {
      ok: false,
      reason: 'machine_mismatch',
      message: 'This license token is bound to a different computer',
    };
  }

  return { ok: true, payload: parsed };
}

export function looksLikeSignedToken(input: string): boolean {
  return input.trim().startsWith(`${TOKEN_PREFIX}.`);
}
