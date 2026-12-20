import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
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
  ChevronDown,
  MessageSquare,
  Plus,
  Square,
  X,
} from 'lucide-react-native';

import {
  ApprovalSheet,
  ModelPickerSheet,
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
  AUTO_FREE_MODEL_ID,
  PROVIDER_DEFAULTS,
  getCachedModels,
  getModelShortLabel,
  streamChatCompletion,
  type ChatMessageInput,
  type ModelOption,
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
  type ProviderId,
  type ThreadRecord,
} from '@/storage';
import { colors, layout, radii, spacing, typography } from '@/theme';

const STARTER_CHIPS = [
  'Build a portfolio site',
  'Explain a repo file',
  'Draft a landing page',
] as const;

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
    return 'New chat';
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
  const [threadSheetOpen, setThreadSheetOpen] = useState(false);

  const [routing, setRouting] = useState<ModelRoutingConfig>(DEFAULT_MODEL_ROUTING);
  const [cachedModels, setCachedModels] = useState<ModelOption[]>([]);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [hasActiveKey, setHasActiveKey] = useState<boolean>(true);
  const [promptText, setPromptText] = useState('');
  const [keyboardVisible, setKeyboardVisible] = useState(false);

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

  useEffect(() => {
    const showEvent =
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent =
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => {
      setKeyboardVisible(true);
      requestAnimationFrame(() => {
        scrollRef.current?.scrollToEnd({ animated: true });
      });
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardVisible(false);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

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

      const [key, cached] = await Promise.all([
        PROVIDER_DEFAULTS[cfg.activeProvider].requiresApiKey
          ? getSecret(cfg.activeProvider)
          : Promise.resolve(cfg.customBaseUrl.trim() ? 'ok' : null),
        getCachedModels(cfg.activeProvider),
      ]);
      setHasActiveKey(Boolean(key));
      setCachedModels(cached.models);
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
          title: 'New chat',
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
        error instanceof Error ? error.message : 'Could not load chats.';
      setErrorBanner(msg);
      setStatusState('error');
      setStatusLabel('Error');
    }
  }, [loadPendingApprovalForThread]);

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

  const handleSelectModel = async (provider: ProviderId, modelId: string) => {
    try {
      const next = await settingsRepo.saveModelRoutingConfig({
        activeProvider: provider,
        activeModel: modelId,
      });
      setRouting(next);
      const [key, cached] = await Promise.all([
        PROVIDER_DEFAULTS[provider].requiresApiKey
          ? getSecret(provider)
          : Promise.resolve(next.customBaseUrl.trim() ? 'ok' : null),
        getCachedModels(provider),
      ]);
      setHasActiveKey(Boolean(key));
      setCachedModels(cached.models);
      setErrorBanner(null);
      if (statusState === 'error') {
        setStatusState('idle');
        setStatusLabel('Ready');
      }
    } catch (error) {
      setErrorBanner(
        error instanceof Error ? error.message : 'Could not switch model.',
      );
    }
  };

  const handleSelectThread = async (thread: ThreadRecord) => {
    if (streaming) {
      return;
    }
    void haptics.selection();
    setThreadSheetOpen(false);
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
    setThreadSheetOpen(false);
    setErrorBanner(null);
    setProposedSpec(null);
    setPendingSpecPrompt(null);
    setApprovedSpec(null);
    const pid = projectId ?? (await projectsRepo.getOrCreateDefaultProject()).id;
    const created = await threadsRepo.createThread({
      projectId: pid,
      title: 'New chat',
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
    } else if (
      messages.length === 0 &&
      (thread.title === 'New chat' || thread.title === 'New session')
    ) {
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
            setStatusLabel(event.status === 'fallback' ? 'Switching' : 'Retrying');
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
        setStatusLabel('Ready');
      }
      scrollToEndIfSticky(true);
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Request failed. Please try again.';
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

  const handleSend = async (overridePrompt?: string) => {
    const trimmed = (overridePrompt ?? promptText).trim();
    if (!trimmed || streaming) {
      return;
    }

    if (!approvedSpec && detectUiBuildPrompt(trimmed)) {
      const draftSpec = createDefaultDesignSpec(trimmed);
      setProposedSpec(draftSpec);
      setPendingSpecPrompt(trimmed);
      setPromptText('');
      setStatusState('thinking');
      setStatusLabel('Review');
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
      setStatusLabel(`Approved`);
      await loadPendingApprovalForThread(approval.threadId);
    } catch (error) {
      setErrorBanner(
        error instanceof Error ? error.message : 'Failed to approve action.',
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
      setStatusLabel('Rejected');
      await loadPendingApprovalForThread(approval.threadId);
    } catch (error) {
      setErrorBanner(
        error instanceof Error ? error.message : 'Failed to reject action.',
      );
    } finally {
      setApprovalBusy(false);
    }
  };

  const modelPillLabel = getModelShortLabel(
    routing.activeProvider,
    routing.activeModel || AUTO_FREE_MODEL_ID,
    cachedModels,
  );
  const visibleMessages = messages.filter((m) => m.role !== 'system');
  const indicatorDotColor =
    statusState === 'error'
      ? colors.statusError
      : statusState === 'idle'
        ? hasActiveKey
          ? colors.statusSuccess
          : colors.statusWarning
        : colors.accent;

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { paddingTop: insets.top }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.header}>
        <Pressable
          onPress={() => {
            if (threads.length > 0) {
              void haptics.selection();
              setThreadSheetOpen(true);
            }
          }}
          accessibilityRole="button"
          accessibilityLabel="Callisto chats"
          style={({ pressed }) => [styles.brandButton, pressed && styles.pressed]}
        >
          <Text style={styles.wordmark}>Callisto</Text>
          {threads.length > 1 ? (
            <ChevronDown size={14} strokeWidth={2} color={colors.textMuted} />
          ) : null}
        </Pressable>

        <View style={styles.headerRight}>
          <Pressable
            onPress={() => {
              void haptics.selection();
              setModelPickerOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Model: ${modelPillLabel}`}
            style={({ pressed }) => [styles.modelPill, pressed && styles.pressed]}
          >
            <LivingIndicator
              state={statusState}
              tintColor={indicatorDotColor}
            />
            <Text style={styles.modelPillText} numberOfLines={1}>
              {modelPillLabel}
            </Text>
            <ChevronDown size={12} strokeWidth={2} color={colors.textMuted} />
          </Pressable>

          <Pressable
            onPress={() => {
              void handleNewThread();
            }}
            disabled={streaming}
            accessibilityRole="button"
            accessibilityLabel="New chat"
            style={({ pressed }) => [
              styles.newChatBtn,
              streaming && styles.disabledBtn,
              pressed && styles.pressed,
            ]}
          >
            <Plus size={18} strokeWidth={1.9} color={colors.textPrimary} />
          </Pressable>
        </View>
      </View>

      {errorBanner ? (
        <View style={styles.errorWrap}>
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText} numberOfLines={3}>
              {errorBanner}
            </Text>
            <Pressable
              onPress={() => setErrorBanner(null)}
              hitSlop={8}
              accessibilityLabel="Dismiss error"
            >
              <X size={14} strokeWidth={2} color={colors.statusError} />
            </Pressable>
          </View>
        </View>
      ) : null}

      <ScrollView
        ref={scrollRef}
        style={styles.feed}
        contentContainerStyle={[
          styles.feedContent,
          visibleMessages.length === 0 && !streaming && styles.feedContentEmpty,
        ]}
        keyboardShouldPersistTaps="handled"
        onScroll={handleScroll}
        scrollEventThrottle={32}
        showsVerticalScrollIndicator={false}
      >
        {visibleMessages.length === 0 && !streaming ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyGreeting}>What are we building?</Text>

            {!hasActiveKey ? (
              <Pressable
                onPress={() => {
                  void haptics.selection();
                  router.navigate('/control');
                }}
                accessibilityRole="button"
                accessibilityLabel="Add API key to start"
                style={({ pressed }) => [
                  styles.addKeyPill,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.addKeyPillText}>Add API key to start →</Text>
              </Pressable>
            ) : null}

            <View style={styles.starterRow}>
              {STARTER_CHIPS.map((prompt) => (
                <Pressable
                  key={prompt}
                  onPress={() => {
                    if (!hasActiveKey) {
                      setPromptText(prompt);
                      void haptics.selection();
                      return;
                    }
                    void handleSend(prompt);
                  }}
                  style={({ pressed }) => [
                    styles.starterChip,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.starterChipText}>{prompt}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {visibleMessages.map((msg) => {
          const isUser = msg.role === 'user';
          const telemetryParts = [
            msg.model ? getModelShortLabel(routing.activeProvider, msg.model, cachedModels) : null,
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
            padding={spacing.md}
            toggleAccessibilityLabel="Toggle design plan"
            header={
              <View style={styles.specHeader}>
                <Text style={typography.heading}>Quick design plan</Text>
                <Text style={typography.caption} numberOfLines={1}>
                  {proposedSpec.title}
                </Text>
              </View>
            }
          >
            <View style={styles.specBody}>
              <View style={styles.specField}>
                <Text style={styles.specLabel}>Direction</Text>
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

              <View style={styles.specActions}>
                <SpringButton
                  label="Build"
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

      <View
        style={[
          styles.composerDock,
          { paddingBottom: keyboardVisible ? spacing.sm : spacing.md },
        ]}
      >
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
            <Pressable
              onPress={handleStop}
              accessibilityRole="button"
              accessibilityLabel="Stop response"
              style={({ pressed }) => [
                styles.stopButton,
                pressed && styles.pressed,
              ]}
            >
              <Square size={14} strokeWidth={2.2} color={colors.statusError} />
            </Pressable>
          ) : (
            <Pressable
              onPress={() => {
                void handleSend();
              }}
              disabled={!promptText.trim()}
              accessibilityRole="button"
              accessibilityLabel="Send message"
              style={({ pressed }) => [
                styles.sendButton,
                !promptText.trim() && styles.sendButtonDisabled,
                pressed && Boolean(promptText.trim()) && styles.pressed,
              ]}
            >
              <ArrowUp
                size={18}
                strokeWidth={2.2}
                color={promptText.trim() ? colors.accentInk : colors.textMuted}
              />
            </Pressable>
          )}
        </View>
      </View>

      <ModelPickerSheet
        visible={modelPickerOpen}
        activeProvider={routing.activeProvider}
        activeModel={routing.activeModel}
        onClose={() => setModelPickerOpen(false)}
        onSelect={(provider, modelId) => {
          void handleSelectModel(provider, modelId);
        }}
      />

      <Modal
        visible={threadSheetOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setThreadSheetOpen(false)}
        statusBarTranslucent
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={styles.modalDismiss}
            onPress={() => setThreadSheetOpen(false)}
          />
          <View
            style={[
              styles.threadSheet,
              { paddingBottom: Math.max(insets.bottom, spacing.lg) },
            ]}
          >
            <View style={styles.grabber} />
            <View style={styles.threadSheetHeader}>
              <Text style={typography.heading}>Chats</Text>
              <SpringButton
                label="New"
                size="sm"
                variant="primary"
                icon={<Plus size={14} strokeWidth={2} color={colors.accentInk} />}
                onPress={() => {
                  void handleNewThread();
                }}
              />
            </View>
            <ScrollView
              contentContainerStyle={styles.threadSheetList}
              showsVerticalScrollIndicator={false}
            >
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
                      pressed && styles.pressed,
                    ]}
                  >
                    <MessageSquare
                      size={15}
                      strokeWidth={1.75}
                      color={isCurrent ? colors.textPrimary : colors.textMuted}
                    />
                    <Text
                      style={[
                        styles.threadRowTitle,
                        isCurrent && styles.threadRowTitleActive,
                      ]}
                      numberOfLines={1}
                    >
                      {item.title}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>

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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: layout.screenPaddingX,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.05)',
  },
  brandButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: spacing.xs,
  },
  wordmark: {
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '600',
    letterSpacing: -0.5,
    color: colors.textPrimary,
    includeFontPadding: false,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    flexShrink: 1,
  },
  modelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    maxWidth: 185,
    paddingHorizontal: spacing.md - 2,
    borderRadius: radii.full,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  modelPillText: {
    ...typography.caption,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    color: colors.textPrimary,
    flexShrink: 1,
    includeFontPadding: false,
  },
  newChatBtn: {
    width: 36,
    height: 36,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
  },
  disabledBtn: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.72,
  },
  errorWrap: {
    paddingHorizontal: layout.screenPaddingX,
    paddingTop: spacing.sm,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: 'rgba(248, 113, 113, 0.3)',
    backgroundColor: colors.statusErrorSubtle,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  errorBannerText: {
    ...typography.caption,
    color: colors.statusError,
    flex: 1,
  },
  feed: {
    flex: 1,
  },
  feedContent: {
    paddingHorizontal: layout.screenPaddingX,
    paddingTop: spacing.lg,
    paddingBottom: spacing.lg,
    gap: spacing.md,
    flexGrow: 1,
  },
  feedContentEmpty: {
    justifyContent: 'center',
  },
  emptyState: {
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.xxxl,
  },
  emptyGreeting: {
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '600',
    letterSpacing: -0.6,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  addKeyPill: {
    paddingHorizontal: spacing.md + 2,
    paddingVertical: spacing.sm,
    borderRadius: radii.full,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  addKeyPillText: {
    ...typography.label,
    fontSize: 13,
    color: colors.textPrimary,
    includeFontPadding: false,
  },
  starterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  starterChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 1,
    borderRadius: radii.full,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  starterChipText: {
    ...typography.caption,
    fontSize: 13,
    lineHeight: 17,
    color: colors.textSecondary,
    fontWeight: '500',
    includeFontPadding: false,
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
    maxWidth: '85%',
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
    paddingTop: spacing.xs + 2,
    backgroundColor: colors.bg,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.sm,
    borderRadius: 26,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    paddingLeft: spacing.lg,
    paddingRight: 6,
    paddingVertical: 6,
  },
  composerInput: {
    ...typography.body,
    color: colors.textPrimary,
    flex: 1,
    minHeight: 38,
    maxHeight: 120,
    paddingTop: Platform.OS === 'ios' ? 8 : 6,
    paddingBottom: Platform.OS === 'ios' ? 8 : 6,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: radii.full,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButtonDisabled: {
    backgroundColor: colors.surfaceElevated,
  },
  stopButton: {
    width: 40,
    height: 40,
    borderRadius: radii.full,
    backgroundColor: colors.statusErrorSubtle,
    borderWidth: layout.borderWidth,
    borderColor: 'rgba(248, 113, 113, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  specGateWrap: {
    paddingHorizontal: layout.screenPaddingX,
    paddingTop: spacing.xs,
  },
  specHeader: {
    gap: 2,
  },
  specBody: {
    gap: spacing.sm,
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
    minHeight: 52,
  },
  specActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  modalDismiss: {
    flex: 1,
  },
  threadSheet: {
    maxHeight: '60%',
    backgroundColor: '#111114',
    borderTopLeftRadius: radii.xl + 4,
    borderTopRightRadius: radii.xl + 4,
    borderTopWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.md,
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: radii.full,
    backgroundColor: colors.borderStrong,
    alignSelf: 'center',
  },
  threadSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  threadSheetList: {
    gap: spacing.xs,
    paddingBottom: spacing.sm,
  },
  threadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: layout.minTouchTarget,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
  },
  threadRowActive: {
    backgroundColor: colors.surfaceElevated,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
  },
  threadRowTitle: {
    ...typography.label,
    color: colors.textSecondary,
    flex: 1,
  },
  threadRowTitleActive: {
    color: colors.textPrimary,
  },
});
