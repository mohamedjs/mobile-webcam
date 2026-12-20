'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

/**
 * electron-builder afterSign hook for macOS signing & notarization.
 *
 * Reads all credentials exclusively from environment variables (never committed):
 *   Option A (Apple ID + app-specific password):
 *     APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID
 *   Option B (App Store Connect API key):
 *     APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER
 *   Optional signing identity override for the embedded system extension:
 *     APPLE_SIGN_IDENTITY (e.g. "Developer ID Application: Name (TEAMID)")
 */
module.exports = async function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') {
    return;
  }

  if (process.env.CSC_IDENTITY_AUTO_DISCOVERY === 'false' || process.env.WEBCAMO_SKIP_NOTARIZE === '1') {
    console.log('[after-sign] Skipping macOS extension re-sign and notarization (unsigned/CI build).');
    return;
  }

  const projectRoot = path.resolve(context.packager.projectDir, '..');
  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = path.join(context.appOutDir, appName);
  const extPath = path.join(
    appPath,
    'Contents',
    'Library',
    'SystemExtensions',
    'com.webcamo.desktop.camera-extension.systemextension',
  );

  // If the CMIO extension is embedded and a Developer ID identity is supplied, ensure the
  // extension carries its own sandboxed entitlements and the host app seal matches.
  const identity = process.env.APPLE_SIGN_IDENTITY || process.env.CSC_NAME;
  if (identity && fs.existsSync(extPath)) {
    const extEntitlements = path.join(
      projectRoot,
      'macos',
      'out', // with the team id filled in by macos/build.sh
      'WebcamoExtension.entitlements',
    );
    const appEntitlements = path.join(
      context.packager.projectDir,
      'build',
      'macos',
      'entitlements.mac.plist',
    );
    console.log(`[after-sign] Signing embedded CMIO extension with ${identity}`);
    execFileSync(
      'codesign',
      [
        '--force',
        '--options',
        'runtime',
        '--timestamp',
        '--entitlements',
        extEntitlements,
        '--sign',
        identity,
        extPath,
      ],
      { stdio: 'inherit' },
    );
    execFileSync(
      'codesign',
      [
        '--force',
        '--options',
        'runtime',
        '--timestamp',
        '--entitlements',
        appEntitlements,
        '--sign',
        identity,
        appPath,
      ],
      { stdio: 'inherit' },
    );
  }

  const hasAppleId =
    Boolean(process.env.APPLE_ID) &&
    Boolean(process.env.APPLE_APP_SPECIFIC_PASSWORD) &&
    Boolean(process.env.APPLE_TEAM_ID);
  const hasApiKey =
    Boolean(process.env.APPLE_API_KEY) &&
    Boolean(process.env.APPLE_API_KEY_ID) &&
    Boolean(process.env.APPLE_API_ISSUER);

  if (!hasAppleId && !hasApiKey) {
    console.log('[after-sign] No Apple notarization env vars set; skipping notarytool submission.');
    return;
  }

  const tmpZip = path.join(os.tmpdir(), `Webcamo-notarize-${Date.now()}.zip`);
  try {
    console.log(`[after-sign] Archiving ${appPath} for Apple notarization...`);
    execFileSync('ditto', ['-c', '-k', '--keepParent', appPath, tmpZip], { stdio: 'inherit' });

    const notaryArgs = ['notarytool', 'submit', tmpZip, '--wait'];
    if (hasApiKey) {
      notaryArgs.push(
        '--key',
        process.env.APPLE_API_KEY,
        '--key-id',
        process.env.APPLE_API_KEY_ID,
        '--issuer',
        process.env.APPLE_API_ISSUER,
      );
    } else {
      notaryArgs.push(
        '--apple-id',
        process.env.APPLE_ID,
        '--password',
        process.env.APPLE_APP_SPECIFIC_PASSWORD,
        '--team-id',
        process.env.APPLE_TEAM_ID,
      );
    }

    console.log('[after-sign] Submitting to Apple notary service...');
    execFileSync('xcrun', notaryArgs, { stdio: 'inherit' });

    console.log('[after-sign] Stapling notarization ticket...');
    execFileSync('xcrun', ['stapler', 'staple', appPath], { stdio: 'inherit' });
  } finally {
    fs.rmSync(tmpZip, { force: true });
  }
};
