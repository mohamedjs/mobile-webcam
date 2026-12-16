/**
 * Central licensing configuration constants.
 * Update BUY_PRO_URL, LICENSE_SERVER_URL, and EMBEDDED_PUBLIC_KEY_PEM before
 * cutting the production v1.0 release (see docs/design/LAUNCH-CHECKLIST.md).
 */

/** Single config constant for the "Buy Pro" CTA in the desktop app. */
export const BUY_PRO_URL =
  process.env.WEBCAMO_BUY_URL || 'https://mohamedjs.github.io/mobile-webcam/#pricing';

/** License activation / validation / trial-registration service URL. */
export const LICENSE_SERVER_URL =
  (process.env.WEBCAMO_LICENSE_SERVER_URL || 'https://license.webcamo.app').replace(/\/$/, '');

/**
 * Embedded Ed25519 SPKI public key (PEM) used to verify license tokens offline.
 * Replace this placeholder with your production public.pem before shipping.
 * Never put a private key in this file or anywhere in the repository.
 */
export const EMBEDDED_PUBLIC_KEY_PEM: string = '';

export function resolvePublicKeyPem(): string {
  // Once a production key is embedded, env overrides are ignored: otherwise anyone could
  // point the app at their own public key and sign themselves a Pro token.
  if (EMBEDDED_PUBLIC_KEY_PEM) return EMBEDDED_PUBLIC_KEY_PEM;
  // Dev/test builds only (no embedded key yet).
  if (process.env.WEBCAMO_LICENSE_PUBLIC_KEY_B64) {
    return Buffer.from(process.env.WEBCAMO_LICENSE_PUBLIC_KEY_B64, 'base64').toString('utf8');
  }
  if (process.env.WEBCAMO_LICENSE_PUBLIC_KEY) {
    return process.env.WEBCAMO_LICENSE_PUBLIC_KEY.replace(/\\n/g, '\n');
  }
  return EMBEDDED_PUBLIC_KEY_PEM;
}
