import React, { useEffect, useState } from 'react';
import {
  Keyboard,
  Platform,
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

const INDICATOR_INSET_X = 6;

export function BottomNavBar({ activeRoute, onSelect }: BottomNavBarProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [innerWidth, setInnerWidth] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  useEffect(() => {
    const showEvent =
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent =
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, () => {
      setKeyboardVisible(true);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardVisible(false);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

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

  if (keyboardVisible) {
    return null;
  }

  const bottomPadding = Math.max(insets.bottom, spacing.xs);

  return (
    <View
      style={[styles.dock, { paddingBottom: bottomPadding }]}
      accessibilityRole="tablist"
      accessibilityLabel="Primary navigation"
    >
      <View style={styles.track} onLayout={handleLayout}>
        {tabWidth > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.activeIndicatorWrap,
              { width: tabWidth },
              indicatorStyle,
            ]}
          >
            <View style={styles.activeIndicator} />
          </Animated.View>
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
              <tab.Icon
                size={18}
                strokeWidth={isSelected ? 2 : 1.65}
                color={iconColor}
              />
              <Text
                style={[
                  styles.tabLabel,
                  isSelected && styles.tabLabelActive,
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
  );
}

const styles = StyleSheet.create({
  dock: {
    width: '100%',
    backgroundColor: colors.navBg,
    borderTopWidth: layout.borderWidth,
    borderTopColor: colors.border,
    paddingTop: spacing.xs,
    paddingHorizontal: spacing.sm,
  },
  track: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    height: layout.bottomNavHeight,
    flexDirection: 'row',
    alignItems: 'stretch',
    position: 'relative',
  },
  activeIndicatorWrap: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 0,
    paddingHorizontal: INDICATOR_INSET_X,
  },
  activeIndicator: {
    flex: 1,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceElevated,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
  },
  tabButton: {
    flex: 1,
    minHeight: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    borderRadius: radii.md,
  },
  tabPressed: {
    opacity: 0.7,
  },
  tabLabel: {
    ...typography.meta,
    fontSize: 11,
    lineHeight: 13,
    letterSpacing: 0.1,
    fontWeight: '500',
    includeFontPadding: false,
  },
  tabLabelActive: {
    fontWeight: '600',
  },
});
