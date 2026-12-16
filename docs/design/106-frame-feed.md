# 106 — Frame feed: how the picture reaches the Windows and macOS cameras
Status: Windows proven in CI on Windows 11; macOS code proven in CI, not yet loaded by macOS (needs signing).     Builds on: 105-pro-controls.md

## 1. Why the old design could not work (Windows)
Checked against Microsoft's documentation and samples on 2026-12-16:
- `MFCreateVirtualCamera` needs **Windows 11 (build 22000)**. Our texts said Windows 10 22H2.
- The camera DLL is loaded by the Frame Server services (session 0, LocalService and LocalSystem), not by Webcamo. So:
  - it must be registered in **HKLM** and sit in a folder services can read. A per-user `HKCU` registration is not seen. Installing therefore asks for administrator rights once.
  - `Local\WebcamoFrameRing` is a name inside the user's session; session 0 has its own `Local\`. Nothing wrote to it anyway.
- `webcamo-vcam-ctl --hold` must run for the camera to exist, and nothing started it.

Sources: learn.microsoft.com `nf-mfvirtualcamera-mfcreatevirtualcamera`, learn.microsoft.com `frame-server-custom-media-source`, github.com/microsoft/Windows-Camera `Samples/VirtualCamera`, github.com/smourier/VCamSample.

## 2. Transport: loopback TCP, desktop is the server
`ffmpeg -f rawvideo (NV12) pipe:1` -> daemon `FrameFeed` -> `127.0.0.1:47801` -> camera process.

Why this one:
- Same on both systems. The macOS extension is sandboxed but already has `network.client`; a Windows service account can open a loopback socket without ACL work. Named pipes need an ACL on Windows and do not exist on macOS; a CMIO sink stream would need native code inside Electron.
- One reader (`native/framefeed`, C++ with a C interface) serves the Windows DLL and the macOS extension, and it compiles and runs on Linux, so it is tested here against the real daemon code.
- Raw frames: no second encode, no added delay. 1080p60 is 187 MB/s.

### Wire format (little endian)
Client to server, 16 bytes, first thing after connecting and again whenever the consumer's format changes:
`"WCF1"`, width, height, fps (u32 each; 0 0 0 = only looking).

Server to client, per frame: 32-byte header then NV12 payload:
`"WCFR"`, headerBytes=32, width, height, fps, flags (bit 0 = standby), payloadBytes, sequence.

### Rules
- The server keeps only the newest frame for a slow client; it never queues.
- On connect the client gets the current frame at once (live or standby), so it learns the current size.
- Standby is sent once. The reader repeats the last frame by itself.
- The desktop always sends the size and rate chosen in the dashboard. **The reader** scales (with black bars) and thins out frames to what the call negotiated. A call therefore survives any change, and two programs may use different sizes. The dashboard is told the call's size and shows "Your call keeps ...".
- Without the daemon the reader gives a dark frame and reconnects every 500 ms.

### Who can read it
Any program on this computer can connect, as with the dashboard port and with the camera itself. Web pages cannot: the server closes a connection whose first bytes are not `WCF1`.

## 3. Windows pieces
- `WebcamoVCam.dll`: media source, registered in HKLM by `webcamo-vcam-ctl --register` from the installer.
- `webcamo-vcam-ctl --hold`: started by the daemon, owns the camera for as long as its stdin is open.
- `webcamo-vcam-ctl --probe WxH@fps`: opens the camera like a call does and reports what it received.
- Windows has no SIGTERM: the desktop shell closes the daemon's stdin to ask for a clean exit.
- Windows gives a camera to **one program at a time**. So the dashboard never opens it: its preview gets the same frames, smaller, over `/api/preview`. Windows 11 24H2 can let several programs share a camera: Settings > Bluetooth & devices > Cameras > Webcamo > Advanced.

## 4. macOS pieces
- `WebcamoExtension`: camera extension, reads the feed with the shared reader. Publishes 4:2:0 at 1080p, 720p, 4K and 360p, 24 to 120 fps.
- `activator.node`: macOS installs a system extension only when the app that contains it asks. Electron has no call for that; nothing asked before.
- `macos/build.sh` uses the plain compilers. The Xcode project only existed to wrap these files in a second app.
- A CMIO sink stream (the app pushes frames into the extension) was the other choice. It needs native capture code inside Electron and would be a second transport to test.

## 5. Nothing else to install
| | Windows | macOS | Linux (.deb) |
|---|---|---|---|
| ffmpeg | ours, inside the app | ours, inside the app | package dependency |
| iPhone over USB | our own client + Apple's service (free "Apple Devices" app, once) | our own client + built into macOS | `usbmuxd`, `iproxy` |
| Android over USB | adb, inside the app | adb, inside the app | package dependency |

- **ffmpeg**: built from the official source by `packaging/tools/build-ffmpeg.sh`, LGPL 2.1, decoders and filters we use only. Licence, source link and configure line ship next to it. `eq` is GPL-only, so the look uses `lutyuv`.
- **iPhone on Windows**: Apple's USB driver and service may not be shipped by others. The dashboard shows the Store link when it is missing.
- **adb**: Google's own build, version and checksum fixed in `packaging/tools/fetch-adb.sh`. Apache 2.0, with libusb under LGPL 2.1; the notices ship next to it. If a server from Android Studio already runs, we use it and leave it alone; our own ends with the app.
