import React, { useEffect, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  FolderGit2,
  SlidersHorizontal,
  Smartphone,
  Terminal,
  type LucideIcon,
} from 'lucide-react-native';

import { haptics, springConfig } from '@/motion';
import { colors, layout, radii, spacing, typography } from '@/theme';

export type CallistoRouteKey = 'index' | 'workspace' | 'preview' | 'control';

interface NavTabMeta {
  key: CallistoRouteKey;
  label: string;
  Icon: LucideIcon;
}

export const CALLISTO_TABS: readonly NavTabMeta[] = [
  { key: 'index', label: 'Canvas', Icon: Terminal },
  { key: 'workspace', label: 'Files', Icon: FolderGit2 },
  { key: 'preview', label: 'Preview', Icon: Smartphone },
  { key: 'control', label: 'Control', Icon: SlidersHorizontal },
] as const;

export interface BottomNavBarProps {
  activeRoute: CallistoRouteKey;
  onSelect: (route: CallistoRouteKey) => void;
}

const BAR_PADDING = 4;

export function BottomNavBar({ activeRoute, onSelect }: BottomNavBarProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [innerWidth, setInnerWidth] = useState(0);

  const activeIndex = Math.max(
    0,
    CALLISTO_TABS.findIndex((tab) => tab.key === activeRoute),
  );
  const tabWidth = innerWidth > 0 ? innerWidth / CALLISTO_TABS.length : 0;

  const indicatorX = useSharedValue(0);

  useEffect(() => {
    if (tabWidth <= 0) {
      return;
    }
    const target = activeIndex * tabWidth;
    indicatorX.value = reducedMotion
      ? target
      : withSpring(target, springConfig.snappy);
  }, [activeIndex, tabWidth, reducedMotion, indicatorX]);

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: indicatorX.value }],
  }));

  const handleLayout = (event: LayoutChangeEvent) => {
    const measured = event.nativeEvent.layout.width;
    if (measured > 0 && measured !== innerWidth) {
      setInnerWidth(measured);
    }
  };

  const bottomOffset = Math.max(insets.bottom, spacing.sm) + layout.bottomNavMarginBottom;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.outerWrap, { paddingBottom: bottomOffset }]}
    >
      <View
        style={styles.bar}
        accessibilityRole="tablist"
        accessibilityLabel="Primary navigation"
      >
        <View style={styles.track} onLayout={handleLayout}>
          {tabWidth > 0 ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.activeIndicator,
                { width: tabWidth },
                indicatorStyle,
              ]}
            />
          ) : null}

          {CALLISTO_TABS.map((tab) => {
            const isSelected = tab.key === activeRoute;
            const iconColor = isSelected ? colors.textPrimary : colors.textMuted;
            return (
              <Pressable
                key={tab.key}
                onPress={() => {
                  if (!isSelected) {
                    void haptics.selection();
                    onSelect(tab.key);
                  }
                }}
                accessibilityRole="tab"
                accessibilityState={{ selected: isSelected }}
                accessibilityLabel={tab.label}
                style={({ pressed }) => [
                  styles.tabButton,
                  pressed && !isSelected && styles.tabPressed,
                ]}
              >
                <tab.Icon size={18} strokeWidth={1.75} color={iconColor} />
                <Text
                  style={[
                    styles.tabLabel,
                    { color: isSelected ? colors.textPrimary : colors.textMuted },
                  ]}
                  numberOfLines={1}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outerWrap: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    bottom: 0,
    alignItems: 'center',
  },
  bar: {
    width: '100%',
    maxWidth: 440,
    height: layout.bottomNavHeight,
    borderRadius: radii.xl,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.overlay,
    padding: BAR_PADDING,
  },
  track: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
    position: 'relative',
  },
  activeIndicator: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: radii.xl - BAR_PADDING,
    backgroundColor: colors.surfaceElevated,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
  },
  tabButton: {
    flex: 1,
    minHeight: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderRadius: radii.xl - BAR_PADDING,
  },
  tabPressed: {
    opacity: 0.72,
  },
  tabLabel: {
    ...typography.meta,
    fontSize: 11,
    lineHeight: 13,
    letterSpacing: 0.1,
  },
});
