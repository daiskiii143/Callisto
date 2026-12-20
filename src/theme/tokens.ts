import { Platform, type TextStyle } from 'react-native';

export const colors = {
  // Core canvas & elevation hierarchy
  bg: '#0B0B0D',
  surface: '#121215',
  surfaceElevated: '#1A1A1F',

  // Hairline borders (1px crisp, no heavy opaque boxes)
  border: 'rgba(255, 255, 255, 0.08)',
  borderStrong: 'rgba(255, 255, 255, 0.16)',

  // Text hierarchy
  textPrimary: '#F4F4F5',
  textSecondary: '#A1A1AA',
  textMuted: '#6B7280',

  // Signature monochrome accent
  accent: '#E4E4E7',
  accentInk: '#0B0B0D',
  accentSubtle: 'rgba(228, 228, 231, 0.10)',

  // Semantic status colors
  statusSuccess: '#34D399',
  statusSuccessSubtle: 'rgba(52, 211, 153, 0.12)',
  statusWarning: '#FBBF24',
  statusWarningSubtle: 'rgba(251, 191, 36, 0.12)',
  statusError: '#F87171',
  statusErrorSubtle: 'rgba(248, 113, 113, 0.12)',

  // Solid obsidian backdrop for docked navigation & bars
  navBg: '#111114',
  overlay: '#111114',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const radii = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  full: 9999,
} as const;

export const monoFontFamily = Platform.select<string>({
  ios: 'Menlo',
  android: 'monospace',
  default: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
});

export const monoTextStyle = (
  fontSize: number,
  lineHeight?: number,
): TextStyle => ({
  fontFamily: monoFontFamily,
  fontSize,
  lineHeight: lineHeight ?? Math.round(fontSize * 1.45),
  fontVariant: ['tabular-nums'],
});

export const typography = {
  display: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '600',
    letterSpacing: -0.7,
    color: colors.textPrimary,
  } satisfies TextStyle,
  title: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '600',
    letterSpacing: -0.4,
    color: colors.textPrimary,
  } satisfies TextStyle,
  heading: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    letterSpacing: -0.2,
    color: colors.textPrimary,
  } satisfies TextStyle,
  body: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '400',
    color: colors.textPrimary,
  } satisfies TextStyle,
  bodySecondary: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '400',
    color: colors.textSecondary,
  } satisfies TextStyle,
  label: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
    letterSpacing: 0.1,
    color: colors.textPrimary,
  } satisfies TextStyle,
  caption: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '400',
    color: colors.textSecondary,
  } satisfies TextStyle,
  meta: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '500',
    letterSpacing: 0.2,
    fontVariant: ['tabular-nums'],
    color: colors.textMuted,
  } satisfies TextStyle,
  code: {
    ...monoTextStyle(13, 20),
    color: colors.textPrimary,
  } satisfies TextStyle,
  codeSmall: {
    ...monoTextStyle(12, 18),
    color: colors.textSecondary,
  } satisfies TextStyle,
} as const;

export const layout = {
  borderWidth: 1,
  minTouchTarget: 44,
  screenPaddingX: spacing.lg,
  bottomNavHeight: 58,
  bottomNavMarginBottom: 0,
} as const;

export type ThemeColors = typeof colors;
export type ThemeSpacing = typeof spacing;
export type ThemeRadii = typeof radii;
