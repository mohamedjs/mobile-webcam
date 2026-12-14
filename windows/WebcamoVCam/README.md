# WebcamoVCam — Windows Media Foundation Virtual Camera

Native C++20 Media Foundation virtual camera COM DLL (`WebcamoVCam.dll`) and session helper (`webcamo-vcam-ctl.exe`) using the Windows 11 / Windows 10 22H2+ `MFCreateVirtualCamera` API.

- **Zero OBS / UnityCapture required**
- **Zero kernel driver signing / zero admin UAC prompt** (registers per-user in `HKCU\Software\Classes\CLSID\{9B4A2F7E-3C81-4D5A-A6E2-71C8F0B43E91}` via `regsvr32 /s /n /i:user WebcamoVCam.dll`)
- **Supported NV12 output modes:** `1280×720@30`, `1920×1080@30`, `1920×1080@60`, `3840×2160@30`
- **Frame transport:** Double-buffered named shared memory (`Local\WebcamoFrameRing`, see `include/WebcamoSharedMemory.h`), falling back to a dark Obsidian standby frame when idle.

## Build (Windows 11 / Visual Studio 2022 + Windows SDK 10.0.22000+)

```powershell
cmake -S windows/WebcamoVCam -B windows/WebcamoVCam/build -G "Visual Studio 17 2022" -A x64
cmake --build windows/WebcamoVCam/build --config Release
```

Outputs:
- `windows/WebcamoVCam/build/Release/WebcamoVCam.dll`
- `windows/WebcamoVCam/build/Release/webcamo-vcam-ctl.exe`

When `electron-builder --win nsis` runs, `desktop/scripts/after-pack.js` automatically embeds both artifacts into `resources/vcam/`, and `desktop/build/windows/installer.nsh` registers/unregisters the COM DLL per-user during install/uninstall.
