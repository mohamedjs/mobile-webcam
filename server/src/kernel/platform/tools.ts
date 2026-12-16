import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Tool = 'ffmpeg' | 'adb' | 'iproxy' | 'idevice_id' | 'ideviceinfo';

const found = new Map<Tool, string>();

/**
 * The program to run: the copy that ships with the app (resources/tools), so
 * that installing Webcamo is enough, or the one on PATH (Linux packages depend
 * on it; also development).
 */
export function tool(name: Tool): string {
  let path = found.get(name);
  if (path === undefined) {
    const here = typeof __dirname === 'string' ? __dirname : dirname(fileURLToPath(import.meta.url));
    const dir = process.env.WEBCAMO_TOOLS_DIR ?? join(here, '..', 'tools');
    const bundled = join(dir, process.platform === 'win32' ? `${name}.exe` : name);
    path = existsSync(bundled) ? bundled : name;
    found.set(name, path);
  }
  return path;
}
