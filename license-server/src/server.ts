import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { LicenseProvider } from './providers/LicenseProvider.js';
import { MAX_DEVICES, signToken, verifyWebhookSignature } from './signing.js';
import { TrialStore } from './trialStore.js';

const MACHINE_HASH_RE = /^[a-f0-9]{64}$/i;
const MAX_BODY_BYTES = 64 * 1024;

export interface LicenseServerOptions {
  provider: LicenseProvider;
  privateKeyPem: string;
  trialStore?: TrialStore;
  webhookSecret?: string;
  onWebhookEvent?: (event: { type: string; payload: Record<string, unknown> }) => void;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) throw new Error('Body too large');
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

export function createLicenseServer(opts: LicenseServerOptions): http.Server {
  const { provider, privateKeyPem, webhookSecret, onWebhookEvent } = opts;
  const trialStore = opts.trialStore ?? new TrialStore();

  return http.createServer(async (req, res) => {
    const url = (req.url ?? '/').split('?')[0];
    const method = req.method ?? 'GET';

    try {
      if (method === 'GET' && url === '/health') {
        return sendJson(res, 200, { ok: true, service: 'webcamo-license-server', provider: provider.name });
      }

      if (method !== 'POST') {
        return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      }

      const rawBody = await readBody(req);

      if (url === '/webhooks/creem') {
        if (webhookSecret) {
          const sig = String(req.headers['creem-signature'] ?? '');
          if (!verifyWebhookSignature(rawBody, sig, webhookSecret)) {
            return sendJson(res, 401, { ok: false, error: 'Invalid webhook signature' });
          }
        }
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(rawBody) as Record<string, unknown>;
        } catch {
          return sendJson(res, 400, { ok: false, error: 'Invalid JSON body' });
        }
        const type = String(parsed.eventType ?? parsed.type ?? 'unknown');
        onWebhookEvent?.({ type, payload: parsed });
        return sendJson(res, 200, { ok: true, received: type });
      }

      let body: Record<string, unknown>;
      try {
        body = (rawBody ? JSON.parse(rawBody) : {}) as Record<string, unknown>;
      } catch {
        return sendJson(res, 400, { ok: false, error: 'Body must be valid JSON' });
      }

      if (url === '/activate') {
        const key = typeof body.key === 'string' ? body.key.trim() : '';
        const machine = typeof body.machine === 'string' ? body.machine.trim().toLowerCase() : '';
        const deviceName = typeof body.deviceName === 'string' && body.deviceName.trim()
          ? body.deviceName.trim().slice(0, 64)
          : `machine-${machine.slice(0, 12)}`;

        if (!key) return sendJson(res, 400, { ok: false, code: 'invalid_key', error: 'License key is required' });
        if (!MACHINE_HASH_RE.test(machine)) {
          return sendJson(res, 400, { ok: false, error: 'Valid 64-char hex machine fingerprint is required' });
        }

        const result = await provider.activate(key, `${deviceName}:${machine.slice(0, 12)}`);
        if (!result.ok || !result.licenseId || !result.instanceId) {
          const status = result.code === 'activation_limit' ? 409 : result.code === 'invalid_key' ? 404 : 403;
          return sendJson(res, status, {
            ok: false,
            code: result.code ?? 'provider_error',
            error: result.error ?? 'Activation failed',
          });
        }

        const issuedAt = new Date().toISOString();
        const maxDevices = result.maxDevices ?? MAX_DEVICES;
        const token = signToken(
          {
            v: 1,
            licenseId: result.licenseId,
            instanceId: result.instanceId,
            plan: 'pro',
            machineHash: machine,
            issuedAt,
            maxDevices,
          },
          privateKeyPem,
        );

        return sendJson(res, 200, {
          ok: true,
          token,
          licenseId: result.licenseId,
          instanceId: result.instanceId,
          issuedAt,
          maxDevices,
        });
      }

      if (url === '/validate') {
        const key = typeof body.key === 'string' ? body.key.trim() : '';
        const instanceId = typeof body.instanceId === 'string' ? body.instanceId.trim() : '';
        const machine = typeof body.machine === 'string' ? body.machine.trim().toLowerCase() : '';

        if (!key || !instanceId) {
          return sendJson(res, 400, { ok: false, error: 'key and instanceId are required' });
        }

        const result = await provider.validate(key, instanceId);
        if (!result.ok) {
          return sendJson(res, 502, { ok: false, error: result.error ?? 'Provider validation failed' });
        }
        if (!result.valid) {
          return sendJson(res, 200, { ok: true, valid: false, error: result.error ?? 'License is not active' });
        }

        const token = MACHINE_HASH_RE.test(machine)
          ? signToken(
              {
                v: 1,
                licenseId: result.licenseId ?? key,
                instanceId: result.instanceId ?? instanceId,
                plan: 'pro',
                machineHash: machine,
                issuedAt: new Date().toISOString(),
                maxDevices: result.maxDevices ?? MAX_DEVICES,
              },
              privateKeyPem,
            )
          : undefined;

        return sendJson(res, 200, {
          ok: true,
          valid: true,
          licenseId: result.licenseId,
          instanceId: result.instanceId,
          maxDevices: result.maxDevices ?? MAX_DEVICES,
          ...(token ? { token } : {}),
        });
      }

      if (url === '/deactivate') {
        const key = typeof body.key === 'string' ? body.key.trim() : '';
        const instanceId = typeof body.instanceId === 'string' ? body.instanceId.trim() : '';

        if (!key || !instanceId) {
          return sendJson(res, 400, { ok: false, error: 'key and instanceId are required' });
        }

        const result = await provider.deactivate(key, instanceId);
        if (!result.ok) {
          return sendJson(res, 400, { ok: false, error: result.error ?? 'Deactivation failed' });
        }
        return sendJson(res, 200, { ok: true });
      }

      if (url === '/trial/register') {
        const machine = typeof body.machine === 'string' ? body.machine.trim().toLowerCase() : '';
        if (!MACHINE_HASH_RE.test(machine)) {
          return sendJson(res, 400, { ok: false, error: 'Valid 64-char hex machine fingerprint is required' });
        }
        const entry = trialStore.register(machine);
        return sendJson(res, 200, { ok: true, ...entry });
      }

      return sendJson(res, 404, { ok: false, error: `Unknown route: ${method} ${url}` });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Internal server error';
      return sendJson(res, 500, { ok: false, error: msg });
    }
  });
}
