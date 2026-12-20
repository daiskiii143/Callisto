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
import type { StagedPatch } from '@/cloud';
import { haptics, motionTiming, springConfig } from '@/motion';
import { colors, layout, radii, spacing, typography } from '@/theme';
import { SpringButton } from './SpringButton';

export interface ApprovalSheetProps {
  approval: PendingToolApproval | null;
  busy?: boolean;
  stagedPatches?: StagedPatch[];
  onApprove: (approval: PendingToolApproval) => void;
  onReject: (approval: PendingToolApproval) => void;
}

const DISMISS_TRANSLATION_Y = 96;
const DISMISS_VELOCITY_Y = 650;
const SHEET_OFFSCREEN_Y = 520;
const CREATE_PREVIEW_LINE_LIMIT = 40;

function isSensitiveRepoPath(rawPath: string): boolean {
  const normalized = rawPath.replace(/\\/g, '/').trim().replace(/^\/+/, '');
  if (!normalized) {
    return false;
  }
  if (normalized.startsWith('.github/')) {
    return true;
  }
  // Root-level checks (no slash in normalized path).
  if (!normalized.includes('/')) {
    const lower = normalized.toLowerCase();
    if (
      lower === 'package.json' ||
      lower.includes('.env') ||
      lower.endsWith('.yml') ||
      lower.endsWith('.yaml')
    ) {
      return true;
    }
  }
  return false;
}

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
  stagedPatches = [],
  onApprove,
  onReject,
}: ApprovalSheetProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [detailsExpanded, setDetailsExpanded] = useState(true);
  const [expandedCreates, setExpandedCreates] = useState<Record<string, boolean>>({});

  const translateY = useSharedValue(SHEET_OFFSCREEN_Y);

  useEffect(() => {
    if (approval) {
      setDetailsExpanded(true);
      setExpandedCreates({});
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
    ? 'rgba(255, 84, 73, 0.34)'
    : isRead
      ? 'rgba(16, 185, 129, 0.32)'
      : 'rgba(251, 191, 36, 0.34)';

  const previewText = formatArgsPreview(approval);
  const isCommitTool = approval.toolName === 'commit_repo_changes';
  const commitArgs = isCommitTool ? approval.args : null;
  const commitPatchIds = Array.isArray(commitArgs?.patchIds)
    ? (commitArgs.patchIds as unknown[]).filter((v): v is string => typeof v === 'string')
    : [];
  const commitCreates = Array.isArray(commitArgs?.creates)
    ? (commitArgs.creates as { path?: string; content?: string }[]).filter(
        (c) => c && typeof c.path === 'string',
      )
    : [];
  const commitDeletes = Array.isArray(commitArgs?.deletes)
    ? (commitArgs.deletes as unknown[]).filter((v): v is string => typeof v === 'string')
    : [];
  const matchedPatches = commitPatchIds
    .map((id) => stagedPatches.find((p) => p.id === id))
    .filter((p): p is StagedPatch => Boolean(p));
  const affectedPaths: string[] = isCommitTool
    ? [
        ...matchedPatches.map((p) => p.path),
        ...commitCreates.map((c) => c.path ?? ''),
        ...commitDeletes,
      ].filter(Boolean)
    : [];
  const sensitivePaths = Array.from(
    new Set(affectedPaths.filter(isSensitiveRepoPath)),
  );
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
              {isCommitTool &&
              (matchedPatches.length > 0 ||
                commitCreates.length > 0 ||
                commitDeletes.length > 0) ? (
                <View style={styles.diffStack}>
                  {sensitivePaths.length > 0 ? (
                    <View style={styles.warningChip}>
                      <ShieldAlert
                        size={12}
                        strokeWidth={1.75}
                        color={colors.statusWarning}
                      />
                      <Text style={styles.warningChipText}>
                        {`Sensitive path: ${sensitivePaths.join(', ')}`}
                      </Text>
                    </View>
                  ) : null}
                  {typeof commitArgs?.message === 'string' &&
                  commitArgs.message.trim() ? (
                    <Text style={styles.commitMessage}>
                      {commitArgs.message.trim()}
                    </Text>
                  ) : null}
                  {matchedPatches.map((patch) => (
                    <View
                      key={patch.id ?? patch.path}
                      style={styles.diffFileBlock}
                    >
                      <Text style={styles.diffFileHeader}>
                        {patch.path} (+{patch.diff.additions}/-{patch.diff.deletions})
                      </Text>
                      {patch.diff.lines.map((line, idx) => {
                        const prefix =
                          line.type === 'add'
                            ? '+'
                            : line.type === 'remove'
                              ? '-'
                              : line.type === 'hunk'
                                ? ''
                                : ' ';
                        const lineStyle =
                          line.type === 'add'
                            ? styles.diffAdd
                            : line.type === 'remove'
                              ? styles.diffRemove
                              : line.type === 'hunk'
                                ? styles.diffHunk
                                : styles.diffContext;
                        return (
                          <Text key={`${patch.path}-${idx}`} style={lineStyle}>
                            {`${prefix}${line.text}`}
                          </Text>
                        );
                      })}
                    </View>
                  ))}
                  {commitCreates.map((item) => {
                    const createPath = item.path ?? '';
                    const rawContent =
                      typeof item.content === 'string' ? item.content : '';
                    const allLines = rawContent.split(/\r?\n/);
                    const isExpanded = Boolean(expandedCreates[createPath]);
                    const hasMore = allLines.length > CREATE_PREVIEW_LINE_LIMIT;
                    const shownText =
                      isExpanded || !hasMore
                        ? rawContent
                        : allLines.slice(0, CREATE_PREVIEW_LINE_LIMIT).join('\n');
                    return (
                      <View key={`create-${createPath}`} style={styles.diffFileBlock}>
                        <View style={styles.createHeaderRow}>
                          <Text style={styles.diffFileHeader}>{createPath}</Text>
                          <Text style={styles.newFileBadge}>new file</Text>
                        </View>
                        <Text selectable style={styles.diffAdd}>
                          {shownText || '(empty file)'}
                        </Text>
                        {hasMore ? (
                          <Pressable
                            onPress={() => {
                              void haptics.selection();
                              setExpandedCreates((prev) => ({
                                ...prev,
                                [createPath]: !prev[createPath],
                              }));
                            }}
                            style={styles.expandCreateBtn}
                          >
                            <Text style={styles.expandCreateText}>
                              {isExpanded
                                ? 'Show first 40 lines'
                                : `Tap to expand (${allLines.length} lines)`}
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                    );
                  })}
                  {commitDeletes.map((path) => (
                    <Text key={`delete-${path}`} style={styles.diffRemove}>
                      {`- delete: ${path}`}
                    </Text>
                  ))}
                </View>
              ) : (
                <Text selectable style={styles.payloadText}>
                  {previewText}
                </Text>
              )}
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
  diffStack: {
    gap: spacing.sm,
  },
  commitMessage: {
    ...typography.label,
    color: colors.textPrimary,
  },
  diffFileBlock: {
    gap: 2,
  },
  diffFileHeader: {
    ...typography.codeSmall,
    fontWeight: '600',
    color: colors.textSecondary,
    marginBottom: 2,
  },
  diffAdd: {
    ...typography.codeSmall,
    fontSize: 12,
    lineHeight: 17,
    color: colors.statusSuccess,
  },
  diffRemove: {
    ...typography.codeSmall,
    fontSize: 12,
    lineHeight: 17,
    color: colors.statusError,
  },
  diffHunk: {
    ...typography.codeSmall,
    fontSize: 12,
    lineHeight: 17,
    color: colors.textMuted,
  },
  diffContext: {
    ...typography.codeSmall,
    fontSize: 12,
    lineHeight: 17,
    color: colors.textSecondary,
  },
  warningChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    borderRadius: radii.full,
    borderWidth: layout.borderWidth,
    borderColor: 'rgba(251, 191, 36, 0.34)',
    backgroundColor: colors.statusWarningSubtle,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  warningChipText: {
    ...typography.meta,
    color: colors.statusWarning,
    fontWeight: '600',
  },
  createHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  newFileBadge: {
    ...typography.meta,
    color: colors.statusSuccess,
    fontWeight: '600',
  },
  expandCreateBtn: {
    paddingVertical: 4,
  },
  expandCreateText: {
    ...typography.meta,
    color: colors.textSecondary,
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
