# macOS Build, Signing & Notarization Checklist

> Cannot be built or signed on Linux — run these steps on macOS with Xcode 15+ and an Apple Developer Program account.

## 1. Apple Developer Portal Setup (One-Time)
- [ ] Create/confirm App IDs under your team (e.g. `575ZJY3Y9A`):
  - Host app: `com.webcamo.desktop` — enable capability **System Extension** (`com.apple.developer.system-extension.install`).
  - Camera extension: `com.webcamo.desktop.camera-extension` — enable **System Extension** (CMIO Camera Extension).
- [ ] Request Apple approval for the **Developer ID** distribution entitlement `com.apple.developer.system-extension.install` (Apple Developer → Account → Certificates, Identifiers & Profiles → Additional Capabilities).
- [ ] Create and download two **Developer ID Application** provisioning profiles:
  - `Webcamo_Developer_ID.provisionprofile` for `com.webcamo.desktop`
  - `WebcamoExtension_Developer_ID.provisionprofile` for `com.webcamo.desktop.camera-extension`
- [ ] Ensure your `Developer ID Application` certificate is installed in the macOS login Keychain (or export `.p12` for CI `CSC_LINK` + `CSC_KEY_PASSWORD`).
- [ ] Create an App-Specific Password at `appleid.apple.com` (or an App Store Connect API Key `.p8`) for `xcrun notarytool`.

## 2. Build & Embed `WebcamoExtension.systemextension`
Export credentials via environment variables (**never commit secrets or `.p12`/`.p8`/`.provisionprofile` files**):

```bash
export APPLE_TEAM_ID="YOUR_TEAM_ID"
export APPLE_SIGN_IDENTITY="Developer ID Application: Your Name (YOUR_TEAM_ID)"
export WEBCAMO_MAC_PROVISIONING_PROFILE="$HOME/Downloads/Webcamo_Developer_ID.provisionprofile"
export APPLE_ID="you@example.com"
export APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"
```

Run the end-to-end build, embed, sign, and notarize script:

```bash
bash desktop/scripts/mac-sign-and-notarize.sh
```

What it does automatically:
1. Builds `@mobile-webcam/shared`, `@mobile-webcam/licensing`, and `server/dist/webcamo-bundle.cjs`.
2. Regenerates `macos/Webcamo.xcodeproj` with aligned bundle IDs (`com.webcamo.desktop` and `com.webcamo.desktop.camera-extension`) and compiles a universal (`arm64` + `x86_64`) `WebcamoExtension.systemextension`.
3. Runs `electron-builder --mac dmg`:
   - `desktop/scripts/after-pack.js` embeds `WebcamoExtension.systemextension` into `Webcamo.app/Contents/Library/SystemExtensions/` and copies `embedded.provisionprofile`.
   - `desktop/scripts/after-sign.js` signs the embedded extension + outer `Webcamo.app` with `desktop/build/macos/entitlements.mac.plist`, submits to `xcrun notarytool`, and staples the ticket.
4. Verifies `codesign --verify --deep --strict` and `spctl --assess`.

## 3. On-Device Verification (macOS 13+)
- [ ] Drag `Webcamo.app` from `desktop/release/Webcamo-*.dmg` into `/Applications/` (macOS refuses to activate a `.systemextension` from outside `/Applications`).
- [ ] Launch `/Applications/Webcamo.app`; approve the camera extension in **System Settings → General → Login Items & Extensions → Camera Extensions**.
- [ ] Run `systemextensionsctl list` and confirm `com.webcamo.desktop.camera-extension` shows `[activated enabled]`.
- [ ] Connect a phone over USB and verify **Webcamo** appears and streams cleanly in Zoom, Google Meet, Microsoft Teams, OBS, and Photo Booth.
- [ ] Confirm `Webcamo.app` opens cleanly on a second Mac (or fresh user account) with zero Gatekeeper warnings.

## 4. Follow-Up Engineering Note (Phase 2 Extension Upgrade)
- `macos/WebcamoExtension/MJPEGReader.swift` currently reads `http://127.0.0.1:8080/stream.mjpeg` at fixed 1080p30. Once Xcode testing is live on the Mac, upgrade `WebcamoDeviceSource.swift` to read processed frames from the desktop daemon's local IPC / configured port (with Bearer token) and advertise 720p/1080p/4K @ 30/60fps.
