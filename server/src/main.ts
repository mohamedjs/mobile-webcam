import { execFile } from 'node:child_process';
import { adb, stopAdb } from './kernel/platform/adb.js';
import { tool } from './kernel/platform/tools.js';
import { promisify } from 'node:util';
import http from 'node:http';
import { createLogger } from './kernel/logging/logger.js';
import { ConfigModule } from './modules/config/index.js';
import { EventBus } from './kernel/events/EventBus.js';
import { buildApp } from './composition-root.js';
import { findVcamCtl } from './modules/video-device/infrastructure/WindowsCamera.js';
import { NativeWindowLauncher } from './modules/window/infrastructure/NativeWindowLauncher.js';

const run = promisify(execFile);

const WEBCAMO_VERSION = '0.2.2';

async function getVersion(): Promise<string> {
  return process.env.WEBCAMO_VERSION ?? WEBCAMO_VERSION;
}

async function isDaemonRunning(port: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/api/status`, { timeout: 1500 }, (res) => {
      resolve(res.statusCode === 200);
      res.resume();
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function runDoctor(controlPort: number): Promise<void> {
  console.log('webcamo doctor');
  console.log('==============');
  let pass = 0;
  let fail = 0;

  const ok = (msg: string) => { console.log(`\x1b[32m[PASS]\x1b[0m ${msg}`); pass++; };
  const bad = (msg: string, hint: string) => {
    console.log(`\x1b[31m[FAIL]\x1b[0m ${msg}`);
    console.log(`       → ${hint}`);
    fail++;
  };
  const info = (msg: string) => { console.log(`\x1b[33m[INFO]\x1b[0m ${msg}`); };

  // 1. ffmpeg
  try {
    await run(tool('ffmpeg'), ['-version'], { timeout: 3000 });
    ok('ffmpeg installed');
  } catch {
    bad('ffmpeg not found', 'Install ffmpeg (apt install ffmpeg / brew install ffmpeg / choco install ffmpeg)');
  }

  // 2. iOS iproxy
  try {
    await run('iproxy', ['--version'], { timeout: 3000 });
    ok('iproxy installed (iOS USB tunnel)');
  } catch {
    info('iproxy not found (optional if only using Android: apt install libusbmuxd-tools / brew install libimobiledevice)');
  }

  // 3. Android adb
  try {
    await adb(['version'], 3000);
    ok('adb installed (Android USB tunnel)');
  } catch {
    info('adb not found (optional if only using iOS: apt install adb / brew install android-platform-tools)');
  }

  // 4. Platform virtual camera
  if (process.platform === 'linux') {
    try {
      const { stdout } = await run('lsmod', [], { timeout: 3000 });
      if (stdout.includes('v4l2loopback')) {
        ok('v4l2loopback module loaded');
      } else {
        bad('v4l2loopback not loaded', 'Run: npm run setup:linux or sudo modprobe v4l2loopback');
      }
    } catch {
      bad('Could not inspect kernel modules', 'Ensure /proc/modules is readable');
    }
  } else if (process.platform === 'darwin') {
    info('macOS camera: open Webcamo from /Applications and allow the camera extension');
  } else if (process.platform === 'win32') {
    const ctl = findVcamCtl();
    if (!ctl) {
      bad('Webcamo camera driver not found', 'Install Webcamo again');
    } else {
      try {
        await run(ctl, ['--check'], { timeout: 10_000 });
        ok('Webcamo camera driver installed');
      } catch (e) {
        bad('Webcamo camera driver cannot start', String((e as { stderr?: string }).stderr || e).trim());
      }
    }
  }

  // 5. Desktop window browser
  const launcher = new NativeWindowLauncher({ log: createLogger({ level: 'silent', pretty: false }) });
  const chromium = launcher.findChromium();
  if (chromium) {
    ok(`Chromium app window runtime found: ${chromium}`);
  } else {
    info('No dedicated Chromium runtime found; will fallback to default browser');
  }

  // 6. Check running daemon
  const running = await isDaemonRunning(controlPort);
  if (running) {
    ok(`Webcamo daemon is actively running on 127.0.0.1:${controlPort}`);
  } else {
    info(`No daemon currently running on 127.0.0.1:${controlPort} (run: webcamo run)`);
  }

  console.log('==============');
  console.log(`${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.includes('--version') || args.includes('-v')) {
    const version = await getVersion();
    console.log(version);
    process.exit(0);
  }

  if (args.includes('--help') || args.includes('-h')) {
    console.log(`Usage: webcamo [command] [options]

Commands:
  run        Start the daemon and open the control window (default)
  doctor     Check the host for iproxy, adb, ffmpeg and the virtual camera device

Options:
  --no-window, --headless   Start without opening the desktop window
  -v, --version             Print the version
  -h, --help                Show this help`);
    process.exit(0);
  }

  // Bootstrap logger before config is readable
  const bootLog = createLogger({ level: 'info', pretty: process.stdout.isTTY });
  const bootBus = new EventBus(bootLog);

  const configModule = new ConfigModule({ log: bootLog, bus: bootBus });
  const config = await configModule.load();

  const command = args.find((a) => !a.startsWith('-')) ?? 'run';

  if (command === 'doctor') {
    await runDoctor(config.controlPort);
    process.exit(0);
  }

  const controlUrl = `http://127.0.0.1:${config.controlPort}`;
  const noWindow = args.includes('--no-window') || args.includes('--headless') || process.env.NODE_ENV === 'test';

  if (command === 'dashboard' || command === 'window' || command === 'run') {
    const running = await isDaemonRunning(config.controlPort);
    if (running) {
      if (!noWindow) {
        bootLog.info({ url: controlUrl }, 'Webcamo daemon already active; opening desktop window');
        const launcher = new NativeWindowLauncher({ log: bootLog });
        await launcher.openAppWindowOrBrowser(controlUrl);
      } else {
        bootLog.info({ url: controlUrl }, 'Webcamo daemon already active');
      }
      return;
    }
    if (!noWindow) {
      bootLog.info({ url: controlUrl }, 'Starting Webcamo daemon and opening desktop window');
    }
  }

  const log = createLogger({ level: config.logLevel, pretty: process.stdout.isTTY });
  const app = buildApp(configModule, config, log);

  log.info(
    { video: app.video.path, control: config.controlPort },
    'mobile_webcam starting',
  );

  // Create virtual camera device BEFORE anything can consume it. Chrome enumerates
  // devices at page load, so it must exist before the user opens a tab.
  if (!config.directMode) {
    try {
      await app.video.ensure();
    } catch (e) {
      log.error({ err: e }, 'video device unavailable — run: npm run setup:linux');
    }
  }

  await app.licensing.start();
  await app.api.start(config.controlPort);
  app.telemetry.start();
  app.discovery.start();

  // Reverse of startup order.
  app.shutdown.register('api', () => app.api.stop());
  app.shutdown.register('video', () => app.video.shutdown());
  app.shutdown.register('adb', stopAdb);
  app.shutdown.register('licensing', () => app.licensing.stop());
  app.shutdown.register('telemetry', () => app.telemetry.stop());
  app.shutdown.register('discovery', () => app.discovery.stop());
  app.shutdown.register('pipeline', () => app.pipeline.shutdown());
  app.shutdown.register('tunnel', () => app.tunnel.close('shutdown'));
  app.shutdown.install();
  // Windows has no SIGTERM, so the desktop shell closes our stdin instead. It
  // also closes when the shell crashes; without this ffmpeg and the tunnels
  // would stay behind.
  if (process.env.WEBCAMO_EXIT_ON_STDIN_CLOSE === '1') {
    process.stdin.on('end', () => void app.shutdown.shutdown('stdin closed').then(() => process.exit(0)));
    process.stdin.on('error', () => {});
    process.stdin.resume();
  }

  log.info(`control UI: ${controlUrl}`);

  // Open native app window unless running headless or explicitly suppressed
  if (!noWindow) {
    try {
      await app.window.openAppWindowOrBrowser(controlUrl);
    } catch (err) {
      log.warn({ err }, 'Could not open native window; open browser manually at ' + controlUrl);
    }
  }
}

main().catch((e) => {
  console.error('fatal:', e);
  process.exit(1);
});
