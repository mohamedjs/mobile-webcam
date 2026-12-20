# Windows: build, signing and what to check
Design and reasons: [106-frame-feed.md](./106-frame-feed.md). **Windows 11 only** (the camera API does not exist on Windows 10).

## What CI proves on every push (`windows-vcam.yml`)
- The driver compiles for x64 and ARM64.
- On Windows 11 and Windows Server 2025, the Windows camera service loads it and a program opens the camera: standby card, 1080p30, 720p30, 720p60, right colours, a size change during a call.
- The real installer: installs, the app creates the camera, upgrades while the camera is in use, removes everything.

Not covered by CI: a phone on a cable, Zoom/Meet/Teams/OBS, SmartScreen.

## Build on a Windows 11 PC (optional)
```powershell
cmake -S windows/WebcamoVCam -B windows/WebcamoVCam/build -A x64
cmake --build windows/WebcamoVCam/build --config Release
npm ci; npm run build
cd desktop; npm ci
$env:WEBCAMO_REQUIRE_WIN_VCAM = "1"
npm run dist -- --win nsis --publish never
```

## Code signing (Azure Trusted Signing, for SmartScreen)
- [ ] Create an Azure Trusted Signing account and certificate profile.
- [ ] Add `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TRUSTED_SIGNING_ENDPOINT`, `AZURE_TRUSTED_SIGNING_ACCOUNT`, `AZURE_TRUSTED_SIGNING_CERT_PROFILE` to GitHub Actions secrets.
- [ ] Sign `WebcamoVCam.dll`, `webcamo-vcam-ctl.exe`, `Webcamo.exe` and the setup in `release.yml`.

## On a real Windows 11 PC
- [ ] Install. Windows asks for administrator rights **once**: the camera is registered for the whole computer.
- [ ] iPhone: install "Apple Devices" from the Microsoft Store (free). Its USB service cannot be shipped with another app. The dashboard shows the link when it is missing.
- [ ] Android: USB debugging on, accept the question on the phone.
- [ ] **Webcamo** is in the camera list of Windows Camera, Chrome (Meet), Zoom, Teams, Discord and OBS, and the picture is live.
- [ ] Change resolution and fps during a call: the call goes on.
- [ ] Pull the cable: the standby card shows; plug in again: the picture returns.
- [ ] If the camera does not appear: `"C:\Program Files\Webcamo\resources\vcam\webcamo-vcam-ctl.exe" --check`, and `--probe 1280x720@30` while Webcamo runs.
- [ ] Remove Webcamo in Settings: the camera is gone.
