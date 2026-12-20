# macOS: build, signing and what to check
Design and reasons: [106-frame-feed.md](./106-frame-feed.md). macOS 13 or later, Intel and Apple silicon.

## What CI proves on every push (`ci.yml`, job `mac-camera`)
- The camera extension and the activator compile for both processors.
- The extension's own code gets the desktop's frames: sizes, colours, rates, a size change during a call, start and stop.
- The packaged app, unsigned, starts with a fake iPhone and its picture comes out of the frame feed with the bundled ffmpeg.

**Not proven anywhere yet:** macOS loading the extension, and the camera showing up in other programs. Both need a Developer ID signature.

## Steps only Mohamed can do

### 1. Apple Developer website (once)
Certificates, Identifiers & Profiles:
- [ ] **Identifiers**, add two App IDs (macOS):
  - `com.webcamo.desktop`, with the capability **System Extension**.
  - `com.webcamo.desktop.camera-extension`, with **App Groups**.
- [ ] **Certificates**: a **Developer ID Application** certificate, installed in the login keychain of the Mac.
- [ ] **Profiles**, type **Developer ID**: one for `com.webcamo.desktop` (and one for the extension if Apple asks for it when signing). Download them.
- [ ] appleid.apple.com: an **app-specific password** for notarization, or an App Store Connect API key.

### 2. Build on the Mac
Needs Xcode (or its command line tools with `notarytool`). `scripts/setup-mac.sh` checks/installs `node@22` and `nasm` via Homebrew automatically. In the same Terminal window, fill in your own values; never commit them:

```bash
export APPLE_TEAM_ID="XXXXXXXXXX"
export APPLE_SIGN_IDENTITY="Developer ID Application: Your Name (XXXXXXXXXX)"
export WEBCAMO_MAC_PROVISIONING_PROFILE="$HOME/Downloads/Webcamo_Developer_ID.provisionprofile"
export APPLE_ID="you@example.com"
export APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"
```

```bash
./scripts/setup-mac.sh
```

When those `APPLE_*` variables are set, `scripts/setup-mac.sh` calls `desktop/scripts/mac-sign-and-notarize.sh`, which builds the server, the extension (`macos/build.sh`), ffmpeg, adb, and the DMG, signs, notarizes, and checks with `codesign` and `spctl`. (Without `APPLE_*` variables, `./scripts/setup-mac.sh` builds an unsigned local DMG for testing only — the camera extension will not load in other apps.) If you got a profile for the extension, also set `WEBCAMO_MAC_EXTENSION_PROFILE` to its path first.

If macOS answers "Missing entitlement" or "invalid signature" although everything is signed, look at App Groups first: Apple's sample gives the group (`<team>.com.webcamo.desktop`) to the app as well, here only the extension has it.

The version in `desktop/package.json` must grow with every release: macOS keeps the old extension when the number is the same.

### 3. On the Mac
- [ ] Drag Webcamo from the DMG into **Applications** and open it from there. macOS refuses the camera from anywhere else; the dashboard says so.
- [ ] Allow it: System Settings → General → Login Items & Extensions → Camera Extensions → Webcamo.
- [ ] This line must say `[activated enabled]`:

```bash
systemextensionsctl list
```

- [ ] iPhone on the cable: nothing else to install. **Webcamo** is in the camera list of FaceTime, Chrome (Meet), Zoom, Teams and OBS, and the picture is live.
- [ ] Change resolution and fps during a call; pull the cable and plug it in again.
- [ ] Open the app on a second Mac: no Gatekeeper warning.

If the camera does not appear, send the output of:

```bash
log show --last 10m --predicate 'subsystem == "com.webcamo.desktop.camera-extension" OR process == "sysextd"' --info
```
