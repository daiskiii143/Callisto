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
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { haptics, springConfig } from '@/motion';
import { colors, layout, radii, spacing, typography } from '@/theme';

export type CallistoRouteKey = 'index' | 'workspace' | 'preview' | 'control';

interface NavTabMeta {
  key: CallistoRouteKey;
  label: string;
}

export const CALLISTO_TABS: readonly NavTabMeta[] = [
  { key: 'index', label: 'Canvas' },
  { key: 'workspace', label: 'Files' },
  { key: 'preview', label: 'Preview' },
  { key: 'control', label: 'Control' },
] as const;

export interface BottomNavBarProps {
  activeRoute: CallistoRouteKey;
  onSelect: (route: CallistoRouteKey) => void;
}

function TabIcon({ route, color }: { route: CallistoRouteKey; color: string }) {
  if (route === 'index') {
    return (
      <Svg width={17} height={17} viewBox="0 0 16 16" fill="none">
        <Rect x={2.5} y={2.5} width={11} height={11} rx={3} stroke={color} strokeWidth={1.5} />
        <Path d="M5.5 8H10.5" stroke={color} strokeWidth={1.5} strokeLinecap="round" />
      </Svg>
    );
  }
  if (route === 'workspace') {
    return (
      <Svg width={17} height={17} viewBox="0 0 16 16" fill="none">
        <Path
          d="M3 4.5C3 3.67 3.67 3 4.5 3H6.8L8 4.25H11.5C12.33 4.25 13 4.92 13 5.75V11.5C13 12.33 12.33 13 11.5 13H4.5C3.67 13 3 12.33 3 11.5V4.5Z"
          stroke={color}
          strokeWidth={1.4}
        />
      </Svg>
    );
  }
  if (route === 'preview') {
    return (
      <Svg width={17} height={17} viewBox="0 0 16 16" fill="none">
        <Rect x={4.5} y={2} width={7} height={12} rx={1.75} stroke={color} strokeWidth={1.4} />
        <Circle cx={8} cy={11.5} r={0.7} fill={color} />
      </Svg>
    );
  }
  return (
    <Svg width={17} height={17} viewBox="0 0 16 16" fill="none">
      <Path d="M3 5H13M3 11H13" stroke={color} strokeWidth={1.5} strokeLinecap="round" />
      <Circle cx={6} cy={5} r={1.5} fill={color} />
      <Circle cx={10} cy={11} r={1.5} fill={color} />
    </Svg>
  );
}

const INDICATOR_WIDTH = 20;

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
    const target = activeIndex * tabWidth + (tabWidth - INDICATOR_WIDTH) / 2;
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

  const bottomPadding = Math.max(insets.bottom, spacing.sm);

  return (
    <View
      style={[styles.dock, { paddingBottom: bottomPadding }]}
      accessibilityRole="tablist"
      accessibilityLabel="Primary navigation"
    >
      <View style={styles.track} onLayout={handleLayout}>
        {CALLISTO_TABS.map((tab) => {
          const isSelected = tab.key === activeRoute;
          const color = isSelected ? colors.textPrimary : colors.textSecondary;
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
              <TabIcon route={tab.key} color={color} />
              <Text
                style={[
                  styles.tabLabel,
                  { color },
                ]}
                numberOfLines={1}
              >
                {tab.label}
              </Text>
              <View style={styles.indicatorSpacer} />
            </Pressable>
          );
        })}

        {tabWidth > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[styles.activeUnderline, indicatorStyle]}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    width: '100%',
    backgroundColor: colors.surfaceDock,
    borderTopWidth: layout.borderWidth,
    borderTopColor: colors.outline,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.page,
  },
  track: {
    width: '100%',
    maxWidth: 448,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    position: 'relative',
  },
  tabButton: {
    flex: 1,
    minHeight: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.xs,
    borderRadius: radii.md,
  },
  tabPressed: {
    opacity: 0.72,
  },
  tabLabel: {
    ...typography.labelSm,
    includeFontPadding: false,
  },
  indicatorSpacer: {
    width: INDICATOR_WIDTH,
    height: 2,
  },
  activeUnderline: {
    position: 'absolute',
    bottom: spacing.xs,
    left: 0,
    width: INDICATOR_WIDTH,
    height: 2,
    borderRadius: radii.full,
    backgroundColor: colors.accent,
  },
});
