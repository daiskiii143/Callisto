import React, { useEffect, useState } from 'react';
import {
  Pressable,
  StyleSheet,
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

import { haptics, motionTiming, springConfig } from '@/motion';
import { colors, innerEdgeHighlight, layout, radii, spacing } from '@/theme';

export interface SurfaceCardProps {
  children?: React.ReactNode;
  /** Optional header slot rendered above children (and used as toggle trigger when collapsible). */
  header?: React.ReactNode;
  /** Use elevated surface background (#16161B) instead of default (#0E0E12). */
  elevated?: boolean;
  /** Highlight border with borderStrong. */
  active?: boolean;
  /** Enables smooth expand/collapse behavior when true. */
  collapsible?: boolean;
  /** Controlled expanded state for collapsible cards. */
  expanded?: boolean;
  /** Initial expanded state for uncontrolled collapsible cards. */
  defaultExpanded?: boolean;
  /** Callback fired when a collapsible card toggles. */
  onToggle?: (nextExpanded: boolean) => void;
  /** Accessibility label for the collapsible header button. */
  toggleAccessibilityLabel?: string;
  /** Custom inner padding override. */
  padding?: number;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
}

const cardLayoutTransition = LinearTransition.springify()
  .mass(springConfig.fluid.mass)
  .stiffness(springConfig.fluid.stiffness)
  .damping(springConfig.fluid.damping);

export function SurfaceCard({
  children,
  header,
  elevated = false,
  active = false,
  collapsible = false,
  expanded: controlledExpanded,
  defaultExpanded = true,
  onToggle,
  toggleAccessibilityLabel,
  padding = spacing.lg,
  style,
  contentStyle,
}: SurfaceCardProps) {
  const reducedMotion = useReducedMotion();
  const [internalExpanded, setInternalExpanded] = useState(defaultExpanded);
  const isControlled = controlledExpanded !== undefined;
  const isExpanded = collapsible ? (isControlled ? controlledExpanded : internalExpanded) : true;

  const rotation = useSharedValue(isExpanded ? 180 : 0);

  useEffect(() => {
    rotation.value = reducedMotion
      ? isExpanded
        ? 180
        : 0
      : withSpring(isExpanded ? 180 : 0, springConfig.snappy);
  }, [isExpanded, reducedMotion, rotation]);

  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  const handleToggle = () => {
    const next = !isExpanded;
    void haptics.selection();
    if (!isControlled) {
      setInternalExpanded(next);
    }
    onToggle?.(next);
  };

  const borderColor = active || (collapsible && isExpanded)
    ? colors.borderStrong
    : colors.border;

  return (
    <Animated.View
      layout={reducedMotion ? undefined : cardLayoutTransition}
      style={[
        styles.card,
        innerEdgeHighlight,
        {
          backgroundColor: elevated ? colors.surfaceElevated : colors.surface,
          borderColor,
        },
        style,
      ]}
    >
      {header ? (
        collapsible ? (
          <Pressable
            onPress={handleToggle}
            accessibilityRole="button"
            accessibilityLabel={toggleAccessibilityLabel}
            accessibilityState={{ expanded: isExpanded }}
            style={({ pressed }) => [
              styles.headerRow,
              { paddingHorizontal: padding, paddingVertical: spacing.md },
              pressed && styles.headerPressed,
            ]}
          >
            <View style={styles.headerContent}>{header}</View>
            <Animated.View style={[styles.chevronWrap, chevronStyle]}>
              <ChevronDown
                size={16}
                strokeWidth={1.75}
                color={colors.textSecondary}
              />
            </Animated.View>
          </Pressable>
        ) : (
          <View
            style={[
              styles.headerRow,
              { paddingHorizontal: padding, paddingTop: padding, paddingBottom: spacing.sm },
            ]}
          >
            <View style={styles.headerContent}>{header}</View>
          </View>
        )
      ) : null}

      {isExpanded && children ? (
        <Animated.View
          entering={reducedMotion ? undefined : FadeIn.duration(motionTiming.fadeFast)}
          exiting={reducedMotion ? undefined : FadeOut.duration(motionTiming.fadeFast)}
          style={[
            collapsible && header ? styles.collapsibleBody : undefined,
            {
              paddingHorizontal: padding,
              paddingBottom: padding,
              paddingTop: header ? (collapsible ? spacing.md : spacing.xs) : padding,
            },
            contentStyle,
          ]}
        >
          {children}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radii.lg,
    borderWidth: layout.borderWidth,
    overflow: 'hidden',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: layout.minTouchTarget,
    gap: spacing.md,
  },
  headerPressed: {
    opacity: 0.78,
  },
  headerContent: {
    flex: 1,
    minWidth: 0,
  },
  chevronWrap: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  collapsibleBody: {
    borderTopWidth: layout.borderWidth,
    borderTopColor: colors.border,
  },
});
