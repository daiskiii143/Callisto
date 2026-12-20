import type { WithSpringConfig } from 'react-native-reanimated';

/**
 * Calibrated Reanimated spring presets shared across Callisto.
 * Avoid scattering arbitrary durations or untuned spring literals in components.
 */
export const springConfig = {
  /** High stiffness, tight damping: toggles, tabs, press feedback, icon morphs. */
  snappy: {
    mass: 0.7,
    stiffness: 420,
    damping: 30,
  } satisfies WithSpringConfig,

  /** Smooth natural momentum: cards expanding, drawers, layout shifts. */
  fluid: {
    mass: 0.9,
    stiffness: 240,
    damping: 26,
  } satisfies WithSpringConfig,

  /** Grounded bottom-sheet spring with zero jitter or overshoot. */
  sheet: {
    mass: 1,
    stiffness: 280,
    damping: 34,
    overshootClamping: true,
  } satisfies WithSpringConfig,

  /** Calm breathing and idle ambient motion. */
  gentle: {
    mass: 1.2,
    stiffness: 120,
    damping: 22,
  } satisfies WithSpringConfig,
} as const;

/** Shared timing constants strictly for continuous loops & opacity fades. */
export const motionTiming = {
  fadeFast: 140,
  fadeNormal: 200,
  idleBreathMs: 2400,
  thinkingMorphMs: 1100,
  buildingSweepMs: 1250,
  errorPulseMs: 900,
} as const;

export const pressScale = {
  default: 0.96,
  subtle: 0.98,
} as const;

export type SpringPresetName = keyof typeof springConfig;
