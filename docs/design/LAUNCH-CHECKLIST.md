# Webcamo Launch Checklist (Mohamed's Action Items)

Everything buildable and verifiable on Linux is already implemented, tested, and committed on `feat/glass-redesign`. Below is the exact, ordered list of steps that require your personal accounts, Mac, or Windows machine.

---

## 1. Payment Provider (Creem.io)
- [ ] Create a **Creem.io** account and connect payouts.
- [ ] Publish your legal pages first (`site/terms.html`, `site/privacy.html`, `site/refund.html` — already built in `site/`) so Creem can approve the store.
- [ ] Create one one-time product: **Webcamo Pro (Lifetime)** — **$30 USD**, license key generation **enabled**, activation limit **3 devices**.
- [ ] Copy:
  - Product checkout URL (e.g. `https://www.creem.io/payment/prod_...`)
  - `CREEM_API_KEY`
  - `CREEM_WEBHOOK_SECRET` (configure webhook endpoint `https://license.<your-domain>/webhooks/creem` after Step 3).

## 2. Production Ed25519 License Keypair
- [ ] Generate a fresh production Ed25519 keypair offline (never commit the private key):
  ```bash
  openssl genpkey -algorithm ED25519 -out webcamo-license-private.pem
  openssl pkey -in webcamo-license-private.pem -pubout -out webcamo-license-public.pem
  ```
- [ ] Keep `webcamo-license-private.pem` strictly in your secret manager / server env (`LICENSE_PRIVATE_KEY_PEM`).
- [ ] Paste the contents of `webcamo-license-public.pem` into `EMBEDDED_PUBLIC_KEY_PEM` in `server/src/modules/licensing/constants.ts`.

## 3. Deploy `license-server/` + Domain
- [ ] Provision a host with HTTPS (Fly.io, Railway, Render, or VPS + Caddy/Nginx) using `license-server/Dockerfile`.
- [ ] Point DNS (e.g. `license.webcamo.app`) to the service.
- [ ] Set production environment variables (see `license-server/.env.example`):
  - `PORT=8787`
  - `LICENSE_PROVIDER=creem`
  - `CREEM_API_KEY=<from step 1>`
  - `CREEM_WEBHOOK_SECRET=<from step 1>`
  - `LICENSE_PRIVATE_KEY_PEM=<from step 2>`
  - `TRIAL_STORE_PATH=/data/trials.json` (mount a persistent volume at `/data`)
- [ ] Smoke-test `GET https://license.<your-domain>/health` and a test license activation/deactivation.

## 4. Wire Production URLs & Deploy Website
- [ ] Update the single config constants:
  - `server/src/modules/licensing/constants.ts`: set `BUY_PRO_URL` (`https://<your-site>/#pricing`) and `LICENSE_SERVER_URL` (`https://license.<your-domain>`).
  - `site/index.html`: set `PRO_CHECKOUT_URL` to your live Creem checkout URL from Step 1.
- [ ] Rebuild (`npm run build && bash site/build.sh`) and publish `site/` (GitHub Pages or your custom domain).

## 5. macOS Build, Signing & Notarization (On Your Mac)
- [ ] Follow [`MACOS-BUILD-CHECKLIST.md`](./MACOS-BUILD-CHECKLIST.md): App IDs, certificate, profile, then one script.

## 6. Windows Signing and a Real PC
- [ ] Follow [`WINDOWS-BUILD-CHECKLIST.md`](./WINDOWS-BUILD-CHECKLIST.md): Azure Trusted Signing, then try the installer on a Windows 11 PC. Windows 10 is not supported.

## 7. Mobile App Store Submissions (Free Companion Apps)
- [ ] **Apple App Store Connect (`mobile/`):** build signed iOS archive on Mac (`com.mobilewebcam.app` or unified bundle ID), confirm camera-only privacy label (`NSCameraUsageDescription` only, zero microphone, zero IAP/external checkout links), upload screenshots from iOS Simulator/iPhone, and submit.
- [ ] **Google Play Console (`mobile/`):** generate production Android upload keystore (never commit), build signed `.aab`, upload screenshots (`docs/design/screenshots/mobile/android-*.png` or updated device captures), confirm camera-only permissions (`CAMERA`, zero `RECORD_AUDIO`, zero billing/links), and submit.

## 8. Ship `v1.0.0`
- [ ] Merge `feat/glass-redesign` → `main` after review.
- [ ] Add CI release secrets (`MACOS_CSC_LINK`, `MACOS_CSC_KEY_PASSWORD`, `APPLE_*`, `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`).
- [ ] Tag `v1.0.0` and publish the GitHub Release; confirm signed DMG, Windows NSIS EXE, and Linux `.deb` attach cleanly and update download links on `site/index.html`.
