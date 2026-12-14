# Webcamo License Server

Small zero-dependency Node 22 / TypeScript licensing service for **Webcamo Pro** ($30 one-time, up to 3 devices, offline Ed25519 tokens).

## Architecture
- **Provider abstraction (`LicenseProvider`):** ships with `CreemProvider` (Creem.io `/v1/licenses/activate`, `/validate`, `/deactivate`) and `MockProvider` (for dev/tests). Swap in Polar.sh by implementing the 3-method `LicenseProvider` interface.
- **Offline Ed25519 signing:** on successful activation, signs `{ v: 1, licenseId, instanceId, plan: "pro", machineHash, issuedAt, maxDevices: 3 }` with your Ed25519 private key (`WEBCAMO1.<payload>.<sig>`). The desktop app verifies this signature offline forever using the embedded public key.
- **Best-effort trial registry:** `POST /trial/register` stores the first-seen timestamp per SHA-256 machine fingerprint so reinstalling does not reset the 7-day Pro trial. Offline desktop installs continue to work seamlessly.

## Endpoints
| Method | Path | Body | Purpose |
|---|---|---|---|
| `GET` | `/health` | — | Health check + active provider name |
| `POST` | `/activate` | `{ key, machine, deviceName? }` | Activate on provider + return Ed25519 signed token |
| `POST` | `/validate` | `{ key, instanceId, machine }` | Opportunistic online validation + optional fresh token |
| `POST` | `/deactivate` | `{ key, instanceId }` | Free device slot on provider |
| `POST` | `/trial/register` | `{ machine }` | Register/fetch first-seen 7-day trial timestamp |
| `POST` | `/webhooks/creem` | Creem webhook JSON | Verifies `creem-signature` HMAC-SHA256 for refund/order audit |

## Generate a Production Ed25519 Keypair (Out-of-Band)
Run this on your secure machine (never commit `private.pem`):
```bash
openssl genpkey -algorithm ED25519 -out private.pem
openssl pkey -in private.pem -pubout -out public.pem
base64 -w 0 private.pem   # -> set as ED25519_PRIVATE_KEY_B64 in production env
```
Copy `public.pem` into `EMBEDDED_PUBLIC_KEY_PEM` in `server/src/modules/licensing/constants.ts`.

## Deploy (Docker / Fly.io / Railway / VPS)
```bash
docker build -t webcamo-license-server ./license-server
docker run -d --name webcamo-license -p 8787:8787 \
  -e LICENSE_PROVIDER=creem \
  -e CREEM_API_KEY=... \
  -e CREEM_WEBHOOK_SECRET=... \
  -e ED25519_PRIVATE_KEY_B64=... \
  -v webcamo-license-data:/app/data \
  webcamo-license-server
```
Put behind TLS (Cloudflare / Caddy / Fly proxy) at `https://license.webcamo.app`.
