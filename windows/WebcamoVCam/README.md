# WebcamoVCam: the Windows camera

`WebcamoVCam.dll` is a Media Foundation media source; `webcamo-vcam-ctl.exe` registers it, keeps the camera alive and can test it. Design and reasons: `docs/design/106-frame-feed.md`.

- **Windows 11 only** (build 22000, `MFCreateVirtualCamera`).
- Registered in `HKLM` by the installer, so installing asks for administrator rights once.
- Pictures come from the desktop daemon on `127.0.0.1:47801` (`native/framefeed`).
- NV12 at 720p, 1080p and 4K, 24 to 120 fps, scaled to what the call asks for.

```powershell
cmake -S windows/WebcamoVCam -B windows/WebcamoVCam/build -A x64
cmake --build windows/WebcamoVCam/build --config Release
windows\WebcamoVCam\build\Release\webcamo-vcam-ctl.exe --register   # as administrator
windows\WebcamoVCam\build\Release\webcamo-vcam-ctl.exe --probe 1920x1080@30   # while Webcamo runs
```
