import type { Settings, SettingsPatch } from '@mobile-webcam/shared';

export const FREE_MAX_WIDTH = 1280;
export const FREE_MAX_HEIGHT = 720;
export const FREE_MAX_FPS = 30;
export const PRO_PREVIEW_SECONDS = 10;

export type EntitlementState = 'pro' | 'trial' | 'preview' | 'free';

export interface DesktopLookSettings {
  blur: boolean;
  blurIntensity: number;
  studioLight: boolean;
  keyLight: number;
  vignette: number;
  lut: string;
  contrast: number;
  saturation: number;
  wbKelvin: number;
  iso: number;
  shutter: string;
  focusDist: number;
}

export const DEFAULT_LOOK_SETTINGS: DesktopLookSettings = {
  blur: false,
  blurIntensity: 0.6,
  studioLight: false,
  keyLight: 45,
  vignette: 35,
  lut: 'neutral',
  contrast: 0,
  saturation: 0,
  wbKelvin: 5200,
  iso: 0,
  shutter: '1/60s',
  focusDist: 0,
};

export function hasProAccess(state: EntitlementState): boolean {
  return state === 'pro' || state === 'trial' || state === 'preview';
}

export interface ClampedSettingsResult {
  settings: Settings;
  clampedFields: string[];
}

/**
 * Enforces Free-tier caps on camera settings inside the server/daemon pipeline:
 * - Free: capped at 720p30, no AI blur / Cinematic, no zoom/crop, auto exposure/focus/WB.
 * - Trial / Preview / Pro: all features unlocked.
 */
export function clampSettingsForTier(
  settings: Settings,
  state: EntitlementState,
  defaultLens?: string,
): ClampedSettingsResult {
  if (hasProAccess(state)) {
    return { settings: structuredClone(settings), clampedFields: [] };
  }

  const next: Settings = structuredClone(settings);
  const clampedFields: string[] = [];

  if (next.resolution.width > FREE_MAX_WIDTH || next.resolution.height > FREE_MAX_HEIGHT) {
    next.resolution = { width: FREE_MAX_WIDTH, height: FREE_MAX_HEIGHT };
    clampedFields.push('resolution');
  }
  if (next.fps > FREE_MAX_FPS) {
    next.fps = FREE_MAX_FPS;
    clampedFields.push('fps');
  }
  if (next.blurFallback.enabled) {
    next.blurFallback = { ...next.blurFallback, enabled: false };
    clampedFields.push('blurFallback');
  }
  if (next.cinematic.enabled) {
    next.cinematic = { ...next.cinematic, enabled: false };
    clampedFields.push('cinematic');
  }
  if (next.zoom > 1.01) {
    next.zoom = 1.0;
    clampedFields.push('zoom');
  }
  if (next.exposure.mode === 'manual' || next.exposure.locked || Math.abs(next.exposure.bias) > 0.01) {
    next.exposure = { mode: 'auto', bias: 0, locked: false };
    clampedFields.push('exposure');
  }
  if (next.focus.mode === 'manual' || next.focus.locked) {
    next.focus = { mode: 'auto', locked: false };
    clampedFields.push('focus');
  }
  if (next.whiteBalance.mode === 'manual' || next.whiteBalance.locked) {
    next.whiteBalance = { mode: 'auto', locked: false };
    clampedFields.push('whiteBalance');
  }
  if (defaultLens && next.lens !== defaultLens) {
    next.lens = defaultLens;
    clampedFields.push('lens');
  }

  return { settings: next, clampedFields };
}

export type PatchEntitlementCheck =
  | { allowed: true }
  | { allowed: false; blockedFeatures: string[]; message: string };

/**
 * Validates an incoming PATCH /api/settings against the active entitlement tier.
 * Blocks Pro features on Free so the daemon enforces gating regardless of UI state.
 */
export function checkPatchEntitlement(
  patch: SettingsPatch,
  current: Settings,
  state: EntitlementState,
): PatchEntitlementCheck {
  if (hasProAccess(state)) return { allowed: true };

  const blocked: string[] = [];

  if (
    patch.resolution &&
    ((patch.resolution.width ?? current.resolution.width) > FREE_MAX_WIDTH ||
      (patch.resolution.height ?? current.resolution.height) > FREE_MAX_HEIGHT)
  ) {
    blocked.push('resolution (>720p)');
  }
  if (patch.fps !== undefined && patch.fps > FREE_MAX_FPS) {
    blocked.push('frame rate (>30 fps)');
  }
  if (patch.blurFallback?.enabled === true || patch.cinematic?.enabled === true) {
    blocked.push('AI portrait blur');
  }
  if (patch.zoom !== undefined && patch.zoom > 1.01) {
    blocked.push('zoom & digital crop');
  }
  if (patch.lens !== undefined && patch.lens !== current.lens) {
    blocked.push('lens switching');
  }
  if (
    patch.exposure?.mode === 'manual' ||
    patch.exposure?.locked === true ||
    (patch.exposure?.bias !== undefined && Math.abs(patch.exposure.bias) > 0.01) ||
    patch.focus?.mode === 'manual' ||
    patch.focus?.locked === true ||
    patch.whiteBalance?.mode === 'manual' ||
    patch.whiteBalance?.locked === true
  ) {
    blocked.push('manual optics & locks');
  }

  if (blocked.length === 0) return { allowed: true };
  return {
    allowed: false,
    blockedFeatures: blocked,
    message: `Webcamo Pro is required for ${blocked.join(', ')}. Start a 10-second preview or activate a license.`,
  };
}

/** Clamps desktop look settings to neutral defaults when on Free tier. */
export function clampLookForTier(
  look: DesktopLookSettings,
  state: EntitlementState,
): DesktopLookSettings {
  if (hasProAccess(state)) return { ...look };
  return { ...DEFAULT_LOOK_SETTINGS };
}

export function isNonDefaultLook(look: Partial<DesktopLookSettings>): boolean {
  return (
    look.blur === true ||
    look.studioLight === true ||
    (look.lut !== undefined && look.lut !== 'neutral') ||
    (look.contrast !== undefined && look.contrast !== 0) ||
    (look.saturation !== undefined && look.saturation !== 0) ||
    (look.wbKelvin !== undefined && look.wbKelvin !== 5200) ||
    (look.iso !== undefined && look.iso > 0) ||
    (look.focusDist !== undefined && look.focusDist > 0)
  );
}
