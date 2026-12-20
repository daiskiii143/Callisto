import { Platform, type TextStyle } from 'react-native';

export const colors = {
  // Core Stitch obsidian canvas & elevation hierarchy
  bg: '#060608',
  surface: '#0E0E12',
  surfaceElevated: '#16161B',
  surfaceDock: '#0A0A0D',

  // Hairline borders (1px crisp, no heavy opaque boxes)
  border: 'rgba(255, 255, 255, 0.06)',
  borderSubtle: 'rgba(255, 255, 255, 0.04)',
  borderStrong: 'rgba(255, 255, 255, 0.10)',
  borderActive: 'rgba(255, 255, 255, 0.20)',
  innerHighlight: 'rgba(255, 255, 255, 0.08)',
  outline: '#1C1C22',
  outlineSubtle: '#151519',
  outlineActive: '#2E2E36',

  // Text hierarchy (Stitch on-surface tokens)
  textPrimary: '#FFFFFF',
  textSecondary: '#96969D',
  textMuted: '#7A7A82',

  // Signature monochrome accent
  accent: '#FFFFFF',
  accentInk: '#060608',
  accentSubtle: 'rgba(255, 255, 255, 0.08)',

  // Semantic status colors (Stitch exact)
  statusSuccess: '#10B981',
  statusSuccessSubtle: 'rgba(16, 185, 129, 0.12)',
  statusWarning: '#FBBF24',
  statusWarningSubtle: 'rgba(251, 191, 36, 0.12)',
  statusError: '#FF5449',
  statusErrorSubtle: 'rgba(255, 84, 73, 0.12)',

  // Solid obsidian backdrop for docked navigation & bars
  navBg: '#0A0A0D',
  overlay: '#0E0E12',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  page: 20,
  xl: 24,
  xxl: 24,
  xxxl: 32,
  section: 32,
} as const;

export const radii = {
  xs: 6,
  sm: 10,
  default: 14,
  md: 16,
  lg: 20,
  xl: 24,
  full: 9999,
} as const;

export const displayFontFamily = Platform.select<string>({
  web: '"Wix Madefor Display", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  default: undefined,
});

export const bodyFontFamily = Platform.select<string>({
  web: '"Instrument Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  default: undefined,
});

export const monoFontFamily = Platform.select<string>({
  ios: 'Menlo',
  android: 'monospace',
  default: '"Spline Sans Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
});

export const monoTextStyle = (
  fontSize: number,
  lineHeight?: number,
): TextStyle => ({
  fontFamily: monoFontFamily,
  fontSize,
  lineHeight: lineHeight ?? Math.round(fontSize * 1.35),
  fontVariant: ['tabular-nums'],
});

/** Top-edge hairline specular sheen matching Stitch inset_0_1px_0_rgba(255,255,255,0.08). */
export const innerEdgeHighlight = Platform.select({
  web: {
    boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.08)',
  } as const,
  default: {},
}) ?? {};

export const innerEdgeHighlightStrong = Platform.select({
  web: {
    boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.10)',
  } as const,
  default: {},
}) ?? {};

export const typography = {
  display: {
    fontFamily: displayFontFamily,
    fontSize: 32,
    lineHeight: 36,
    fontWeight: '600',
    letterSpacing: -0.8,
    color: colors.textPrimary,
  } satisfies TextStyle,
  headline: {
    fontFamily: displayFontFamily,
    fontSize: 24,
    lineHeight: 28,
    fontWeight: '600',
    letterSpacing: -0.4,
    color: colors.textPrimary,
  } satisfies TextStyle,
  title: {
    fontFamily: displayFontFamily,
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '600',
    letterSpacing: -0.3,
    color: colors.textPrimary,
  } satisfies TextStyle,
  titleMd: {
    fontFamily: displayFontFamily,
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '600',
    letterSpacing: -0.2,
    color: colors.textPrimary,
  } satisfies TextStyle,
  heading: {
    fontFamily: displayFontFamily,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    letterSpacing: -0.1,
    color: colors.textPrimary,
  } satisfies TextStyle,
  body: {
    fontFamily: bodyFontFamily,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '400',
    color: colors.textPrimary,
  } satisfies TextStyle,
  bodySecondary: {
    fontFamily: bodyFontFamily,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400',
    color: colors.textSecondary,
  } satisfies TextStyle,
  labelLg: {
    fontFamily: bodyFontFamily,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '500',
    letterSpacing: -0.1,
    color: colors.textPrimary,
  } satisfies TextStyle,
  label: {
    fontFamily: bodyFontFamily,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
    letterSpacing: 0,
    color: colors.textPrimary,
  } satisfies TextStyle,
  labelSm: {
    fontFamily: bodyFontFamily,
    fontSize: 12,
    lineHeight: 14,
    fontWeight: '500',
    letterSpacing: 0.2,
    color: colors.textPrimary,
  } satisfies TextStyle,
  caption: {
    fontFamily: bodyFontFamily,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400',
    color: colors.textSecondary,
  } satisfies TextStyle,
  meta: {
    fontFamily: bodyFontFamily,
    fontSize: 12,
    lineHeight: 14,
    fontWeight: '500',
    letterSpacing: 0.2,
    fontVariant: ['tabular-nums'],
    color: colors.textMuted,
  } satisfies TextStyle,
  code: {
    ...monoTextStyle(13, 19),
    color: colors.textPrimary,
  } satisfies TextStyle,
  codeSmall: {
    ...monoTextStyle(12, 16),
    color: colors.textSecondary,
  } satisfies TextStyle,
} as const;

export const noFocusOutline: TextStyle = Platform.select<TextStyle>({
  web: {
    outlineStyle: 'none',
    outlineWidth: 0,
  } as unknown as TextStyle,
  default: {},
}) ?? {};

export const layout = {
  borderWidth: 1,
  hairlineWidth: 1,
  minTouchTarget: 44,
  screenPaddingX: spacing.page,
  bottomNavHeight: 58,
  bottomNavMarginBottom: 0,
} as const;

export type ThemeColors = typeof colors;
export type ThemeSpacing = typeof spacing;
export type ThemeRadii = typeof radii;
