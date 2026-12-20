'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * ffmpeg and adb go next to the server, so nothing else has to be installed.
 * Linux packages depend on the distribution's own. They come from
 * packaging/tools; WEBCAMO_REQUIRE_TOOLS=1 makes a missing one an error.
 */
function copyTools(context) {
  const windows = context.electronPlatformName === 'win32';
  if (!windows && context.electronPlatformName !== 'darwin') return;
  const from = path.join(context.packager.projectDir, 'tools', windows ? 'win-x64' : 'mac');
  const resources = windows
    ? path.join(context.appOutDir, 'resources')
    : path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources');
  const missing = ['ffmpeg', 'adb'].filter((t) => !fs.existsSync(path.join(from, windows ? `${t}.exe` : t)));
  if (missing.length) {
    const msg = `[after-pack] ${missing.join(' and ')} not found in ${from}; see packaging/tools`;
    if (process.env.WEBCAMO_REQUIRE_TOOLS === '1') throw new Error(msg);
    console.warn(`${msg}. The app will look for it on PATH.`);
    if (!fs.existsSync(from)) return;
  }
  fs.cpSync(from, path.join(resources, 'tools'), { recursive: true });
  console.log(`[after-pack] Bundled tools -> ${path.join(resources, 'tools')}`);
}

/**
 * electron-builder afterPack hook.
 *
 * On macOS: embeds the prebuilt CoreMediaIO camera system extension into
 *   Webcamo.app/Contents/Library/SystemExtensions/com.webcamo.desktop.camera-extension.systemextension
 * and copies a Developer ID provisioning profile (when provided via env) to
 *   Webcamo.app/Contents/embedded.provisionprofile.
 *
 * Env vars (all optional for unsigned CI; required for signed release builds):
 * - WEBCAMO_MAC_EXTENSION_PATH       override path to com.webcamo.desktop.camera-extension.systemextension
 * - WEBCAMO_MAC_PROVISIONING_PROFILE path to Developer ID .provisionprofile for com.webcamo.desktop
 * - WEBCAMO_REQUIRE_MAC_EXTENSION=1  fail the build if the .systemextension is missing
 */
module.exports = async function afterPack(context) {
  const projectRoot = path.resolve(context.packager.projectDir, '..');
  copyTools(context);

  if (context.electronPlatformName === 'win32') {
    const vcamDir = process.env.WEBCAMO_WIN_VCAM_DIR
      ? path.resolve(process.env.WEBCAMO_WIN_VCAM_DIR)
      : path.join(projectRoot, 'windows', 'WebcamoVCam', 'build', 'Release');
    const dllPath = path.join(vcamDir, 'WebcamoVCam.dll');
    const ctlPath = path.join(vcamDir, 'webcamo-vcam-ctl.exe');

    if (!fs.existsSync(dllPath)) {
      const msg =
        `[after-pack] WebcamoVCam.dll not found at ${dllPath}. ` +
        'Build windows/WebcamoVCam with CMake + MSVC on Windows before packaging a release.';
      if (process.env.WEBCAMO_REQUIRE_WIN_VCAM === '1') {
        throw new Error(msg);
      }
      console.warn(`${msg} Continuing without embedded Windows virtual camera DLL.`);
      return;
    }

    const destDir = path.join(context.appOutDir, 'resources', 'vcam');
    fs.mkdirSync(destDir, { recursive: true });
    fs.copyFileSync(dllPath, path.join(destDir, 'WebcamoVCam.dll'));
    console.log(`[after-pack] Embedded Windows MF virtual camera DLL -> ${destDir}`);
    if (fs.existsSync(ctlPath)) {
      fs.copyFileSync(ctlPath, path.join(destDir, 'webcamo-vcam-ctl.exe'));
      console.log(`[after-pack] Embedded webcamo-vcam-ctl.exe -> ${destDir}`);
    }
    return;
  }

  if (context.electronPlatformName !== 'darwin') {
    return;
  }

  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = path.join(context.appOutDir, appName);

  const extSource = process.env.WEBCAMO_MAC_EXTENSION_PATH
    ? path.resolve(process.env.WEBCAMO_MAC_EXTENSION_PATH)
    : path.join(projectRoot, 'macos', 'out', 'com.webcamo.desktop.camera-extension.systemextension');

  if (!fs.existsSync(extSource)) {
    const msg =
      `[after-pack] com.webcamo.desktop.camera-extension.systemextension not found at ${extSource}. ` +
      'Run `macos/build.sh` on macOS before packaging a signed release.';
    if (process.env.WEBCAMO_REQUIRE_MAC_EXTENSION === '1') {
      throw new Error(msg);
    }
    console.warn(`${msg} Continuing without embedded CMIO extension (unsigned/dev build).`);
    return;
  }

  const extDestDir = path.join(appPath, 'Contents', 'Library', 'SystemExtensions');
  // macOS looks the extension up by its bundle id: with any other folder name it
  // answers "Extension not found in App bundle".
  const extDest = path.join(extDestDir, 'com.webcamo.desktop.camera-extension.systemextension');
  fs.mkdirSync(extDestDir, { recursive: true });
  fs.rmSync(extDest, { recursive: true, force: true });
  fs.cpSync(extSource, extDest, { recursive: true, verbatimSymlinks: true });
  console.log(`[after-pack] Embedded CMIO extension -> ${extDest}`);

  // The module that asks macOS to switch the extension on; main.js loads it.
  const nativeDir = path.join(appPath, 'Contents', 'Resources', 'native');
  fs.mkdirSync(nativeDir, { recursive: true });
  fs.copyFileSync(path.join(path.dirname(extSource), 'activator.node'), path.join(nativeDir, 'activator.node'));

  const profilePath = process.env.WEBCAMO_MAC_PROVISIONING_PROFILE;
  if (profilePath) {
    const resolvedProfile = path.resolve(profilePath);
    if (!fs.existsSync(resolvedProfile)) {
      throw new Error(`[after-pack] Provisioning profile not found: ${resolvedProfile}`);
    }
    const profileDest = path.join(appPath, 'Contents', 'embedded.provisionprofile');
    fs.copyFileSync(resolvedProfile, profileDest);
    console.log(`[after-pack] Embedded provisioning profile -> ${profileDest}`);
  }
};
