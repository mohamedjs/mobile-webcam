import crypto from 'node:crypto';
import { MAX_DEVICES } from '../signing.js';
import type {
  LicenseProvider,
  ProviderActivationResult,
  ProviderDeactivationResult,
  ProviderValidationResult,
} from './LicenseProvider.js';

interface MockLicenseRecord {
  licenseId: string;
  key: string;
  maxDevices: number;
  disabled: boolean;
  /** Map<instanceId, instanceName> */
  instances: Map<string, string>;
}

/**
 * In-memory provider for local development and automated tests.
 * Enforces the 3-device activation limit and supports deactivation + revocation.
 */
export class MockProvider implements LicenseProvider {
  readonly name = 'mock';
  readonly #licenses = new Map<string, MockLicenseRecord>();

  constructor(initialKeys: string[] = ['WEBCAMO-PRO-TEST-0001']) {
    for (const k of initialKeys) {
      this.seedKey(k);
    }
  }

  seedKey(key: string, maxDevices = MAX_DEVICES): void {
    const norm = key.trim().toUpperCase();
    this.#licenses.set(norm, {
      licenseId: `lic_mock_${crypto.createHash('sha256').update(norm).digest('hex').slice(0, 10)}`,
      key: norm,
      maxDevices,
      disabled: false,
      instances: new Map(),
    });
  }

  revokeKey(key: string): void {
    const rec = this.#licenses.get(key.trim().toUpperCase());
    if (rec) rec.disabled = true;
  }

  async activate(key: string, instanceName: string): Promise<ProviderActivationResult> {
    const norm = key.trim().toUpperCase();
    const rec = this.#licenses.get(norm);
    if (!rec) {
      return { ok: false, code: 'invalid_key', error: 'Invalid license key.' };
    }
    if (rec.disabled) {
      return { ok: false, code: 'disabled', error: 'This license key has been revoked.' };
    }

    // Re-activating the same machine/instance name reuses its existing slot.
    for (const [instId, name] of rec.instances.entries()) {
      if (name === instanceName) {
        return {
          ok: true,
          licenseId: rec.licenseId,
          instanceId: instId,
          maxDevices: rec.maxDevices,
        };
      }
    }

    if (rec.instances.size >= rec.maxDevices) {
      return {
        ok: false,
        code: 'activation_limit',
        error: `Activation limit (${rec.maxDevices} devices) reached. Deactivate another computer first.`,
      };
    }

    const instanceId = `inst_${crypto.randomBytes(6).toString('hex')}`;
    rec.instances.set(instanceId, instanceName);
    return {
      ok: true,
      licenseId: rec.licenseId,
      instanceId,
      maxDevices: rec.maxDevices,
    };
  }

  async validate(key: string, instanceId: string): Promise<ProviderValidationResult> {
    const rec = this.#licenses.get(key.trim().toUpperCase());
    if (!rec || rec.disabled) {
      return { ok: true, valid: false, error: 'License key invalid or revoked.' };
    }
    if (!rec.instances.has(instanceId)) {
      return { ok: true, valid: false, error: 'Device activation not found or deactivated.' };
    }
    return {
      ok: true,
      valid: true,
      licenseId: rec.licenseId,
      instanceId,
      maxDevices: rec.maxDevices,
    };
  }

  async deactivate(key: string, instanceId: string): Promise<ProviderDeactivationResult> {
    const rec = this.#licenses.get(key.trim().toUpperCase());
    if (!rec) return { ok: false, error: 'Invalid license key.' };
    const deleted = rec.instances.delete(instanceId);
    if (!deleted) return { ok: false, error: 'Instance not active on this license.' };
    return { ok: true };
  }
}
