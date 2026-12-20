import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';

const canTriggerHaptics = Platform.OS === 'ios' || Platform.OS === 'android';

async function safely(fn: () => Promise<void>): Promise<void> {
  if (!canTriggerHaptics) {
    return;
  }
  try {
    await fn();
  } catch {
    // Graceful no-op on simulators, older hardware, or disabled haptic engines.
  }
}

export const haptics = {
  light: () => safely(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  medium: () => safely(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  success: () =>
    safely(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  warning: () =>
    safely(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  selection: () => safely(() => Haptics.selectionAsync()),
} as const;

export type HapticKind = keyof typeof haptics;
