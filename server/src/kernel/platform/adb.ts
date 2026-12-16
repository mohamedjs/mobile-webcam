import { execFile } from 'node:child_process';
import net from 'node:net';
import { promisify } from 'node:util';
import { tool } from './tools.js';

const run = promisify(execFile);
const SERVER_PORT = Number(process.env.ANDROID_ADB_SERVER_PORT) || 5037;

/** Was a server already there (Android Studio, a terminal)? Then it is not ours to stop. */
let foreignServer: Promise<boolean> | null = null;

function serverRunning(): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect(SERVER_PORT, '127.0.0.1');
    const done = (up: boolean) => { s.destroy(); resolve(up); };
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
    s.setTimeout(1000, () => done(false));
  });
}

/** Every adb call goes through here. Without windowsHide each poll opens a console window. */
export async function adb(args: string[], timeout = 5000): Promise<string> {
  await (foreignServer ??= serverRunning());
  const { stdout } = await run(tool('adb'), args, { timeout, windowsHide: true });
  return stdout;
}

/**
 * adb leaves a background server behind. The one started by our own copy must
 * end with the app: it would keep a file of the installation open.
 */
export async function stopAdb(): Promise<void> {
  if (tool('adb') === 'adb' || !foreignServer || (await foreignServer)) return;
  await run(tool('adb'), ['kill-server'], { timeout: 3000, windowsHide: true }).catch(() => {});
  foreignServer = null;
}
