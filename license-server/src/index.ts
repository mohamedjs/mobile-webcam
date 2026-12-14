import crypto from 'node:crypto';
import { CreemProvider } from './providers/CreemProvider.js';
import { MockProvider } from './providers/MockProvider.js';
import type { LicenseProvider } from './providers/LicenseProvider.js';
import { createLicenseServer } from './server.js';
import { TrialStore } from './trialStore.js';

function loadPrivateKeyPem(): { privateKeyPem: string; ephemeralPublicKeyPem?: string } {
  if (process.env.ED25519_PRIVATE_KEY_B64) {
    return {
      privateKeyPem: Buffer.from(process.env.ED25519_PRIVATE_KEY_B64, 'base64').toString('utf8'),
    };
  }
  if (process.env.ED25519_PRIVATE_KEY_PEM) {
    return { privateKeyPem: process.env.ED25519_PRIVATE_KEY_PEM.replace(/\\n/g, '\n') };
  }
  if ((process.env.LICENSE_PROVIDER ?? 'creem') !== 'mock') {
    throw new Error('ED25519_PRIVATE_KEY_B64 is required when LICENSE_PROVIDER != mock');
  }
  // Ephemeral dev keypair generated at runtime (never stored in repo)
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { privateKeyPem: privateKey, ephemeralPublicKeyPem: publicKey };
}

function buildProvider(): LicenseProvider {
  const name = (process.env.LICENSE_PROVIDER ?? 'creem').toLowerCase();
  if (name === 'mock') {
    const keys = (process.env.MOCK_LICENSE_KEYS ?? 'WEBCAMO-PRO-TEST-0001')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return new MockProvider(keys);
  }
  if (name === 'creem') {
    const apiKey = process.env.CREEM_API_KEY;
    if (!apiKey) throw new Error('CREEM_API_KEY is required when LICENSE_PROVIDER=creem');
    return new CreemProvider({
      apiKey,
      apiBase: process.env.CREEM_API_BASE,
    });
  }
  throw new Error(`Unsupported LICENSE_PROVIDER: ${name}`);
}

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? '0.0.0.0';
const provider = buildProvider();
const { privateKeyPem, ephemeralPublicKeyPem } = loadPrivateKeyPem();
const trialStore = new TrialStore(process.env.TRIAL_DATA_DIR ?? './data');

const server = createLicenseServer({
  provider,
  privateKeyPem,
  trialStore,
  webhookSecret: process.env.CREEM_WEBHOOK_SECRET,
  onWebhookEvent: (evt) => {
    console.log(JSON.stringify({ level: 'info', msg: 'webhook_received', type: evt.type }));
  },
});

server.listen(port, host, () => {
  console.log(
    JSON.stringify({
      level: 'info',
      msg: 'webcamo-license-server listening',
      host,
      port,
      provider: provider.name,
    }),
  );
  if (ephemeralPublicKeyPem) {
    console.log('[dev] Generated ephemeral Ed25519 public key (set WEBCAMO_LICENSE_PUBLIC_KEY in desktop):');
    console.log(ephemeralPublicKeyPem);
  }
});
