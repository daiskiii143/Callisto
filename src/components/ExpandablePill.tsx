import React, { useEffect, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { ChevronDown } from 'lucide-react-native';

import {
  LivingIndicator,
  haptics,
  motionTiming,
  springConfig,
  type LivingIndicatorState,
} from '@/motion';
import { colors, layout, radii, spacing, typography } from '@/theme';

export interface ExpandablePillDetail {
  id: string;
  label: string;
  value?: string;
}

export interface ExpandablePillProps {
  label: string;
  status?: LivingIndicatorState;
  meta?: string;
  details?: ExpandablePillDetail[];
  children?: React.ReactNode;
  expanded?: boolean;
  defaultExpanded?: boolean;
  onToggle?: (nextExpanded: boolean) => void;
  style?: StyleProp<ViewStyle>;
}

const pillLayoutTransition = LinearTransition.springify()
  .mass(springConfig.fluid.mass)
  .stiffness(springConfig.fluid.stiffness)
  .damping(springConfig.fluid.damping);

export function ExpandablePill({
  label,
  status = 'idle',
  meta,
  details,
  children,
  expanded: controlledExpanded,
  defaultExpanded = false,
  onToggle,
  style,
}: ExpandablePillProps) {
  const reducedMotion = useReducedMotion();
  const [internalExpanded, setInternalExpanded] = useState(defaultExpanded);
  const isControlled = controlledExpanded !== undefined;
  const isExpanded = isControlled ? controlledExpanded : internalExpanded;

  const rotation = useSharedValue(isExpanded ? 180 : 0);
  const cornerRadius = useSharedValue(isExpanded ? radii.lg : radii.xl);

  useEffect(() => {
    if (reducedMotion) {
      rotation.value = isExpanded ? 180 : 0;
      cornerRadius.value = isExpanded ? radii.lg : radii.xl;
      return;
    }
    rotation.value = withSpring(isExpanded ? 180 : 0, springConfig.snappy);
    cornerRadius.value = withSpring(
      isExpanded ? radii.lg : radii.xl,
      springConfig.fluid,
    );
  }, [isExpanded, reducedMotion, rotation, cornerRadius]);

  const containerAnimStyle = useAnimatedStyle(() => ({
    borderRadius: cornerRadius.value,
  }));

  const chevronAnimStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  const hasBody = Boolean(children || (details && details.length > 0));

  const handlePress = () => {
    if (!hasBody) {
      return;
    }
    const next = !isExpanded;
    void haptics.selection();
    if (!isControlled) {
      setInternalExpanded(next);
    }
    onToggle?.(next);
  };

  return (
    <Animated.View
      layout={reducedMotion ? undefined : pillLayoutTransition}
      style={[
        styles.container,
        {
          borderColor: isExpanded ? colors.borderStrong : colors.border,
          backgroundColor: isExpanded ? colors.surface : colors.surfaceElevated,
        },
        containerAnimStyle,
        style,
      ]}
    >
      <Pressable
        onPress={hasBody ? handlePress : undefined}
        accessibilityRole={hasBody ? 'button' : 'text'}
        accessibilityState={hasBody ? { expanded: isExpanded } : undefined}
        accessibilityLabel={meta ? `${label}, ${meta}` : label}
        style={({ pressed }) => [
          styles.trigger,
          pressed && hasBody && styles.triggerPressed,
        ]}
      >
        <LivingIndicator state={status} />
        <Text style={styles.label} numberOfLines={1}>
          {label}
        </Text>
        {meta ? (
          <Text style={styles.meta} numberOfLines={1}>
            {meta}
          </Text>
        ) : null}
        {hasBody ? (
          <Animated.View style={[styles.chevron, chevronAnimStyle]}>
            <ChevronDown
              size={14}
              strokeWidth={1.75}
              color={colors.textSecondary}
            />
          </Animated.View>
        ) : null}
      </Pressable>

      {isExpanded && hasBody ? (
        <Animated.View
          entering={reducedMotion ? undefined : FadeIn.duration(motionTiming.fadeFast)}
          exiting={reducedMotion ? undefined : FadeOut.duration(motionTiming.fadeFast)}
          style={styles.body}
        >
          {details && details.length > 0 ? (
            <View style={styles.detailsList}>
              {details.map((item) => (
                <View key={item.id} style={styles.detailRow}>
                  <Text style={styles.detailLabel} numberOfLines={1}>
                    {item.label}
                  </Text>
                  {item.value ? (
                    <Text style={styles.detailValue} numberOfLines={1}>
                      {item.value}
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}
          {children}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: layout.borderWidth,
    overflow: 'hidden',
  },
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: layout.minTouchTarget,
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
  },
  triggerPressed: {
    opacity: 0.8,
  },
  label: {
    ...typography.label,
    color: colors.textPrimary,
    flex: 1,
    minWidth: 0,
  },
  meta: {
    ...typography.meta,
    color: colors.textSecondary,
  },
  chevron: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    borderTopWidth: layout.borderWidth,
    borderTopColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  detailsList: {
    gap: spacing.sm,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  detailLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    flex: 1,
  },
  detailValue: {
    ...typography.codeSmall,
    color: colors.textPrimary,
  },
});
