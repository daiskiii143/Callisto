import React, { useEffect, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronDown, ShieldAlert, ShieldCheck } from 'lucide-react-native';

import type { PendingToolApproval } from '@/agent';
import { haptics, motionTiming, springConfig } from '@/motion';
import { colors, layout, radii, spacing, typography } from '@/theme';
import { SpringButton } from './SpringButton';

export interface ApprovalSheetProps {
  approval: PendingToolApproval | null;
  busy?: boolean;
  onApprove: (approval: PendingToolApproval) => void;
  onReject: (approval: PendingToolApproval) => void;
}

const DISMISS_TRANSLATION_Y = 96;
const DISMISS_VELOCITY_Y = 650;
const SHEET_OFFSCREEN_Y = 520;

function formatArgsPreview(approval: PendingToolApproval): string {
  try {
    if (approval.args && Object.keys(approval.args).length > 0) {
      return JSON.stringify(approval.args, null, 2);
    }
    const parsed = JSON.parse(approval.argsJson) as unknown;
    return JSON.stringify(parsed, null, 2);
  } catch {
    return approval.argsJson || '{}';
  }
}

export function ApprovalSheet({
  approval,
  busy = false,
  onApprove,
  onReject,
}: ApprovalSheetProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [detailsExpanded, setDetailsExpanded] = useState(true);

  const translateY = useSharedValue(SHEET_OFFSCREEN_Y);

  useEffect(() => {
    if (approval) {
      setDetailsExpanded(true);
      void haptics.warning();
      translateY.value = reducedMotion
        ? 0
        : withSpring(0, springConfig.sheet);
    } else {
      translateY.value = SHEET_OFFSCREEN_Y;
    }
  }, [approval, reducedMotion, translateY]);

  const triggerReject = () => {
    if (!approval || busy) {
      return;
    }
    void haptics.medium();
    onReject(approval);
  };

  const panGesture = usePanGesture({
    activeOffsetY: 8,
    onUpdate: (event) => {
      if (event.translationY > 0) {
        translateY.value = event.translationY;
      } else {
        translateY.value = event.translationY * 0.15;
      }
    },
    onDeactivate: (event) => {
      if (
        !busy &&
        (event.translationY > DISMISS_TRANSLATION_Y ||
          event.velocityY > DISMISS_VELOCITY_Y)
      ) {
        translateY.value = withTiming(
          SHEET_OFFSCREEN_Y,
          { duration: motionTiming.fadeFast },
          (finished) => {
            if (finished) {
              runOnJS(triggerReject)();
            }
          },
        );
        return;
      }
      translateY.value = withSpring(0, springConfig.sheet);
    },
  });

  const sheetAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  if (!approval) {
    return null;
  }

  const isDestructive = approval.riskLevel === 'destructive';
  const isRead = approval.riskLevel === 'read';
  const riskColor = isDestructive
    ? colors.statusError
    : isRead
      ? colors.statusSuccess
      : colors.statusWarning;
  const riskBg = isDestructive
    ? colors.statusErrorSubtle
    : isRead
      ? colors.statusSuccessSubtle
      : colors.statusWarningSubtle;
  const riskBorder = isDestructive
    ? 'rgba(248, 113, 113, 0.34)'
    : isRead
      ? 'rgba(52, 211, 153, 0.32)'
      : 'rgba(251, 191, 36, 0.34)';

  const previewText = formatArgsPreview(approval);
  const bottomPadding = Math.max(insets.bottom, spacing.md) + spacing.sm;

  return (
    <View style={styles.portal} pointerEvents="box-none">
      <Animated.View
        entering={reducedMotion ? undefined : FadeIn.duration(motionTiming.fadeFast)}
        exiting={reducedMotion ? undefined : FadeOut.duration(motionTiming.fadeFast)}
        style={styles.backdrop}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={triggerReject}
          accessibilityRole="button"
          accessibilityLabel="Cancel and reject tool call"
        />
      </Animated.View>

      <GestureDetector gesture={panGesture}>
        <Animated.View
          style={[
            styles.sheet,
            { paddingBottom: bottomPadding },
            sheetAnimStyle,
          ]}
          accessibilityRole="alert"
        >
          <View style={styles.handleWrap}>
            <View style={styles.handle} />
          </View>

          <View style={styles.headerRow}>
            <View style={styles.titleBlock}>
              <Text style={typography.heading}>Approval required</Text>
              <Text style={styles.toolName} numberOfLines={1}>
                {approval.toolName}
              </Text>
            </View>
            <View
              style={[
                styles.riskBadge,
                { backgroundColor: riskBg, borderColor: riskBorder },
              ]}
            >
              {isRead ? (
                <ShieldCheck size={13} strokeWidth={1.75} color={riskColor} />
              ) : (
                <ShieldAlert size={13} strokeWidth={1.75} color={riskColor} />
              )}
              <Text style={[styles.riskText, { color: riskColor }]}>
                {approval.riskLevel}
              </Text>
            </View>
          </View>

          <Pressable
            onPress={() => {
              void haptics.selection();
              setDetailsExpanded((prev) => !prev);
            }}
            accessibilityRole="button"
            accessibilityState={{ expanded: detailsExpanded }}
            style={styles.detailsToggle}
          >
            <Text style={typography.caption}>Arguments / payload</Text>
            <ChevronDown
              size={14}
              strokeWidth={1.75}
              color={colors.textSecondary}
              style={detailsExpanded ? styles.chevronOpen : undefined}
            />
          </Pressable>

          {detailsExpanded ? (
            <ScrollView
              style={styles.payloadBox}
              contentContainerStyle={styles.payloadContent}
              nestedScrollEnabled
            >
              <Text selectable style={styles.payloadText}>
                {previewText}
              </Text>
            </ScrollView>
          ) : null}

          <View style={styles.actionsRow}>
            <SpringButton
              label="Reject"
              variant="secondary"
              size="lg"
              disabled={busy}
              onPress={triggerReject}
              style={styles.actionBtn}
            />
            <SpringButton
              label="Approve"
              variant={isDestructive ? 'danger' : 'primary'}
              size="lg"
              loading={busy}
              onPress={() => {
                void haptics.success();
                onApprove(approval);
              }}
              style={styles.actionBtn}
            />
          </View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  portal: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-end',
    zIndex: 50,
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.58)',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderTopWidth: layout.borderWidth,
    borderLeftWidth: layout.borderWidth,
    borderRightWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
    maxHeight: '78%',
  },
  handleWrap: {
    alignItems: 'center',
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: radii.full,
    backgroundColor: colors.borderStrong,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  toolName: {
    ...typography.codeSmall,
    color: colors.textSecondary,
  },
  riskBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: radii.full,
    borderWidth: layout.borderWidth,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  riskText: {
    ...typography.meta,
    fontWeight: '600',
  },
  detailsToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 36,
    borderTopWidth: layout.borderWidth,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
  },
  chevronOpen: {
    transform: [{ rotate: '180deg' }],
  },
  payloadBox: {
    maxHeight: 200,
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  payloadContent: {
    padding: spacing.md,
  },
  payloadText: {
    ...typography.codeSmall,
    fontSize: 12,
    lineHeight: 18,
    color: colors.textPrimary,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
  actionBtn: {
    flex: 1,
  },
});
