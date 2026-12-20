import { createLocalId } from '@/storage';

import { extractJsonCandidate } from './schemaRepair';
import type { DesignPaletteToken, DesignSpec } from './types';

const SKIP_SPEC_PATTERN =
  /\b(skip\s+(?:the\s+)?(?:design\s+)?spec|no\s+(?:design\s+)?spec|without\s+(?:a\s+)?(?:design\s+)?spec)\b/i;

const QUESTION_ONLY_PATTERN =
  /^\s*(what|why|how|when|where|explain|describe|compare|review|debug|fix\s+this\s+error)\b/i;

const BUILD_VERB_PATTERN =
  /\b(build|create|design|redesign|make|scaffold|generate|craft|restyle|launch)\b/i;

const UI_SURFACE_PATTERN =
  /\b(website|web\s*app|landing\s*page|homepage|portfolio|dashboard|storefront|e-?commerce|saas\s*site|marketing\s*site|blog|docs\s*site|ui\s*kit|front\s*-?end|mobile\s*app|interface)\b/i;

export const DEFAULT_ANTI_SLOP_CONSTRAINTS: readonly string[] = [
  'No default purple, violet, or indigo neon gradients or glow halos.',
  'No cookie-cutter 3-column icon-title-blurb card grids everywhere.',
  'No left-edge colored accent stripes on rounded cards.',
  'No placeholder hype copy, fake testimonials, or unverified metrics.',
  'Respect hairline borders, concentric radii, ≥4.5:1 contrast, and ≥44px touch targets.',
  'Use tabular numerals for counters, timers, metrics, and code metadata.',
] as const;

/**
 * Detects whether a prompt asks to build or redesign a website / multi-file UI
 * project and should pass through the anti-slop Design Spec Gate first.
 */
export function detectUiBuildPrompt(prompt: string): boolean {
  const clean = prompt.trim();
  if (clean.length < 8) {
    return false;
  }
  if (SKIP_SPEC_PATTERN.test(clean)) {
    return false;
  }
  if (QUESTION_ONLY_PATTERN.test(clean) && !BUILD_VERB_PATTERN.test(clean)) {
    return false;
  }
  return BUILD_VERB_PATTERN.test(clean) && UI_SURFACE_PATTERN.test(clean);
}

function inferPalette(prompt: string): DesignPaletteToken[] {
  const lower = prompt.toLowerCase();
  if (lower.includes('light') || lower.includes('paper') || lower.includes('editorial') || lower.includes('magazine')) {
    return [
      { name: 'canvas', hex: '#F6F4EF' },
      { name: 'surface', hex: '#FFFFFF' },
      { name: 'ink', hex: '#141413' },
      { name: 'muted', hex: '#57534E' },
      { name: 'accent', hex: '#1C1917' },
    ];
  }
  if (lower.includes('cafe') || lower.includes('bakery') || lower.includes('coffee') || lower.includes('warm')) {
    return [
      { name: 'canvas', hex: '#F5EFE6' },
      { name: 'surface', hex: '#EDE4D7' },
      { name: 'ink', hex: '#1F1A17' },
      { name: 'muted', hex: '#6B5D53' },
      { name: 'accent', hex: '#8A4B2A' },
    ];
  }
  return [
    { name: 'canvas', hex: '#0B0B0D' },
    { name: 'surface', hex: '#121215' },
    { name: 'elevated', hex: '#1A1A1F' },
    { name: 'ink', hex: '#F4F4F5' },
    { name: 'accent', hex: '#E4E4E7' },
  ];
}

function inferTitle(prompt: string): string {
  const clean = prompt.replace(/\s+/g, ' ').trim();
  return clean.length > 48 ? `${clean.slice(0, 48).trimEnd()}...` : clean;
}

/**
 * Generates an opinionated, anti-slop starter DesignSpec directly from a prompt.
 */
