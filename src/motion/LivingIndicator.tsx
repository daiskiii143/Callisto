import React, { useEffect } from 'react';
import { StyleSheet, Text, View, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { colors, radii, spacing, typography } from '@/theme';
import { motionTiming, springConfig } from './springConfig';

export type LivingIndicatorState = 'idle' | 'thinking' | 'building' | 'error';

export interface LivingIndicatorProps {
  state: LivingIndicatorState;
  /** Optional 0..1 determinate progress used only when state === 'building'. */
  progress?: number;
  /** Optional concise text label so status is never communicated by color alone. */
  label?: string;
  /** Override track/dot tone when needed. */
  tintColor?: string;
  style?: ViewStyle;
}

const DEFAULT_LABELS: Record<LivingIndicatorState, string> = {
  idle: 'Ready',
  thinking: 'Thinking',
  building: 'Building',
  error: 'Error',
};

const TRACK_WIDTH = 44;
const BAR_WIDTH = 16;

export function LivingIndicator({
  state,
  progress,
  label,
  tintColor,
  style,
}: LivingIndicatorProps) {
  const reducedMotion = useReducedMotion();
  const breath = useSharedValue(0);
  const sweep = useSharedValue(0);
  const pulse = useSharedValue(0);
  const pillWidth = useSharedValue(state === 'thinking' ? 24 : 8);
  const clampedProgress =
    typeof progress === 'number' ? Math.max(0, Math.min(1, progress)) : undefined;
  const progressValue = useSharedValue(clampedProgress ?? 0);

  useEffect(() => {
    cancelAnimation(breath);
    cancelAnimation(sweep);
    cancelAnimation(pulse);

    if (state === 'idle') {
      pillWidth.value = withSpring(8, springConfig.gentle);
      if (reducedMotion) {
        breath.value = 0.5;
        return;
      }
      breath.value = withRepeat(
        withSequence(
          withTiming(1, {
            duration: motionTiming.idleBreathMs / 2,
            easing: Easing.inOut(Easing.sin),
          }),
          withTiming(0, {
            duration: motionTiming.idleBreathMs / 2,
            easing: Easing.inOut(Easing.sin),
          }),
        ),
        -1,
        false,
      );
      return;
    }

    if (state === 'thinking') {
      if (reducedMotion) {
        pillWidth.value = 22;
        breath.value = 0.8;
        return;
      }
      pillWidth.value = withRepeat(
        withSequence(
          withTiming(28, {
            duration: motionTiming.thinkingMorphMs / 2,
            easing: Easing.inOut(Easing.cubic),
          }),
          withTiming(14, {
            duration: motionTiming.thinkingMorphMs / 2,
            easing: Easing.inOut(Easing.cubic),
          }),
        ),
        -1,
        false,
      );
      breath.value = withRepeat(
        withSequence(
          withTiming(1, {
            duration: motionTiming.thinkingMorphMs / 2,
            easing: Easing.inOut(Easing.ease),
          }),
          withTiming(0.45, {
            duration: motionTiming.thinkingMorphMs / 2,
            easing: Easing.inOut(Easing.ease),
          }),
        ),
        -1,
        false,
      );
      return;
    }

    if (state === 'building') {
      if (clampedProgress !== undefined) {
        progressValue.value = reducedMotion
          ? clampedProgress
          : withSpring(clampedProgress, springConfig.fluid);
        return;
      }
      if (reducedMotion) {
        sweep.value = 0.5;
        return;
      }
      sweep.value = 0;
      sweep.value = withRepeat(
        withTiming(1, {
          duration: motionTiming.buildingSweepMs,
          easing: Easing.inOut(Easing.cubic),
        }),
        -1,
        true,
      );
      return;
    }

    if (state === 'error') {
      if (reducedMotion) {
        pulse.value = 0.3;
        return;
      }
      pulse.value = 0;
      pulse.value = withRepeat(
        withTiming(1, {
          duration: motionTiming.errorPulseMs,
          easing: Easing.out(Easing.cubic),
        }),
        -1,
        false,
      );
    }

    return () => {
      cancelAnimation(breath);
      cancelAnimation(sweep);
      cancelAnimation(pulse);
    };
  }, [state, reducedMotion, clampedProgress, breath, sweep, pulse, pillWidth, progressValue]);

  const resolvedColor =
    tintColor ??
    (state === 'error'
      ? colors.statusError
      : state === 'building'
        ? colors.accent
        : state === 'thinking'
          ? colors.accent
          : colors.statusSuccess);

  const idleDotStyle = useAnimatedStyle(() => ({
    opacity: 0.5 + breath.value * 0.5,
    transform: [{ scale: 0.88 + breath.value * 0.16 }],
  }));

  const thinkingPillStyle = useAnimatedStyle(() => ({
    width: pillWidth.value,
    opacity: 0.55 + breath.value * 0.45,
  }));

  const buildingIndeterminateStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: sweep.value * (TRACK_WIDTH - BAR_WIDTH) }],
  }));

  const buildingDeterminateStyle = useAnimatedStyle(() => ({
    width: Math.max(4, progressValue.value * TRACK_WIDTH),
  }));

  const errorRingStyle = useAnimatedStyle(() => ({
    opacity: (1 - pulse.value) * 0.55,
    transform: [{ scale: 1 + pulse.value * 1.15 }],
  }));

  const accessibleLabel = label ?? DEFAULT_LABELS[state];

  return (
    <View
      style={[styles.container, style]}
      accessible
      accessibilityRole={state === 'building' ? 'progressbar' : 'image'}
      accessibilityLabel={accessibleLabel}
      accessibilityValue={
        state === 'building' && clampedProgress !== undefined
          ? { min: 0, max: 100, now: Math.round(clampedProgress * 100) }
          : undefined
      }
    >
      <View
        style={[
          styles.visualSlot,
          state === 'thinking' && styles.visualSlotThinking,
          state === 'building' && styles.visualSlotBuilding,
        ]}
      >
        {state === 'idle' && (
          <Animated.View
            style={[styles.dot, { backgroundColor: resolvedColor }, idleDotStyle]}
          />
        )}

        {state === 'thinking' && (
          <Animated.View
            style={[styles.pill, { backgroundColor: resolvedColor }, thinkingPillStyle]}
          />
        )}

        {state === 'building' && (
          <View style={styles.track}>
            {clampedProgress !== undefined ? (
              <Animated.View
                style={[
                  styles.trackBar,
                  { backgroundColor: resolvedColor },
                  buildingDeterminateStyle,
                ]}
              />
            ) : (
              <Animated.View
                style={[
                  styles.trackBar,
                  { width: BAR_WIDTH, backgroundColor: resolvedColor },
                  buildingIndeterminateStyle,
                ]}
              />
            )}
          </View>
        )}

        {state === 'error' && (
          <View style={styles.errorWrap}>
            <Animated.View
              style={[
                styles.errorRing,
                { borderColor: resolvedColor },
                errorRingStyle,
              ]}
            />
            <View style={[styles.dot, { backgroundColor: resolvedColor }]} />
          </View>
        )}
      </View>

      {label ? (
        <Text
          style={[
            styles.label,
            state === 'error' && { color: colors.statusError },
          ]}
          numberOfLines={1}
        >
          {label}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    flexShrink: 0,
    gap: spacing.xs + 2,
  },
  visualSlot: {
    width: 14,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  visualSlotThinking: {
    width: 28,
  },
  visualSlotBuilding: {
    width: TRACK_WIDTH,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: radii.full,
  },
  pill: {
    height: 6,
    borderRadius: radii.full,
  },
  track: {
    width: TRACK_WIDTH,
    height: 4,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    overflow: 'hidden',
  },
  trackBar: {
    height: '100%',
    borderRadius: radii.full,
  },
  errorWrap: {
    width: 14,
    height: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorRing: {
    position: 'absolute',
    width: 10,
    height: 10,
    borderRadius: radii.full,
    borderWidth: 1.5,
  },
  label: {
    ...typography.caption,
    fontSize: 12,
    lineHeight: 16,
    color: colors.textSecondary,
    fontWeight: '500',
    includeFontPadding: false,
  },
});
