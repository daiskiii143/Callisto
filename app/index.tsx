import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowUp,
  ArrowUpRight,
  Plus,
  Square,
} from 'lucide-react-native';

import {
  ApprovalSheet,
  ExpandablePill,
  SpringButton,
  SurfaceCard,
} from '@/components';
import {
  approveDesignSpec,
  buildSystemPrompt,
  compressContextMessages,
  createDefaultDesignSpec,
  detectUiBuildPrompt,
  skipDesignSpec,
  updateDesignSpec,
  type DesignSpec,
  type PendingToolApproval,
} from '@/agent';
import { LivingIndicator, haptics, type LivingIndicatorState } from '@/motion';
import {
  PROVIDER_DEFAULTS,
  streamChatCompletion,
  type ChatMessageInput,
} from '@/providers';
import {
  DEFAULT_MODEL_ROUTING,
  checkpointsRepo,
  getSecret,
  messagesRepo,
  projectsRepo,
  settingsRepo,
  threadsRepo,
  type MessageRecord,
  type ModelRoutingConfig,
  type ThreadRecord,
} from '@/storage';
import { colors, layout, radii, spacing, typography } from '@/theme';

function formatLatency(ms: number | null): string | null {
  if (ms === null || ms < 0) {
    return null;
  }
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

function formatTokens(input: number | null, output: number | null): string | null {
  if (input === null && output === null) {
    return null;
  }
  const total = (input ?? 0) + (output ?? 0);
  if (total <= 0) {
    return null;
  }
  return `${total} tok`;
}

function formatCost(cost: number | null): string | null {
  if (cost === null || cost <= 0) {
    return null;
  }
  return cost < 0.01 ? `$${cost.toFixed(4)}` : `$${cost.toFixed(3)}`;
}

function deriveThreadTitle(prompt: string): string {
  const clean = prompt.replace(/\s+/g, ' ').trim();
  if (!clean) {
    return 'New session';
  }
  return clean.length > 42 ? `${clean.slice(0, 42).trimEnd()}...` : clean;
}

export default function CommandCanvasScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stickToBottomRef = useRef(true);

  const [projectId, setProjectId] = useState<string | null>(null);
  const [agentRules, setAgentRules] = useState('');
  const [threads, setThreads] = useState<ThreadRecord[]>([]);
  const [activeThread, setActiveThread] = useState<ThreadRecord | null>(null);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [threadMenuOpen, setThreadMenuOpen] = useState(false);

  const [routing, setRouting] = useState<ModelRoutingConfig>(DEFAULT_MODEL_ROUTING);
  const [hasActiveKey, setHasActiveKey] = useState<boolean>(true);
  const [promptText, setPromptText] = useState('');

  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [statusState, setStatusState] = useState<LivingIndicatorState>('idle');
  const [statusLabel, setStatusLabel] = useState('Ready');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [proposedSpec, setProposedSpec] = useState<DesignSpec | null>(null);
  const [pendingSpecPrompt, setPendingSpecPrompt] = useState<string | null>(null);
  const [approvedSpec, setApprovedSpec] = useState<DesignSpec | null>(null);
  const [pendingApproval, setPendingApproval] =
    useState<PendingToolApproval | null>(null);
  const [approvalBusy, setApprovalBusy] = useState(false);

  const bottomClearance =
    layout.bottomNavHeight + Math.max(insets.bottom, spacing.sm) + spacing.sm;

  const loadPendingApprovalForThread = useCallback(async (threadId: string) => {
    try {
      const calls = await messagesRepo.listToolCallsForThread(threadId, 100);
      const pending = calls.find((call) => call.status === 'pending');
      if (!pending) {
        setPendingApproval(null);
        return;
      }
      let parsedArgs: Record<string, unknown> = {};
      try {
        const obj = JSON.parse(pending.argsJson) as unknown;
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          parsedArgs = obj as Record<string, unknown>;
        }
      } catch {
        parsedArgs = {};
      }
      setPendingApproval({
        toolCallId: pending.id,
        messageId: pending.messageId,
        threadId: pending.threadId,
        toolName: pending.toolName,
        riskLevel: pending.riskLevel,
        args: parsedArgs,
        argsJson: pending.argsJson,
      });
    } catch {
      // Keep UI responsive if check fails.
    }
  }, []);

  const refreshConfigAndKey = useCallback(async () => {
    try {
      const [cfg, proj] = await Promise.all([
        settingsRepo.getModelRoutingConfig(),
        projectsRepo.getOrCreateDefaultProject(),
      ]);
      setRouting(cfg);
      setProjectId(proj.id);
      setAgentRules(proj.agentRules);

      const defaults = PROVIDER_DEFAULTS[cfg.activeProvider];
      if (!defaults.requiresApiKey) {
        setHasActiveKey(Boolean(cfg.customBaseUrl.trim()));
      } else {
        const key = await getSecret(cfg.activeProvider);
        setHasActiveKey(Boolean(key));
      }
    } catch {
      // Leave prior state intact; surface errors on explicit actions.
    }
  }, []);

  const loadWorkspace = useCallback(async () => {
    try {
      const proj = await projectsRepo.getOrCreateDefaultProject();
      setProjectId(proj.id);
      setAgentRules(proj.agentRules);

      const existingThreads = await threadsRepo.listThreads({
        projectId: proj.id,
        limit: 30,
      });

      let current = existingThreads[0] ?? null;
      if (!current) {
        current = await threadsRepo.createThread({
          projectId: proj.id,
          title: 'New session',
        });
        setThreads([current]);
      } else {
        setThreads(existingThreads);
      }

      setActiveThread(current);
      const threadMsgs = await messagesRepo.listMessages(current.id, 200);
      setMessages(threadMsgs);
      await loadPendingApprovalForThread(current.id);
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Could not load threads.';
      setErrorBanner(msg);
      setStatusState('error');
      setStatusLabel('Error');
    }
  }, []);

  useEffect(() => {
    void loadWorkspace();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadWorkspace]);

  useFocusEffect(
    useCallback(() => {
      void refreshConfigAndKey();
    }, [refreshConfigAndKey]),
  );

  const scrollToEndIfSticky = useCallback((animated = true) => {
    if (!stickToBottomRef.current) {
      return;
    }
    requestAnimationFrame(() => {
      scrollRef.current?.scrollToEnd({ animated });
    });
  }, []);

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const distanceFromBottom =
      contentSize.height - (contentOffset.y + layoutMeasurement.height);
    stickToBottomRef.current = distanceFromBottom < 80;
  };

  const handleSelectThread = async (thread: ThreadRecord) => {
    if (streaming) {
      return;
    }
    void haptics.selection();
    setThreadMenuOpen(false);
    setErrorBanner(null);
    setProposedSpec(null);
    setPendingSpecPrompt(null);
    setApprovedSpec(null);
    setActiveThread(thread);
    const threadMsgs = await messagesRepo.listMessages(thread.id, 200);
    setMessages(threadMsgs);
    await loadPendingApprovalForThread(thread.id);
    stickToBottomRef.current = true;
    scrollToEndIfSticky(false);
  };

  const handleNewThread = async () => {
    if (streaming) {
      return;
    }
    void haptics.light();
    setThreadMenuOpen(false);
    setErrorBanner(null);
    setProposedSpec(null);
    setPendingSpecPrompt(null);
    setApprovedSpec(null);
    const pid = projectId ?? (await projectsRepo.getOrCreateDefaultProject()).id;
    const created = await threadsRepo.createThread({
      projectId: pid,
      title: 'New session',
    });
    setProjectId(pid);
    setThreads((prev) => [created, ...prev]);
    setActiveThread(created);
    setMessages([]);
    setPendingApproval(null);
    setStatusState('idle');
    setStatusLabel('Ready');
  };

  const handleStop = () => {
    void haptics.medium();
    abortRef.current?.abort();
  };

  const executeSend = async (trimmed: string, specForTurn: DesignSpec | null) => {
    setErrorBanner(null);
    stickToBottomRef.current = true;
    void haptics.light();

    let thread = activeThread;
    if (!thread) {
      const pid = projectId ?? (await projectsRepo.getOrCreateDefaultProject()).id;
      thread = await threadsRepo.createThread({
        projectId: pid,
        title: deriveThreadTitle(trimmed),
      });
      setProjectId(pid);
      setActiveThread(thread);
      setThreads((prev) => [thread as ThreadRecord, ...prev]);
    } else if (messages.length === 0 && thread.title === 'New session') {
      const nextTitle = deriveThreadTitle(trimmed);
      await threadsRepo.renameThread(thread.id, nextTitle);
      const renamed = { ...thread, title: nextTitle, updatedAt: Date.now() };
      thread = renamed;
      setActiveThread(renamed);
      setThreads((prev) =>
        prev.map((item) => (item.id === renamed.id ? renamed : item)),
      );
    }

    const userMsg = await messagesRepo.addMessage({
      threadId: thread.id,
      role: 'user',
      content: trimmed,
    });
    const rawHistory: ChatMessageInput[] = [
      ...messages
        .filter((m) => m.role === 'user' || m.role === 'assistant' || m.role === 'system')
        .map((m) => ({
          role: m.role,
          content: m.content,
        })),
      { role: 'user', content: trimmed },
    ];

    const systemPrompt = buildSystemPrompt({
      agentRules,
      activeDesignSpec: specForTurn,
    });
    const compressed = compressContextMessages({
      messages: rawHistory,
      systemPrompt,
    });

    setMessages((prev) => [...prev, userMsg]);
    scrollToEndIfSticky(true);

    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    setStreamingText('');
    setStatusState('thinking');
    setStatusLabel('Thinking');

    let receivedFirstToken = false;

    try {
      const result = await streamChatCompletion({
        messages: compressed.messages,
        systemPrompt,
        signal: controller.signal,
        onEvent(event) {
          if (event.type === 'token') {
            if (!receivedFirstToken) {
              receivedFirstToken = true;
              setStatusState('building');
              setStatusLabel('Streaming');
            }
            setStreamingText((prev) => prev + event.delta);
            scrollToEndIfSticky(false);
          } else if (event.type === 'status') {
            setStatusState('thinking');
            setStatusLabel(event.status === 'fallback' ? 'Fallback' : 'Retrying');
          }
        },
      });

      if (result.content.trim().length > 0) {
        const persisted = await messagesRepo.addMessage({
          threadId: thread.id,
          role: 'assistant',
          content: result.content,
          model: result.model,
          provider: result.provider,
          inputTokens: result.usage.inputTokens ?? null,
          outputTokens: result.usage.outputTokens ?? null,
          latencyMs: result.latencyMs,
          estCostUsd: result.usage.estCostUsd ?? null,
        });
        setMessages((prev) => [...prev, persisted]);
        setThreads((prev) => {
          const updatedThread = {
            ...thread,
            updatedAt: persisted.createdAt,
          };
          return [
            updatedThread,
            ...prev.filter((item) => item.id !== updatedThread.id),
          ];
        });
      }

      if (result.aborted) {
        setStatusState('idle');
        setStatusLabel('Stopped');
      } else {
        void haptics.success();
        setStatusState('idle');
        setStatusLabel(result.usedFallback ? 'Fallback done' : 'Ready');
      }
      scrollToEndIfSticky(true);
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Streaming request failed.';
      setErrorBanner(msg);
      setStatusState('error');
      setStatusLabel('Error');
      void haptics.warning();
    } finally {
      abortRef.current = null;
      setStreaming(false);
      setStreamingText('');
    }
  };

  const handleSend = async () => {
    const trimmed = promptText.trim();
    if (!trimmed || streaming) {
      return;
    }

    if (!approvedSpec && detectUiBuildPrompt(trimmed)) {
      const draftSpec = createDefaultDesignSpec(trimmed);
      setProposedSpec(draftSpec);
      setPendingSpecPrompt(trimmed);
      setPromptText('');
      setStatusState('thinking');
      setStatusLabel('Spec gate');
      void haptics.selection();
      return;
    }

    setPromptText('');
    await executeSend(trimmed, approvedSpec);
  };

  const handleApproveSpec = async () => {
    if (!proposedSpec || !pendingSpecPrompt) {
      return;
    }
    const nextSpec = approveDesignSpec(proposedSpec);
    const prompt = pendingSpecPrompt;
    setApprovedSpec(nextSpec);
    setProposedSpec(null);
    setPendingSpecPrompt(null);
    await executeSend(prompt, nextSpec);
  };

  const handleSkipSpec = async () => {
    if (!proposedSpec || !pendingSpecPrompt) {
      return;
    }
    const skipped = skipDesignSpec(proposedSpec);
    const prompt = pendingSpecPrompt;
    setApprovedSpec(skipped);
    setProposedSpec(null);
    setPendingSpecPrompt(null);
    await executeSend(prompt, null);
  };

  const handleCancelSpec = () => {
    if (pendingSpecPrompt) {
      setPromptText(pendingSpecPrompt);
    }
    setProposedSpec(null);
    setPendingSpecPrompt(null);
    setStatusState('idle');
    setStatusLabel('Ready');
    void haptics.selection();
  };

  const handleApproveToolCall = async (approval: PendingToolApproval) => {
    setApprovalBusy(true);
    try {
      await messagesRepo.updateToolCallStatus(approval.toolCallId, 'approved');
      const ckpt = await checkpointsRepo.getLatestCheckpoint(approval.threadId);
      if (ckpt && ckpt.status === 'waiting_approval') {
        await checkpointsRepo.updateCheckpointStatus(ckpt.id, 'running');
      }
      setStatusState('idle');
      setStatusLabel(`Approved ${approval.toolName}`);
      await loadPendingApprovalForThread(approval.threadId);
    } catch (error) {
      setErrorBanner(
        error instanceof Error ? error.message : 'Failed to approve tool call.',
      );
    } finally {
      setApprovalBusy(false);
    }
  };

  const handleRejectToolCall = async (approval: PendingToolApproval) => {
    setApprovalBusy(true);
    try {
      await messagesRepo.updateToolCallStatus(
        approval.toolCallId,
        'rejected',
        JSON.stringify({ ok: false, content: `Rejected ${approval.toolName}` }),
      );
      const ckpt = await checkpointsRepo.getLatestCheckpoint(approval.threadId);
      if (ckpt && ckpt.status === 'waiting_approval') {
        await checkpointsRepo.updateCheckpointStatus(ckpt.id, 'completed');
      }
      setStatusState('idle');
      setStatusLabel(`Rejected ${approval.toolName}`);
      await loadPendingApprovalForThread(approval.threadId);
    } catch (error) {
      setErrorBanner(
        error instanceof Error ? error.message : 'Failed to reject tool call.',
      );
    } finally {
      setApprovalBusy(false);
    }
  };

  const activeProviderMeta = PROVIDER_DEFAULTS[routing.activeProvider];
  const visibleMessages = messages.filter((m) => m.role !== 'system');

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { paddingTop: insets.top }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.topArea}>
        <View style={styles.header}>
          <Text style={typography.display}>Callisto</Text>
          <LivingIndicator state={statusState} label={statusLabel} />
        </View>

        <View style={styles.threadBar}>
          <ExpandablePill
            label={activeThread?.title ?? 'New session'}
            status={statusState}
            meta={`${visibleMessages.length}`}
            expanded={threadMenuOpen}
            onToggle={setThreadMenuOpen}
            style={styles.threadPill}
          >
            <View style={styles.threadList}>
              {threads.map((item) => {
                const isCurrent = item.id === activeThread?.id;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => {
                      void handleSelectThread(item);
                    }}
                    style={({ pressed }) => [
                      styles.threadRow,
                      isCurrent && styles.threadRowActive,
                      pressed && styles.pressedOpacity,
                    ]}
                  >
                    <Text
                      style={[
                        styles.threadRowTitle,
                        isCurrent && { color: colors.textPrimary },
                      ]}
                      numberOfLines={1}
                    >
                      {item.title}
                    </Text>
                    {isCurrent ? (
                      <Text style={typography.meta}>Active</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </ExpandablePill>

          <SpringButton
            label="New"
            variant="secondary"
            size="md"
            disabled={streaming}
            icon={<Plus size={15} strokeWidth={1.75} color={colors.textPrimary} />}
            onPress={() => {
              void handleNewThread();
            }}
          />
        </View>

        {!hasActiveKey ? (
          <SurfaceCard elevated padding={spacing.md}>
            <View style={styles.missingKeyRow}>
              <View style={styles.missingKeyCopy}>
                <Text style={typography.label}>
                  {`${activeProviderMeta.displayName} key not set`}
                </Text>
                <Text style={typography.caption}>
                  Add a key or base URL in Control Hub to start streaming.
                </Text>
              </View>
              <SpringButton
                label="Control"
                size="sm"
                variant="primary"
                iconPosition="right"
                icon={<ArrowUpRight size={14} strokeWidth={1.75} color={colors.accentInk} />}
                onPress={() => router.navigate('/control')}
              />
            </View>
          </SurfaceCard>
        ) : null}

        {errorBanner ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText}>{errorBanner}</Text>
          </View>
        ) : null}
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.feed}
        contentContainerStyle={styles.feedContent}
        keyboardShouldPersistTaps="handled"
        onScroll={handleScroll}
        scrollEventThrottle={32}
        showsVerticalScrollIndicator={false}
      >
        {visibleMessages.length === 0 && !streaming ? (
          <View style={styles.emptyState}>
            <Text style={typography.heading}>Ready to build</Text>
            <Text style={styles.emptyCopy}>
              {`${activeProviderMeta.displayName} · ${routing.activeModel}`}
            </Text>
            <Text style={styles.emptyHint}>
              Send a prompt to stream directly from your configured BYOK provider.
              All threads persist locally in SQLite.
            </Text>
          </View>
        ) : null}

        {visibleMessages.map((msg) => {
          const isUser = msg.role === 'user';
          const telemetryParts = [
            msg.model,
            formatLatency(msg.latencyMs),
            formatTokens(msg.inputTokens, msg.outputTokens),
            formatCost(msg.estCostUsd),
          ].filter((part): part is string => Boolean(part));

          return (
            <View
              key={msg.id}
              style={[
                styles.messageWrap,
                isUser ? styles.userWrap : styles.assistantWrap,
              ]}
            >
              <View
                style={[
                  styles.bubble,
                  isUser ? styles.userBubble : styles.assistantBubble,
                ]}
              >
                <Text
                  selectable
                  style={isUser ? typography.body : styles.assistantText}
                >
                  {msg.content}
                </Text>
              </View>

              {!isUser && telemetryParts.length > 0 ? (
                <Text style={styles.telemetry} numberOfLines={1}>
                  {telemetryParts.join(' · ')}
                </Text>
              ) : null}
            </View>
          );
        })}

        {streaming ? (
          <View style={[styles.messageWrap, styles.assistantWrap]}>
            <View style={[styles.bubble, styles.assistantBubble, styles.streamingBubble]}>
              {streamingText ? (
                <Text selectable style={styles.assistantText}>
                  {streamingText}
                </Text>
              ) : (
                <LivingIndicator state={statusState} label={statusLabel} />
              )}
            </View>
          </View>
        ) : null}
      </ScrollView>

        {proposedSpec ? (
          <View style={styles.specGateWrap}>
            <SurfaceCard
              elevated
              active
              collapsible
              defaultExpanded
              toggleAccessibilityLabel="Toggle design spec gate"
              header={
                <View style={styles.specHeader}>
                  <Text style={typography.heading}>Design spec gate</Text>
                  <Text style={typography.caption} numberOfLines={1}>
                    {proposedSpec.title}
                  </Text>
                </View>
              }
            >
              <View style={styles.specBody}>
                <View style={styles.specField}>
                  <Text style={styles.specLabel}>Aesthetic direction</Text>
                  <TextInput
                    value={proposedSpec.aestheticDirection}
                    onChangeText={(text) =>
                      setProposedSpec((prev) =>
                        prev ? updateDesignSpec(prev, { aestheticDirection: text }) : prev,
                      )
                    }
                    multiline
                    style={styles.specInput}
                  />
                </View>

                <View style={styles.specField}>
                  <Text style={styles.specLabel}>Palette</Text>
                  <View style={styles.specSwatches}>
                    {proposedSpec.paletteTokens.map((token) => (
                      <View key={token.name} style={styles.specSwatchChip}>
                        <View
                          style={[
                            styles.specSwatchDot,
                            { backgroundColor: token.hex },
                          ]}
                        />
                        <Text style={typography.meta}>{token.name}</Text>
                      </View>
                    ))}
                  </View>
                </View>

                <View style={styles.specActions}>
                  <SpringButton
                    label="Approve & Build"
                    variant="primary"
                    size="sm"
                    onPress={() => {
                      void handleApproveSpec();
                    }}
                  />
                  <SpringButton
                    label="Skip"
                    variant="secondary"
                    size="sm"
                    onPress={() => {
                      void handleSkipSpec();
                    }}
                  />
                  <SpringButton
                    label="Cancel"
                    variant="ghost"
                    size="sm"
                    onPress={handleCancelSpec}
                  />
                </View>
              </View>
            </SurfaceCard>
          </View>
        ) : null}

      <View style={[styles.composerDock, { paddingBottom: bottomClearance }]}>
        <View style={styles.composer}>
          <TextInput
            value={promptText}
            onChangeText={setPromptText}
            placeholder="Message Callisto..."
            placeholderTextColor={colors.textMuted}
            multiline
            maxLength={16000}
            editable={!streaming}
            textAlignVertical="center"
            style={styles.composerInput}
          />
          {streaming ? (
            <SpringButton
              variant="danger"
              size="md"
              accessibilityLabel="Stop streaming"
              icon={<Square size={15} strokeWidth={2} color={colors.statusError} />}
              onPress={handleStop}
              style={styles.sendButton}
            />
          ) : (
            <SpringButton
              variant="primary"
              size="md"
              accessibilityLabel="Send message"
              disabled={!promptText.trim()}
              icon={<ArrowUp size={17} strokeWidth={2} color={colors.accentInk} />}
              onPress={() => {
                void handleSend();
              }}
              style={styles.sendButton}
            />
          )}
        </View>
      </View>

      <ApprovalSheet
        approval={pendingApproval}
        busy={approvalBusy}
        onApprove={(item) => {
          void handleApproveToolCall(item);
        }}
        onReject={(item) => {
          void handleRejectToolCall(item);
        }}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  topArea: {
    paddingHorizontal: layout.screenPaddingX,
    paddingTop: spacing.lg,
    gap: spacing.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  threadBar: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  threadPill: {
    flex: 1,
  },
  threadList: {
    gap: spacing.xs,
  },
  threadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 40,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.sm,
    gap: spacing.sm,
  },
  threadRowActive: {
    backgroundColor: colors.surfaceElevated,
  },
  threadRowTitle: {
    ...typography.caption,
    color: colors.textSecondary,
    flex: 1,
  },
  pressedOpacity: {
    opacity: 0.75,
  },
  missingKeyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  missingKeyCopy: {
    flex: 1,
    gap: 2,
  },
  errorBanner: {
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: 'rgba(248, 113, 113, 0.32)',
    backgroundColor: colors.statusErrorSubtle,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  errorBannerText: {
    ...typography.caption,
    color: colors.statusError,
  },
  feed: {
    flex: 1,
  },
  feedContent: {
    paddingHorizontal: layout.screenPaddingX,
    paddingVertical: spacing.lg,
    gap: spacing.md,
  },
  emptyState: {
    marginTop: spacing.xxxl,
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  emptyCopy: {
    ...typography.codeSmall,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  emptyHint: {
    ...typography.bodySecondary,
    textAlign: 'center',
    maxWidth: 320,
    marginTop: spacing.xs,
  },
  messageWrap: {
    gap: spacing.xs,
  },
  userWrap: {
    alignItems: 'flex-end',
  },
  assistantWrap: {
    alignItems: 'stretch',
  },
  bubble: {
    borderRadius: radii.lg,
    borderWidth: layout.borderWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  userBubble: {
    maxWidth: '86%',
    backgroundColor: colors.surfaceElevated,
    borderColor: colors.borderStrong,
  },
  assistantBubble: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
  },
  streamingBubble: {
    borderColor: colors.borderStrong,
  },
  assistantText: {
    ...typography.body,
    color: colors.textPrimary,
  },
  telemetry: {
    ...typography.meta,
    color: colors.textMuted,
    paddingHorizontal: spacing.xs,
  },
  composerDock: {
    paddingHorizontal: layout.screenPaddingX,
    paddingTop: spacing.sm,
    backgroundColor: colors.bg,
  },
  specGateWrap: {
    paddingHorizontal: layout.screenPaddingX,
    paddingTop: spacing.sm,
  },
  specHeader: {
    gap: 2,
  },
  specBody: {
    gap: spacing.md,
  },
  specField: {
    gap: spacing.xs,
  },
  specLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  specInput: {
    ...typography.caption,
    color: colors.textPrimary,
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 56,
  },
  specSwatches: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  specSwatchChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderRadius: radii.full,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  specSwatchDot: {
    width: 10,
    height: 10,
    borderRadius: radii.full,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
  },
  specActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    borderRadius: radii.xl,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    padding: spacing.xs,
    paddingLeft: spacing.md,
  },
  composerInput: {
    ...typography.body,
    color: colors.textPrimary,
    flex: 1,
    minHeight: layout.minTouchTarget,
    maxHeight: 120,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
  },
  sendButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    paddingHorizontal: 0,
    borderRadius: radii.full,
  },
});
