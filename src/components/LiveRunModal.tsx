import React, { useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  LinearTransition,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { X } from 'lucide-react-native';

import { haptics, motionTiming, springConfig } from '@/motion';
import {
  colors,
  innerEdgeHighlight,
  innerEdgeHighlightStrong,
  layout,
  radii,
  spacing,
  typography,
} from '@/theme';

export type LiveRunStageId = 'thinking' | 'reading' | 'patching' | 'checks';
export type LiveRunStatus = 'running' | 'review_ready' | 'cancelled' | 'failed';

export interface LiveRunSnapshot {
  targetLabel: string;
  subtitle: string;
  status: LiveRunStatus;
  activeStage: LiveRunStageId;
  /** 0..1 progress for the currently active stage bar. */
  progress: number;
  stageNotes: Record<LiveRunStageId, string>;
  logs: string[];
}

export interface LiveRunModalProps {
  visible: boolean;
  run: LiveRunSnapshot | null;
  onClose: () => void;
  onCancelRun: () => void;
  onRetry: () => void;
  onApprovePatch: () => void;
}

const STAGE_ORDER: readonly { id: LiveRunStageId; title: string }[] = [
  { id: 'thinking', title: 'Thinking' },
  { id: 'reading', title: 'Reading' },
  { id: 'patching', title: 'Patching' },
  { id: 'checks', title: 'Checks' },
] as const;

const cardLayout = LinearTransition.springify()
  .mass(springConfig.fluid.mass)
  .stiffness(springConfig.fluid.stiffness)
  .damping(springConfig.fluid.damping);

function CheckGlyph({ color }: { color: string }) {
  return (
    <Svg width={11} height={11} viewBox="0 0 16 16" fill="none">
      <Path
        d="M3.5 8.5L6.5 11.5L12.5 4.5"
        stroke={color}
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function ActivePulseDot() {
  const reducedMotion = useReducedMotion();
  const pulse = useSharedValue(0.6);

  useEffect(() => {
    if (reducedMotion) {
      pulse.value = 1;
      return;
    }
    pulse.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 1000, easing: Easing.inOut(Easing.cubic) }),
        withTiming(0.55, { duration: 1000, easing: Easing.inOut(Easing.cubic) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(pulse);
  }, [pulse, reducedMotion]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: pulse.value,
    transform: [{ scale: 0.9 + pulse.value * 0.35 }],
  }));

  return <Animated.View style={[styles.pulseDot, animStyle]} />;
}

function ActiveProgressTrack({ progress }: { progress: number }) {
  const reducedMotion = useReducedMotion();
  const clamped = Math.max(0.08, Math.min(1, progress));
  const widthPct = useSharedValue(clamped * 100);

  useEffect(() => {
    const target = clamped * 100;
    widthPct.value = reducedMotion
      ? target
      : withSpring(target, springConfig.fluid);
  }, [clamped, reducedMotion, widthPct]);

  const fillStyle = useAnimatedStyle(() => ({
    width: `${widthPct.value}%`,
  }));

  return (
    <View style={styles.progressTrack}>
      <Animated.View style={[styles.progressFill, fillStyle]} />
    </View>
  );
}

export function LiveRunModal({
  visible,
  run,
  onClose,
  onCancelRun,
  onRetry,
  onApprovePatch,
}: LiveRunModalProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [logsExpanded, setLogsExpanded] = useState(true);

  if (!run) {
    return null;
  }

  const isRunning = run.status === 'running';
  const isReviewReady = run.status === 'review_ready';
  const isFailed = run.status === 'failed';
  const isCancelled = run.status === 'cancelled';

  const statusPillLabel = isRunning
    ? 'Running'
    : isReviewReady
      ? 'Review ready'
      : isFailed
        ? 'Failed'
        : 'Stopped';

  const activeIdx = STAGE_ORDER.findIndex((s) => s.id === run.activeStage);

  return (
    <Modal
      visible={visible}
      transparent={false}
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View
        style={[
          styles.screen,
          {
            paddingTop: Math.max(insets.top, spacing.xl),
            paddingBottom: Math.max(insets.bottom, spacing.lg),
          },
        ]}
      >
        <View style={styles.inner}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text style={styles.title}>Live Run</Text>
              <Text style={styles.subtitle} numberOfLines={1}>
                {`${run.targetLabel} · ${run.subtitle}`}
              </Text>
            </View>

            <View style={styles.headerRight}>
              <View style={[styles.statusPill, innerEdgeHighlight]}>
                {isRunning ? <ActivePulseDot /> : null}
                {isReviewReady ? (
                  <View style={styles.statusDotSuccess} />
                ) : null}
                {isFailed ? <View style={styles.statusDotError} /> : null}
                <Text style={styles.statusPillText}>{statusPillLabel}</Text>
              </View>

              <Pressable
                onPress={onClose}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Minimize Live Run"
                style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
              >
                <X size={16} strokeWidth={1.8} color={colors.textSecondary} />
              </Pressable>
            </View>
          </View>

          {/* 4-Stage Progress Stack + Collapsible Logs */}
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.stageList}
            showsVerticalScrollIndicator={false}
          >
            {STAGE_ORDER.map((stage, idx) => {
              // Ensure Checks reflects real completion when review_ready (never contradicts header).
              const isCompleted = isReviewReady || (idx < activeIdx);
              const isActive = isRunning && idx === activeIdx;
              const isStoppedHere = (isCancelled || isFailed) && idx === activeIdx;

              const note =
                stage.id === 'checks' && isReviewReady
                  ? run.stageNotes.checks || 'Checks complete · ready to approve'
                  : stage.id === 'checks' && isCancelled
                    ? 'Verification paused'
                    : stage.id === 'checks' && isFailed
                      ? 'Verification stopped on error'
                      : run.stageNotes[stage.id];

              return (
                <Animated.View
                  key={stage.id}
                  layout={reducedMotion ? undefined : cardLayout}
                  style={[
                    styles.stageCard,
                    isCompleted && styles.stageCardCompleted,
                    isActive && [styles.stageCardActive, innerEdgeHighlightStrong],
                    isStoppedHere && styles.stageCardStopped,
                    !isCompleted && !isActive && !isStoppedHere && styles.stageCardPending,
                  ]}
                >
                  <View style={styles.stageRow}>
                    <View
                      style={[
                        styles.stageIconRing,
                        isCompleted && styles.stageIconRingDone,
                        isActive && styles.stageIconRingActive,
                        isStoppedHere && styles.stageIconRingStopped,
                      ]}
                    >
                      {isCompleted ? (
                        <CheckGlyph
                          color={
                            stage.id === 'checks' && isReviewReady
                              ? colors.statusSuccess
                              : colors.textSecondary
                          }
                        />
                      ) : isActive ? (
                        <ActivePulseDot />
                      ) : isStoppedHere ? (
                        <View
                          style={[
                            styles.pendingDot,
                            { backgroundColor: isFailed ? colors.statusError : colors.textSecondary },
                          ]}
                        />
                      ) : (
                        <View style={styles.pendingDot} />
                      )}
                    </View>

                    <View style={styles.stageCopy}>
                      <Text
                        style={[
                          styles.stageTitle,
                          isCompleted && styles.stageTitleDone,
                          isActive && styles.stageTitleActive,
                          !isCompleted && !isActive && !isStoppedHere && styles.stageTitlePending,
                        ]}
                      >
                        {stage.title}
                      </Text>
                      <Text style={styles.stageNote} numberOfLines={1}>
                        {note}
                      </Text>
                    </View>
                  </View>

                  {isActive ? <ActiveProgressTrack progress={run.progress} /> : null}
                </Animated.View>
              );
            })}

            {/* Collapsible Run Logs Drawer */}
            <Animated.View
              layout={reducedMotion ? undefined : cardLayout}
              style={[styles.logsCard, innerEdgeHighlight]}
            >
              <Pressable
                onPress={() => {
                  void haptics.selection();
                  setLogsExpanded((prev) => !prev);
                }}
                accessibilityRole="button"
                accessibilityState={{ expanded: logsExpanded }}
                accessibilityLabel="Toggle Run Logs"
                style={({ pressed }) => [styles.logsHeader, pressed && styles.pressed]}
              >
                <View style={styles.logsHeaderLeft}>
                  <View style={styles.logsHandle} />
                  <Text style={styles.logsTitle}>Run Logs</Text>
                </View>
                <Text style={styles.logsToggleHint}>
                  {logsExpanded ? 'Tap to collapse' : 'Tap to expand'}
                </Text>
              </Pressable>

              {logsExpanded ? (
                <Animated.View
                  entering={reducedMotion ? undefined : FadeIn.duration(motionTiming.fadeFast)}
                  style={styles.logsBody}
                >
                  {run.logs.length === 0 ? (
                    <Text style={styles.logLine}>› Waiting for output...</Text>
                  ) : (
                    run.logs.map((line, i) => {
                      const isLatest = i === run.logs.length - 1;
                      return (
                        <Text
                          key={`${i}_${line.slice(0, 12)}`}
                          style={[styles.logLine, isLatest && styles.logLineLatest]}
                          selectable
                        >
                          {`› ${line}`}
                        </Text>
                      );
                    })
                  )}
                </Animated.View>
              ) : null}
            </Animated.View>
          </ScrollView>

          {/* State-Aware Bottom Action Bar */}
          <View style={styles.footer}>
            {isRunning ? (
              <Pressable
                onPress={() => {
                  void haptics.medium();
                  onCancelRun();
                }}
                accessibilityRole="button"
                accessibilityLabel="Cancel Run"
                style={({ pressed }) => [styles.cancelBtn, pressed && styles.pressed]}
              >
                <Text style={styles.cancelBtnText}>Cancel Run</Text>
              </Pressable>
            ) : (
              <View style={styles.reviewActions}>
                <Pressable
                  onPress={() => {
                    void haptics.light();
                    onRetry();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Retry"
                  style={({ pressed }) => [
                    styles.retryBtn,
                    innerEdgeHighlight,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.retryBtnText}>Retry</Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    void haptics.success();
                    onApprovePatch();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={isReviewReady ? 'Approve Patch' : 'Done'}
                  style={({ pressed }) => [styles.approveBtn, pressed && styles.pressed]}
                >
                  <Text style={styles.approveBtnText}>
                    {isReviewReady ? 'Approve Patch' : 'Done'}
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  inner: {
    flex: 1,
    width: '100%',
    maxWidth: 448,
    alignSelf: 'center',
    paddingHorizontal: spacing.page,
    gap: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    ...typography.headline,
    includeFontPadding: false,
  },
  subtitle: {
    ...typography.bodySecondary,
    color: colors.textSecondary,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexShrink: 0,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.innerHighlight,
  },
  statusPillText: {
    ...typography.labelSm,
    color: colors.textPrimary,
    includeFontPadding: false,
  },
  statusDotSuccess: {
    width: 6,
    height: 6,
    borderRadius: radii.full,
    backgroundColor: colors.statusSuccess,
  },
  statusDotError: {
    width: 6,
    height: 6,
    borderRadius: radii.full,
    backgroundColor: colors.statusError,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
  },
  scroll: {
    flex: 1,
  },
  stageList: {
    gap: spacing.sm,
    paddingBottom: spacing.md,
  },
  stageCard: {
    borderRadius: radii.lg,
    borderWidth: layout.borderWidth,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  stageCardCompleted: {
    backgroundColor: 'rgba(14, 14, 18, 0.6)',
    borderColor: colors.borderSubtle,
  },
  stageCardActive: {
    backgroundColor: colors.surfaceElevated,
    borderColor: colors.borderStrong,
  },
  stageCardStopped: {
    backgroundColor: colors.surface,
    borderColor: 'rgba(255, 84, 73, 0.28)',
  },
  stageCardPending: {
    backgroundColor: colors.bg,
    borderColor: 'rgba(255, 255, 255, 0.05)',
  },
  stageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minWidth: 0,
  },
  stageIconRing: {
    width: 20,
    height: 20,
    borderRadius: radii.full,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  stageIconRingDone: {
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  stageIconRingActive: {
    borderColor: 'rgba(255, 255, 255, 0.30)',
  },
  stageIconRingStopped: {
    borderColor: 'rgba(255, 84, 73, 0.4)',
  },
  pulseDot: {
    width: 6,
    height: 6,
    borderRadius: radii.full,
    backgroundColor: colors.accent,
  },
  pendingDot: {
    width: 4,
    height: 4,
    borderRadius: radii.full,
    backgroundColor: colors.textSecondary,
  },
  stageCopy: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  stageTitle: {
    ...typography.heading,
    includeFontPadding: false,
  },
  stageTitleDone: {
    color: 'rgba(255, 255, 255, 0.84)',
  },
  stageTitleActive: {
    color: colors.textPrimary,
  },
  stageTitlePending: {
    color: colors.textSecondary,
  },
  stageNote: {
    ...typography.bodySecondary,
    color: colors.textSecondary,
  },
  progressTrack: {
    width: '100%',
    height: 2,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radii.full,
    backgroundColor: colors.accent,
  },
  logsCard: {
    marginTop: spacing.xs,
    borderRadius: radii.lg,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  logsHeader: {
    minHeight: layout.minTouchTarget,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  logsHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  logsHandle: {
    width: 24,
    height: 2,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
  },
  logsTitle: {
    ...typography.label,
    color: colors.textPrimary,
  },
  logsToggleHint: {
    ...typography.labelSm,
    color: colors.textSecondary,
  },
  logsBody: {
    borderTopWidth: layout.borderWidth,
    borderTopColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: spacing.xs,
  },
  logLine: {
    ...typography.codeSmall,
    color: colors.textSecondary,
  },
  logLineLatest: {
    color: colors.textPrimary,
  },
  footer: {
    paddingTop: spacing.sm,
  },
  reviewActions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  retryBtn: {
    flex: 1,
    height: 48,
    borderRadius: radii.full,
    backgroundColor: colors.surfaceElevated,
    borderWidth: layout.borderWidth,
    borderColor: colors.innerHighlight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryBtnText: {
    ...typography.labelLg,
    color: colors.textPrimary,
  },
  approveBtn: {
    flex: 1,
    height: 48,
    borderRadius: radii.full,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  approveBtnText: {
    ...typography.labelLg,
    color: colors.accentInk,
  },
  cancelBtn: {
    width: '100%',
    height: 48,
    borderRadius: radii.full,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: 'rgba(255, 84, 73, 0.40)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    ...typography.labelLg,
    color: colors.statusError,
  },
  pressed: {
    opacity: 0.78,
  },
});
