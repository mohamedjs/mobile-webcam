import { MAX_DEVICES } from '../signing.js';
import type {
  LicenseProvider,
  ProviderActivationResult,
  ProviderDeactivationResult,
  ProviderValidationResult,
} from './LicenseProvider.js';

interface CreemLicenseResponse {
  id?: string;
  key?: string;
  status?: string;
  activation?: number;
  activation_limit?: number;
  instance?: { id?: string; name?: string; status?: string };
  message?: string;
  error?: string;
}

export class CreemProvider implements LicenseProvider {
  readonly name = 'creem';
  readonly #apiKey: string;
  readonly #apiBase: string;
  readonly #fetchImpl: typeof fetch;

  constructor(opts: { apiKey: string; apiBase?: string; fetchImpl?: typeof fetch }) {
    this.#apiKey = opts.apiKey;
    this.#apiBase = (opts.apiBase ?? 'https://api.creem.io').replace(/\/$/, '');
    this.#fetchImpl = opts.fetchImpl ?? fetch;
  }

  async #post(path: string, body: Record<string, unknown>): Promise<{ status: number; data: CreemLicenseResponse }> {
    const res = await this.#fetchImpl(`${this.#apiBase}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.#apiKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as CreemLicenseResponse;
    return { status: res.status, data };
  }

  async activate(key: string, instanceName: string): Promise<ProviderActivationResult> {
    try {
      const { status, data } = await this.#post('/v1/licenses/activate', {
        key,
        instance_name: instanceName,
      });

      if (status >= 200 && status < 300 && data.instance?.id) {
        const limit = data.activation_limit ?? MAX_DEVICES;
        if (typeof data.activation === 'number' && data.activation > MAX_DEVICES) {
          // Enforce hard 3-device policy if provider product wasn't capped yet.
          await this.deactivate(key, data.instance.id).catch(() => {});
          return {
            ok: false,
            code: 'activation_limit',
            error: `License is already active on ${MAX_DEVICES} devices. Deactivate another computer first.`,
          };
        }
        return {
          ok: true,
          licenseId: data.id ?? key,
          instanceId: data.instance.id,
          maxDevices: Math.min(limit, MAX_DEVICES),
        };
      }

      const msg = data.message ?? data.error ?? `Creem API returned HTTP ${status}`;
      const lower = msg.toLowerCase();
      if (lower.includes('limit') || lower.includes('maximum')) {
        return {
          ok: false,
          code: 'activation_limit',
          error: `Activation limit (${MAX_DEVICES} devices) reached. Deactivate another computer first.`,
        };
      }
      if (status === 404 || lower.includes('invalid') || lower.includes('not found')) {
        return { ok: false, code: 'invalid_key', error: 'License key not found or invalid.' };
      }
      if (lower.includes('expired')) {
        return { ok: false, code: 'expired', error: 'License key has expired.' };
      }
      if (lower.includes('disabled') || lower.includes('revoked') || lower.includes('refund')) {
        return { ok: false, code: 'disabled', error: 'This license key has been disabled or refunded.' };
      }
      return { ok: false, code: 'provider_error', error: msg };
    } catch (e) {
      return {
        ok: false,
        code: 'provider_error',
        error: e instanceof Error ? e.message : 'Unable to reach licensing provider',
      };
    }
  }

  async validate(key: string, instanceId: string): Promise<ProviderValidationResult> {
    try {
      const { status, data } = await this.#post('/v1/licenses/validate', {
        key,
        instance_id: instanceId,
      });
      if (status >= 200 && status < 300) {
        const active =
          (data.status === 'active' || data.status === undefined) &&
          (data.instance?.status === 'active' || data.instance?.status === undefined);
        return {
          ok: true,
          valid: active,
          licenseId: data.id ?? key,
          instanceId: data.instance?.id ?? instanceId,
          maxDevices: Math.min(data.activation_limit ?? MAX_DEVICES, MAX_DEVICES),
        };
      }
      if (status === 404 || status === 400 || status === 403) {
        return { ok: true, valid: false, error: data.message ?? 'License is no longer valid' };
      }
      return { ok: false, valid: false, error: data.message ?? `Creem API returned HTTP ${status}` };
    } catch (e) {
      return {
        ok: false,
        valid: false,
        error: e instanceof Error ? e.message : 'Unable to reach licensing provider',
      };
    }
  }

  async deactivate(key: string, instanceId: string): Promise<ProviderDeactivationResult> {
    try {
      const { status, data } = await this.#post('/v1/licenses/deactivate', {
        key,
        instance_id: instanceId,
      });
      if (status >= 200 && status < 300) return { ok: true };
      return { ok: false, error: data.message ?? data.error ?? `Creem API returned HTTP ${status}` };
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : 'Unable to reach licensing provider',
      };
    }
  }
}
