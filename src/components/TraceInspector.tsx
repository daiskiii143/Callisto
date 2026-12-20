import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Activity, RefreshCw } from 'lucide-react-native';

import type {
  MessageRecord,
  ToolCallRecord,
  ToolCallStatus,
} from '@/storage';
import { colors, layout, radii, spacing, typography } from '@/theme';
import { SpringButton } from './SpringButton';
import { SurfaceCard } from './SurfaceCard';

export interface TraceInspectorProps {
  messages: readonly MessageRecord[];
  toolCalls: readonly ToolCallRecord[];
  onRefresh?: () => void;
  refreshing?: boolean;
  defaultExpanded?: boolean;
}

const TOOL_STATUS_META: Record<
  ToolCallStatus,
  { color: string; bg: string; border: string }
> = {
  completed: {
    color: colors.statusSuccess,
    bg: colors.statusSuccessSubtle,
    border: 'rgba(52, 211, 153, 0.3)',
  },
  approved: {
    color: colors.statusSuccess,
    bg: colors.statusSuccessSubtle,
    border: 'rgba(52, 211, 153, 0.3)',
  },
  pending: {
    color: colors.statusWarning,
    bg: colors.statusWarningSubtle,
    border: 'rgba(251, 191, 36, 0.32)',
  },
  rejected: {
    color: colors.textSecondary,
    bg: colors.surfaceElevated,
    border: colors.borderStrong,
  },
  failed: {
    color: colors.statusError,
    bg: colors.statusErrorSubtle,
    border: 'rgba(248, 113, 113, 0.32)',
  },
};

function formatCost(value: number): string {
  if (value <= 0) {
    return '$0.00';
  }
  return value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(3)}`;
}

function formatLatency(ms: number | null): string {
  if (ms === null || ms < 0) {
    return '—';
  }
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

export function TraceInspector({
  messages,
  toolCalls,
  onRefresh,
  refreshing = false,
  defaultExpanded = false,
}: TraceInspectorProps) {
  const assistantMessages = messages.filter((m) => m.role === 'assistant');

  const totalTokens = assistantMessages.reduce(
    (sum, m) => sum + (m.inputTokens ?? 0) + (m.outputTokens ?? 0),
    0,
  );
  const totalCostUsd = assistantMessages.reduce(
    (sum, m) => sum + (m.estCostUsd ?? 0),
    0,
  );

  const recentMessages = [...assistantMessages]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 8);
  const recentTools = [...toolCalls]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 8);

  return (
    <SurfaceCard
      collapsible
      defaultExpanded={defaultExpanded}
      toggleAccessibilityLabel="Toggle traces and cost inspector"
      header={
        <View style={styles.headerRow}>
          <View style={styles.titleWrap}>
            <Activity size={16} strokeWidth={1.75} color={colors.textSecondary} />
            <Text style={typography.heading}>Traces & cost</Text>
          </View>
          <Text style={typography.meta}>
            {`${assistantMessages.length} runs`}
          </Text>
        </View>
      }
    >
      <View style={styles.body}>
        <View style={styles.summaryBar}>
          <View style={styles.summaryCell}>
            <Text style={styles.summaryLabel}>Messages</Text>
            <Text style={styles.summaryValue}>{`${assistantMessages.length}`}</Text>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryCell}>
            <Text style={styles.summaryLabel}>Tokens</Text>
            <Text style={styles.summaryValue}>{totalTokens.toLocaleString()}</Text>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryCell}>
            <Text style={styles.summaryLabel}>Est. cost</Text>
            <Text style={styles.summaryValue}>{formatCost(totalCostUsd)}</Text>
          </View>
        </View>

        {onRefresh ? (
          <View style={styles.refreshRow}>
            <SpringButton
              label="Refresh traces"
              variant="secondary"
              size="sm"
              loading={refreshing}
              icon={
                <RefreshCw
                  size={13}
                  strokeWidth={1.75}
                  color={colors.textPrimary}
                />
              }
              onPress={onRefresh}
            />
          </View>
        ) : null}

        {recentMessages.length === 0 && recentTools.length === 0 ? (
          <Text style={typography.bodySecondary}>
            No persisted inference or tool traces yet. Send a prompt in Canvas to
            record latency, token usage, and cost here.
          </Text>
        ) : null}

        {recentMessages.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Recent model runs</Text>
            {recentMessages.map((msg, idx) => {
              const inTok = msg.inputTokens ?? 0;
              const outTok = msg.outputTokens ?? 0;
              const hasTokens = msg.inputTokens !== null || msg.outputTokens !== null;
              return (
                <View
                  key={msg.id}
                  style={[
                    styles.traceRow,
                    idx < recentMessages.length - 1 && styles.rowBorder,
                  ]}
                >
                  <View style={styles.traceMain}>
                    <Text style={styles.monoPrimary} numberOfLines={1}>
                      {msg.model ?? 'unknown-model'}
                    </Text>
                    <Text style={styles.monoMuted} numberOfLines={1}>
                      {`${msg.provider ?? 'provider'} · ${formatLatency(msg.latencyMs)}${
                        hasTokens ? ` · ${inTok}/${outTok} tok` : ''
                      }`}
                    </Text>
                  </View>
                  <Text style={styles.monoCost}>
                    {msg.estCostUsd !== null ? formatCost(msg.estCostUsd) : '—'}
                  </Text>
                </View>
              );
            })}
          </View>
        ) : null}

        {recentTools.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Recent tool calls</Text>
            {recentTools.map((call, idx) => {
              const badge = TOOL_STATUS_META[call.status];
              return (
                <View
                  key={call.id}
                  style={[
                    styles.traceRow,
                    idx < recentTools.length - 1 && styles.rowBorder,
                  ]}
                >
                  <View style={styles.traceMain}>
                    <Text style={styles.monoPrimary} numberOfLines={1}>
                      {call.toolName}
                    </Text>
                    <Text style={styles.monoMuted}>{call.riskLevel}</Text>
                  </View>
                  <View
                    style={[
                      styles.statusBadge,
                      {
                        backgroundColor: badge.bg,
                        borderColor: badge.border,
                      },
                    ]}
                  >
                    <Text style={[styles.statusBadgeText, { color: badge.color }]}>
                      {call.status}
                    </Text>
                  </View>
                </View>
              );
            })}
          </View>
        ) : null}
      </View>
    </SurfaceCard>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  titleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  body: {
    gap: spacing.md,
  },
  summaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    paddingVertical: spacing.md,
  },
  summaryCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  summaryDivider: {
    width: layout.borderWidth,
    height: 28,
    backgroundColor: colors.border,
  },
  summaryLabel: {
    ...typography.meta,
    color: colors.textMuted,
  },
  summaryValue: {
    ...typography.codeSmall,
    color: colors.textPrimary,
    fontWeight: '600',
  },
  refreshRow: {
    flexDirection: 'row',
  },
  section: {
    gap: spacing.xs,
  },
  sectionTitle: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '600',
    marginBottom: 2,
  },
  traceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
    gap: spacing.md,
  },
  rowBorder: {
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: colors.border,
  },
  traceMain: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  monoPrimary: {
    ...typography.codeSmall,
    color: colors.textPrimary,
  },
  monoMuted: {
    ...typography.meta,
    color: colors.textMuted,
  },
  monoCost: {
    ...typography.codeSmall,
    color: colors.textSecondary,
  },
  statusBadge: {
    borderRadius: radii.full,
    borderWidth: layout.borderWidth,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  statusBadgeText: {
    ...typography.meta,
    fontSize: 10,
    lineHeight: 14,
    fontWeight: '600',
  },
});
