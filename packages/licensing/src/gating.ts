/**
 * One plan: the whole app works during the 7-day trial and with a license, and
 * the whole app is locked otherwise. There is no reduced free tier.
 */
export type EntitlementState = 'licensed' | 'trial' | 'expired';

export function hasAccess(state: EntitlementState): boolean {
  return state !== 'expired';
}

export const LUTS = ['neutral', 'kodak', 'teal', 'studio', 'mono', 'warm'] as const;
export type Lut = (typeof LUTS)[number];

/** Picture look applied by the desktop to the real output (what calls receive). */
export interface DesktopLookSettings {
  studioLight: boolean;
  keyLight: number;
  vignette: number;
  lut: Lut;
  contrast: number;
  saturation: number;
  wbKelvin: number;
}

export const DEFAULT_LOOK_SETTINGS: DesktopLookSettings = {
  studioLight: false,
  keyLight: 45,
  vignette: 35,
  lut: 'neutral',
  contrast: 0,
  saturation: 0,
  wbKelvin: 5200,
};

const LOOK_RANGES = {
  keyLight: [0, 100],
  vignette: [0, 100],
  contrast: [-30, 40],
  saturation: [-100, 50],
  wbKelvin: [3200, 7000],
} as const;

/**
 * Merge an untrusted patch into a look. Unknown fields are dropped and numbers
 * are clamped, because the result is written into an ffmpeg filter string.
 */
export function mergeLook(current: DesktopLookSettings, patch: unknown): DesktopLookSettings {
  const next = { ...current };
  if (!patch || typeof patch !== 'object') return next;
  const p = patch as Record<string, unknown>;
  if (typeof p.studioLight === 'boolean') next.studioLight = p.studioLight;
  if (LUTS.includes(p.lut as Lut)) next.lut = p.lut as Lut;
  for (const key of Object.keys(LOOK_RANGES) as (keyof typeof LOOK_RANGES)[]) {
    const value = p[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    const [min, max] = LOOK_RANGES[key];
    next[key] = Math.min(max, Math.max(min, value));
  }
  return next;
}
