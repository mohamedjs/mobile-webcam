# Windows Virtual Camera & Installer Checklist

> `WebcamoVCam.dll` requires the Windows 10/11 SDK (`mfvirtualcamera.h`, SDK 10.0.22000+) and MSVC, which are not installed on this Linux machine. Build via GitHub Actions (`windows-vcam.yml`) or directly on Windows 11.

## 1. Automated CI Build & Verification (No Local Windows PC Required)
- [ ] Run the GitHub Actions workflow `.github/workflows/windows-vcam.yml` (auto-triggers on push/PR touching `windows/WebcamoVCam/` or via **Actions → Windows Virtual Camera & Installer → Run workflow**).
- [ ] Confirm all steps pass:
  1. CMake + Visual Studio 2022 compiles `WebcamoVCam.dll` and `webcamo-vcam-ctl.exe`.
  2. `regsvr32 /s /n /i:user WebcamoVCam.dll` registers `HKCU\Software\Classes\CLSID\{9B4A2F7E-3C81-4D5A-A6E2-71C8F0B43E91}` cleanly and unregisters cleanly.
  3. `electron-builder --win nsis` embeds both binaries in `resources/vcam/` (`WEBCAMO_REQUIRE_WIN_VCAM=1`) and produces `Webcamo-Setup-*.exe`.

## 2. Local Build on Windows 11 (Optional)
```powershell
cmake -S windows/WebcamoVCam -B windows/WebcamoVCam/build -G "Visual Studio 17 2022" -A x64
cmake --build windows/WebcamoVCam/build --config Release
npm ci
npm run build
cd desktop
npm ci
$env:WEBCAMO_REQUIRE_WIN_VCAM = "1"
npm run dist -- --win nsis --publish never
```

## 3. Code Signing (Azure Trusted Signing — Recommended for SmartScreen)
- [ ] Provision an **Azure Trusted Signing** account + certificate profile (gives immediate Windows SmartScreen reputation).
- [ ] Add `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TRUSTED_SIGNING_ENDPOINT`, `AZURE_TRUSTED_SIGNING_ACCOUNT`, and `AZURE_TRUSTED_SIGNING_CERT_PROFILE` to GitHub Actions secrets (never commit credentials).
- [ ] Sign `WebcamoVCam.dll`, `webcamo-vcam-ctl.exe`, `Webcamo.exe`, and `Webcamo-Setup-*.exe` in `.github/workflows/release.yml` before uploading release assets.

## 4. On-Device Verification (Windows 11 & Windows 10 22H2+)
- [ ] Install `Webcamo-Setup-*.exe` as a standard (non-admin) user — verify zero UAC elevation prompt.
- [ ] Run `resources\vcam\webcamo-vcam-ctl.exe --check` — verify `OK: MFCreateVirtualCamera available`.
- [ ] Launch Webcamo and verify **Webcamo** appears in Windows Camera app, Zoom, Google Meet, Microsoft Teams, Discord, and OBS without installing OBS Virtual Camera or UnityCapture.
- [ ] Wire desktop ffmpeg raw NV12 pipe writer to `Local\WebcamoFrameRing` (shared memory layout in `windows/WebcamoVCam/include/WebcamoSharedMemory.h`) and verify live video frames render end-to-end.
- [ ] Uninstall via Windows Apps & Features and verify `HKCU\Software\Classes\CLSID\{9B4A2F7E-3C81-4D5A-A6E2-71C8F0B43E91}` is cleanly removed.