export function createDefaultDesignSpec(prompt: string): DesignSpec {
  const lower = prompt.toLowerCase();
  const isLight =
    lower.includes('light') ||
    lower.includes('paper') ||
    lower.includes('editorial') ||
    lower.includes('cafe') ||
    lower.includes('bakery') ||
    lower.includes('warm');

  return {
    id: createLocalId('spec'),
    title: inferTitle(prompt),
    aestheticDirection: isLight
      ? 'Restrained editorial print — calm daylight canvas, crisp 1px hairlines, honest imagery, zero decorative blur.'
      : 'Precision dark monochrome — obsidian canvas, 1px translucent hairlines, crisp typographic hierarchy, zero neon glow.',
    typographyPairing: isLight
      ? 'Editorial display serif paired with clean humanist sans + monospace for technical metadata.'
      : 'Tight geometric grotesk display (-0.03em tracking) paired with crisp system sans + monospace for code/tabular data.',
    paletteTokens: inferPalette(prompt),
    layoutRhythm:
      'One focused band per screen height, asymmetric feature splits, generous vertical breathing room, aligned horizontal margins.',
    coreSections: [
      'Minimal sticky header with clear primary action',
      'Lead hero with concrete value statement and real visual focus',
      'Product or workflow showcase with interactive state detail',
      'Clean supporting proof / spec band',
      'Focused footer with real navigation links only',
    ],
    antiSlopConstraints: [...DEFAULT_ANTI_SLOP_CONSTRAINTS],
    status: 'proposed',
  };
}

/**
 * Parses a structured JSON DesignSpec produced by an LLM, falling back to
 * safe defaults for any missing fields.
 */
export function parseDesignSpecFromText(
  rawText: string,
  fallbackPrompt = 'UI build',
): DesignSpec {
  const fallback = createDefaultDesignSpec(fallbackPrompt);
  const candidate = extractJsonCandidate(rawText);
  if (!candidate) {
    return fallback;
  }

  try {
    const parsed = JSON.parse(candidate) as Partial<DesignSpec>;
    const paletteTokens =
      Array.isArray(parsed.paletteTokens) && parsed.paletteTokens.length > 0
        ? parsed.paletteTokens
            .filter(
              (t): t is DesignPaletteToken =>
                Boolean(t && typeof t.name === 'string' && typeof t.hex === 'string'),
            )
            .slice(0, 8)
        : fallback.paletteTokens;

    const coreSections =
      Array.isArray(parsed.coreSections) && parsed.coreSections.length > 0
        ? parsed.coreSections.filter((s): s is string => typeof s === 'string').slice(0, 10)
        : fallback.coreSections;

    const antiSlopConstraints =
      Array.isArray(parsed.antiSlopConstraints) && parsed.antiSlopConstraints.length > 0
        ? parsed.antiSlopConstraints
            .filter((s): s is string => typeof s === 'string')
            .slice(0, 10)
        : fallback.antiSlopConstraints;

    return {
      id: typeof parsed.id === 'string' && parsed.id.trim() ? parsed.id : fallback.id,
      title:
        typeof parsed.title === 'string' && parsed.title.trim()
          ? parsed.title.trim()
          : fallback.title,
      aestheticDirection:
        typeof parsed.aestheticDirection === 'string' &&
        parsed.aestheticDirection.trim()
          ? parsed.aestheticDirection.trim()
          : fallback.aestheticDirection,
      typographyPairing:
        typeof parsed.typographyPairing === 'string' &&
        parsed.typographyPairing.trim()
          ? parsed.typographyPairing.trim()
          : fallback.typographyPairing,
      paletteTokens,
      layoutRhythm:
        typeof parsed.layoutRhythm === 'string' && parsed.layoutRhythm.trim()
          ? parsed.layoutRhythm.trim()
          : fallback.layoutRhythm,
      coreSections,
      antiSlopConstraints,
      status: 'proposed',
    };
  } catch {
    return fallback;
  }
}

export function approveDesignSpec(spec: DesignSpec): DesignSpec {
  return { ...spec, status: 'approved' };
}

export function skipDesignSpec(spec: DesignSpec): DesignSpec {
  return { ...spec, status: 'skipped' };
}

export function updateDesignSpec(
  spec: DesignSpec,
  patch: Partial<Omit<DesignSpec, 'id'>>,
): DesignSpec {
  return {
    ...spec,
    ...patch,
    id: spec.id,
  };
}

/**
 * Formats an approved DesignSpec into a compact system-prompt directive block.
 */
export function formatDesignSpecForPrompt(spec: DesignSpec): string {
  const paletteLine = spec.paletteTokens
    .map((t) => `${t.name}: ${t.hex}`)
    .join(', ');
  const sectionsBlock = spec.coreSections.map((s) => `- ${s}`).join('\n');
  const constraintsBlock = spec.antiSlopConstraints.map((c) => `- ${c}`).join('\n');

  return [
    `## Approved Design Spec (${spec.title})`,
    `Aesthetic: ${spec.aestheticDirection}`,
    `Typography: ${spec.typographyPairing}`,
    `Palette: ${paletteLine}`,
    `Layout rhythm: ${spec.layoutRhythm}`,
    `Core sections:\n${sectionsBlock}`,
    `Anti-slop constraints (must enforce):\n${constraintsBlock}`,
  ].join('\n');
}
