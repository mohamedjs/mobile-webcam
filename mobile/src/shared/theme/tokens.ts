import { Platform } from 'react-native';

/**
 * Obsidian Liquid Glass Design Tokens for Webcamo Mobile (iOS + Android M3).
 * Source of truth: docs/design/tokens.json & docs/design/102-glass-design-system.md.
 */
export const colors = {
  // Obsidian base surfaces
  bg: '#090A0D',
  stage: '#0E1014',
  elevated: '#15181E',

  // Physical liquid glass fills & borders
  glassSurface: 'rgba(22, 24, 30, 0.78)',
  glassElevated: 'rgba(32, 35, 43, 0.88)',
  glassHud: 'rgba(12, 14, 18, 0.64)',
  glassSheet: 'rgba(18, 20, 26, 0.95)',
  glassInput: 'rgba(255, 255, 255, 0.06)',
  stroke: 'rgba(255, 255, 255, 0.10)',
  strokeStrong: 'rgba(255, 255, 255, 0.17)',
  specular: 'rgba(255, 255, 255, 0.12)',

  // Typography
  text: '#F4F5F7',
  textSecondary: '#9CA3AF',
  muted: '#666D7A',
  onAccent: '#090A0D',

  // Single Optical Amber accent
  accent: '#F0A500',
  accentHover: '#FFB619',
  accentSubtle: 'rgba(240, 165, 0, 0.15)',
  accentStroke: 'rgba(240, 165, 0, 0.38)',

  // Semantic indicators
  live: '#FF453A',
  ok: '#32D74B',
  okSubtle: 'rgba(50, 215, 75, 0.15)',
  warn: '#FF9F0A',
  warnSubtle: 'rgba(255, 159, 10, 0.15)',
  bad: '#FF453A',
  badSubtle: 'rgba(255, 69, 58, 0.15)',

  // Compatibility aliases for existing feature components
  panel: 'rgba(22, 24, 30, 0.78)',
  panelAlt: 'rgba(32, 35, 43, 0.88)',
  line: 'rgba(255, 255, 255, 0.09)',
  overlay: 'rgba(9, 10, 13, 0.65)',
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  xs: 6,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 9999,
} as const;

const monoFamily = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export const font = {
  hero: { fontSize: 22, lineHeight: 28, fontWeight: '600' as const, letterSpacing: -0.5 },
  h1: { fontSize: 20, lineHeight: 26, fontWeight: '600' as const, letterSpacing: -0.3 },
  h2: { fontSize: 16, lineHeight: 22, fontWeight: '600' as const, letterSpacing: -0.2 },
  body: { fontSize: 14, lineHeight: 20, fontWeight: '400' as const },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '500' as const },
  micro: { fontSize: 10, lineHeight: 14, fontWeight: '600' as const, letterSpacing: 1.0 },
  mono: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: monoFamily,
    fontVariant: ['tabular-nums'] as ('tabular-nums')[],
  },
} as const;
