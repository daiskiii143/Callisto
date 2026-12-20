import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import {
  LivingIndicator,
  haptics,
  pressScale,
  springConfig,
  type HapticKind,
} from '@/motion';
import { colors, innerEdgeHighlight, layout, radii, spacing, typography } from '@/theme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export type SpringButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type SpringButtonSize = 'sm' | 'md' | 'lg';

export interface SpringButtonProps {
  label?: string;
  children?: React.ReactNode;
  onPress?: (event: GestureResponderEvent) => void;
  variant?: SpringButtonVariant;
  size?: SpringButtonSize;
  icon?: React.ReactNode;
  iconPosition?: 'left' | 'right';
  haptic?: HapticKind | 'none';
  disabled?: boolean;
  loading?: boolean;
  fullWidth?: boolean;
  pill?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  labelStyle?: StyleProp<TextStyle>;
}

const SIZE_STYLES: Record<SpringButtonSize, { minHeight: number; paddingHorizontal: number; radius: number }> = {
  sm: { minHeight: 36, paddingHorizontal: spacing.md, radius: radii.sm },
  md: { minHeight: layout.minTouchTarget, paddingHorizontal: spacing.lg, radius: radii.md },
  lg: { minHeight: 52, paddingHorizontal: spacing.xl, radius: radii.lg },
};

export function SpringButton({
  label,
  children,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  iconPosition = 'left',
  haptic = 'light',
  disabled = false,
  loading = false,
  fullWidth = false,
  pill = false,
  accessibilityLabel,
  style,
  labelStyle,
}: SpringButtonProps) {
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const isBlocked = disabled || loading;

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const handlePressIn = () => {
    if (isBlocked) {
      return;
    }
    if (!reducedMotion) {
      scale.value = withSpring(pressScale.default, springConfig.snappy);
    }
    if (haptic !== 'none') {
      void haptics[haptic]();
    }
  };

  const handlePressOut = () => {
    if (!reducedMotion) {
      scale.value = withSpring(1, springConfig.snappy);
    }
  };

  const sizeToken = SIZE_STYLES[size];
  const hitSlop = size === 'sm' ? { top: 4, bottom: 4, left: 4, right: 4 } : undefined;

  const variantContainer: ViewStyle =
    variant === 'primary'
      ? {
          backgroundColor: colors.accent,
          borderColor: colors.accent,
        }
      : variant === 'secondary'
        ? {
            backgroundColor: colors.surfaceElevated,
            borderColor: colors.innerHighlight,
            ...innerEdgeHighlight,
          }
        : variant === 'danger'
          ? {
              backgroundColor: colors.statusErrorSubtle,
              borderColor: 'rgba(255, 84, 73, 0.30)',
            }
          : {
              backgroundColor: 'transparent',
              borderColor: 'transparent',
            };

  const textColor =
    variant === 'primary'
      ? colors.accentInk
      : variant === 'danger'
        ? colors.statusError
        : colors.textPrimary;

  return (
    <AnimatedPressable
      onPress={isBlocked ? undefined : onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      disabled={isBlocked}
      hitSlop={hitSlop}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isBlocked, busy: loading }}
      style={[
        styles.base,
        {
          minHeight: sizeToken.minHeight,
          paddingHorizontal: sizeToken.paddingHorizontal,
          borderRadius: pill ? radii.full : sizeToken.radius,
        },
        variantContainer,
        fullWidth && styles.fullWidth,
        isBlocked && styles.disabled,
        animatedStyle,
        style,
      ]}
    >
      {loading ? (
        <View style={styles.loadingRow}>
          <LivingIndicator
            state="thinking"
            tintColor={variant === 'primary' ? colors.accentInk : colors.accent}
          />
          {label ? (
            <Text
              style={[styles.label, { color: textColor }, labelStyle]}
              numberOfLines={1}
            >
              {label}
            </Text>
          ) : null}
        </View>
      ) : children ? (
        children
      ) : (
        <View style={styles.contentRow}>
          {icon && iconPosition === 'left' ? icon : null}
          {label ? (
            <Text
              style={[
                styles.label,
                size === 'sm' && styles.labelSm,
                { color: textColor },
                labelStyle,
              ]}
              numberOfLines={1}
            >
              {label}
            </Text>
          ) : null}
          {icon && iconPosition === 'right' ? icon : null}
        </View>
      )}
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderWidth: layout.borderWidth,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  fullWidth: {
    alignSelf: 'stretch',
  },
  disabled: {
    opacity: 0.48,
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  label: {
    ...typography.label,
    fontWeight: '600',
  },
  labelSm: {
    fontSize: 12,
    lineHeight: 16,
  },
});
