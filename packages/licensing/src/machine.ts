import crypto from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { arch, hostname, platform } from 'node:os';
import { join } from 'node:path';

/** Deterministically hash a raw machine identifier into a 64-char hex digest. */
export function hashMachineId(raw: string): string {
  return crypto.createHash('sha256').update(`webcamo-machine-v1:${raw}`).digest('hex');
}

function readOsMachineId(): string | null {
  if (process.platform === 'linux') {
    for (const p of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
      try {
        const v = readFileSync(p, 'utf8').trim();
        if (v.length >= 8) return v;
      } catch {
        // continue
      }
    }
  } else if (process.platform === 'darwin') {
    try {
      const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], {
        encoding: 'utf8',
        timeout: 2000,
      });
      const m = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(out);
      if (m?.[1]) return m[1].trim();
    } catch {
      // fall back to persisted salt
    }
  } else if (process.platform === 'win32') {
    try {
      const out = execFileSync(
        'reg',
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
        { encoding: 'utf8', timeout: 2000, windowsHide: true },
      );
      const m = /MachineGuid\s+REG_SZ\s+(\S+)/i.exec(out);
      if (m?.[1]) return m[1].trim();
    } catch {
      // fall back to persisted salt
    }
  }
  return null;
}

function loadOrCreateFallbackId(dataDir: string): string {
  const file = join(dataDir, 'machine-id');
  try {
    if (existsSync(file)) {
      const existing = readFileSync(file, 'utf8').trim();
      if (existing.length >= 16) return existing;
    }
  } catch {
    // recreate
  }
  const generated = crypto.randomBytes(24).toString('hex');
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, generated, { mode: 0o600 });
  } catch {
    // non-fatal; still deterministic within process
  }
  return generated;
}

/**
 * Computes a stable, privacy-preserving SHA-256 fingerprint for this machine.
 * Never transmits raw OS IDs or hostnames — only the salted SHA-256 digest.
 */
export function computeMachineFingerprint(opts: {
  dataDir?: string;
  overrideRawId?: string;
} = {}): string {
  const raw =
    opts.overrideRawId ??
    readOsMachineId() ??
    (opts.dataDir ? loadOrCreateFallbackId(opts.dataDir) : `${platform()}:${arch()}:${hostname()}`);
  return hashMachineId(`${platform()}:${arch()}:${raw}`);
}
