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
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import {
  Activity,
  Check,
  ChevronDown,
  FileCode2,
  Link2,
  MessageSquare,
  Plus,
  Square,
  X,
} from 'lucide-react-native';

import {
  ApprovalSheet,
  LiveRunModal,
  ModelPickerSheet,
  SpringButton,
  SurfaceCard,
  WaveMeshCanvas,
  WelcomeConnectView,
  useChrome,
  type LiveRunSnapshot,
  type LiveRunStageId,
} from '@/components';
import {
  approveDesignSpec,
  createDefaultDesignSpec,
  createToolRegistry,
  detectUiBuildPrompt,
  runAgentTurn,
  skipDesignSpec,
  updateDesignSpec,
  type AgentToolLifecycleEvent,
  type ApprovalDecision,
  type DesignSpec,
  type PendingToolApproval,
} from '@/agent';
import {
  clearThreadActiveBranch,
  extractGitHubRepoUrlFromText,
  getPullRequestState,
  getRepoMetadata,
  getStagedPatchesForThread,
  parseGitHubRepoUrl,
  parseRepoFullName,
  registerCloudTools,
  setThreadActiveBranch,
  type RepoContext,
  type StagedPatch,
} from '@/cloud';
import { listMcpServers, registerMcpTools } from '@/mcp';
import { haptics } from '@/motion';
import {
  AUTO_FREE_MODEL_ID,
  PROVIDER_DEFAULTS,
  getCachedModels,
  getModelShortLabel,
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
  type ProjectRecord,
  type ProviderId,
  type ThreadRecord,
} from '@/storage';
import {
  colors,
  innerEdgeHighlight,
  layout,
  noFocusOutline,
  radii,
  spacing,
  typography,
} from '@/theme';

const QUICK_PILLS = [
  { label: 'New project', prompt: 'Scaffold a new project' },
  { label: 'Patch repo', prompt: 'Patch existing repository' },
] as const;

function formatLatency(ms: number | null): string | null {
  if (ms === null || ms < 0) return null;
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

function formatTokens(input: number | null, output: number | null): string | null {
  if (input === null && output === null) return null;
  const total = (input ?? 0) + (output ?? 0);
  return total > 0 ? `${total} tok` : null;
}

function formatCost(cost: number | null): string | null {
  if (cost === null || cost <= 0) return null;
  return cost < 0.01 ? `$${cost.toFixed(4)}` : `$${cost.toFixed(3)}`;
}

function deriveThreadTitle(prompt: string): string {
  const clean = prompt.replace(/\s+/g, ' ').trim();
  if (!clean) return 'New chat';
  return clean.length > 42 ? `${clean.slice(0, 42).trimEnd()}...` : clean;
}

function deriveRepoShortLabel(project: ProjectRecord | null): string {
  if (project?.repoFullName) {
    const parts = project.repoFullName.split('/');
    const repo = parts[1] ?? project.repoFullName;
    return `${repo} · ${project.defaultBranch || 'main'}`;
  }
  return 'Callisto · main';
}

function createInitialRunSnapshot(prompt: string, targetLabel: string): LiveRunSnapshot {
  const cleanPrompt = prompt.replace(/\s+/g, ' ').trim();
  const shortSummary =
    cleanPrompt.length > 36 ? `${cleanPrompt.slice(0, 36).trimEnd()}...` : cleanPrompt;
  return {
    targetLabel,
    subtitle: shortSummary || 'Active run',
    status: 'running',
    activeStage: 'thinking',
    progress: 0.24,
    stageNotes: {
      thinking: 'Analyzing prompt and workspace context',
      reading: 'Inspecting project rules and model route',
      patching: 'Preparing response and edits',
      checks: 'Typecheck & build verification queued',
    },
    logs: ['Started run'],
  };
}

function BreathingStatusDot({ color }: { color: string }) {
  const reducedMotion = useReducedMotion();
  const breath = useSharedValue(0.6);

  useEffect(() => {
    if (reducedMotion) {
      breath.value = 1;
      return;
    }
    breath.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.sin) }),
        withTiming(0.6, { duration: 1100, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(breath);
  }, [breath, reducedMotion]);

  const style = useAnimatedStyle(() => ({
    opacity: breath.value,
    transform: [{ scale: 0.9 + (breath.value - 0.6) * 0.75 }],
  }));

  return <Animated.View style={[styles.statusDot, { backgroundColor: color }, style]} />;
}

function DispatchArrowIcon({ color }: { color: string }) {
  return (
    <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
      <Path
        d="M8 12.5V3.5M8 3.5L4.25 7.25M8 3.5L11.75 7.25"
        stroke={color}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function PaperclipIcon({ color }: { color: string }) {
  return (
    <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
      <Path
        d="M11.5 7.25L7.25 11.5C6.15 12.6 4.35 12.6 3.25 11.5C2.15 10.4 2.15 8.6 3.25 7.5L8.25 2.5C9 1.75 10.25 1.75 11 2.5C11.75 3.25 11.75 4.5 11 5.25L6.25 10C5.9 10.35 5.35 10.35 5 10C4.65 9.65 4.65 9.1 5 8.75L9.25 4.5"
        stroke={color}
        strokeWidth={1.4}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export default function CommandCanvasScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const reducedMotion = useReducedMotion();
  const { setTabBarHidden } = useChrome();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const composerInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const abortRef = useRef<AbortController | null>(null);
  const approvalResolverRef = useRef<
    ((decision: ApprovalDecision | null) => void) | null
  >(null);
  const stickToBottomRef = useRef(true);
  const lastPromptRef = useRef<string | null>(null);

  const [isScreenFocused, setIsScreenFocused] = useState(true);
  const [initialized, setInitialized] = useState(false);
  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [agentRules, setAgentRules] = useState('');
  const [threads, setThreads] = useState<ThreadRecord[]>([]);
  const [activeThread, setActiveThread] = useState<ThreadRecord | null>(null);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [threadSheetOpen, setThreadSheetOpen] = useState(false);

  const [routing, setRouting] = useState<ModelRoutingConfig>(DEFAULT_MODEL_ROUTING);
  const [cachedModels, setCachedModels] = useState<ModelOption[]>([]);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [hasActiveKey, setHasActiveKey] = useState(false);
  const [hasGithubPat, setHasGithubPat] = useState(false);
  const [welcomeDismissed, setWelcomeDismissed] = useState(false);

  const [promptText, setPromptText] = useState('');
  const [composerFocused, setComposerFocused] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [proposedSpec, setProposedSpec] = useState<DesignSpec | null>(null);
  const [pendingSpecPrompt, setPendingSpecPrompt] = useState<string | null>(null);
  const [approvedSpec, setApprovedSpec] = useState<DesignSpec | null>(null);
  const [pendingApproval, setPendingApproval] =
    useState<PendingToolApproval | null>(null);
  const [stagedPatches, setStagedPatches] = useState<StagedPatch[]>([]);
  const [approvalBusy, setApprovalBusy] = useState(false);

  const [liveRunOpen, setLiveRunOpen] = useState(false);
  const [liveRun, setLiveRun] = useState<LiveRunSnapshot | null>(null);

  const [connectedChip, setConnectedChip] = useState<string | null>(null);
  const [suggestedRepo, setSuggestedRepo] = useState<{
    owner: string;
    repo: string;
    fullName: string;
  } | null>(null);
  const [attachSheetOpen, setAttachSheetOpen] = useState(false);
  const [attachMode, setAttachMode] = useState<'menu' | 'repo' | 'snippet'>('menu');
  const [attachRepoDraft, setAttachRepoDraft] = useState('');
  const [attachRepoBusy, setAttachRepoBusy] = useState(false);
  const [attachRepoError, setAttachRepoError] = useState<string | null>(null);
  const [snippetLabel, setSnippetLabel] = useState('');
  const [snippetBody, setSnippetBody] = useState('');
  const [attachedSnippet, setAttachedSnippet] = useState<{
    label: string;
    content: string;
  } | null>(null);

  // Subtle dispatch pulse matching Stitch `.dispatch-pulse` when ready to send.
  const sendPulse = useSharedValue(1);
  const canSend = promptText.trim().length > 0 && !streaming;

  useEffect(() => {
    if (!canSend || reducedMotion) {
      cancelAnimation(sendPulse);
      sendPulse.value = 1;
      return;
    }
    sendPulse.value = withRepeat(
      withSequence(
        withTiming(1.06, { duration: 1000, easing: Easing.out(Easing.cubic) }),
        withTiming(1, { duration: 1000, easing: Easing.inOut(Easing.cubic) }),
      ),
      -1,
      false,
    );
    return () => cancelAnimation(sendPulse);
  }, [canSend, reducedMotion, sendPulse]);

  const sendPulseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: sendPulse.value }],
  }));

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
      const pendingCalls = calls.filter((call) => call.status === 'pending');
      if (pendingCalls.length === 0) {
        setPendingApproval(null);
        return;
      }

      const hasActiveResolver = approvalResolverRef.current !== null;
      const surfaceable = hasActiveResolver
        ? pendingCalls.find(
            (call) =>
              call.riskLevel === 'write' || call.riskLevel === 'destructive',
          )
        : undefined;

      const stalePending = pendingCalls.filter(
        (call) => call.id !== surfaceable?.id,
      );

      for (const stale of stalePending) {
        await messagesRepo.updateToolCallStatus(
          stale.id,
          'failed',
          JSON.stringify({ ok: false, content: 'Interrupted' }),
        );
      }

      if (stalePending.length > 0 && !surfaceable) {
        const ckpt = await checkpointsRepo.getLatestCheckpoint(threadId);
        if (
          ckpt &&
          (ckpt.status === 'waiting_approval' || ckpt.status === 'running')
        ) {
          await checkpointsRepo.updateCheckpointStatus(ckpt.id, 'failed');
        }
      }

      if (!surfaceable) {
        setPendingApproval(null);
        return;
      }

      let parsedArgs: Record<string, unknown> = {};
      try {
        const obj = JSON.parse(surfaceable.argsJson) as unknown;
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          parsedArgs = obj as Record<string, unknown>;
        }
      } catch {
        parsedArgs = {};
      }
      setPendingApproval({
        toolCallId: surfaceable.id,
        messageId: surfaceable.messageId,
        threadId: surfaceable.threadId,
        toolName: surfaceable.toolName,
        riskLevel: surfaceable.riskLevel,
        args: parsedArgs,
        argsJson: surfaceable.argsJson,
      });
    } catch {
      // Keep UI responsive.
    }
  }, []);

  const refreshConfigAndKey = useCallback(async () => {
    try {
      const [cfg, proj, gh] = await Promise.all([
        settingsRepo.getModelRoutingConfig(),
        projectsRepo.getOrCreateDefaultProject(),
        getSecret('github_pat').catch(() => null),
      ]);
      setRouting(cfg);
      setProject(proj);
      setProjectId(proj.id);
      setAgentRules(proj.agentRules);
      setHasGithubPat(Boolean(gh));

      const [key, cached] = await Promise.all([
        PROVIDER_DEFAULTS[cfg.activeProvider].requiresApiKey
          ? getSecret(cfg.activeProvider).catch(() => null)
          : Promise.resolve(cfg.customBaseUrl.trim() ? 'ok' : null),
        getCachedModels(cfg.activeProvider),
      ]);
      setHasActiveKey(Boolean(key));
      setCachedModels(cached.models);
    } catch {
      // Leave prior state intact.
    }
  }, []);

  const loadWorkspace = useCallback(async () => {
    try {
      const [proj, cfg, gh] = await Promise.all([
        projectsRepo.getOrCreateDefaultProject(),
        settingsRepo.getModelRoutingConfig(),
        getSecret('github_pat').catch(() => null),
      ]);
      setProject(proj);
      setProjectId(proj.id);
      setAgentRules(proj.agentRules);
      setRouting(cfg);
      setHasGithubPat(Boolean(gh));

      const [key, cached, existingThreads] = await Promise.all([
        PROVIDER_DEFAULTS[cfg.activeProvider].requiresApiKey
          ? getSecret(cfg.activeProvider).catch(() => null)
          : Promise.resolve(cfg.customBaseUrl.trim() ? 'ok' : null),
        getCachedModels(cfg.activeProvider),
        threadsRepo.listThreads({ projectId: proj.id, limit: 30 }),
      ]);
      setHasActiveKey(Boolean(key));
      setCachedModels(cached.models);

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
      const msg = error instanceof Error ? error.message : 'Could not load chats.';
      setErrorBanner(msg);
    } finally {
      setInitialized(true);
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
      setIsScreenFocused(true);
      void refreshConfigAndKey();
      return () => {
        setIsScreenFocused(false);
        setTabBarHidden(false);
      };
    }, [refreshConfigAndKey, setTabBarHidden]),
  );

  const visibleMessages = messages.filter(
    (m) =>
      m.role !== 'system' &&
      m.role !== 'tool' &&
      (m.role !== 'assistant' || m.content.trim().length > 0),
  );
  const showWelcome =
    initialized &&
    !hasActiveKey &&
    !hasGithubPat &&
    visibleMessages.length === 0 &&
    !streaming &&
    !welcomeDismissed;

  useEffect(() => {
    setTabBarHidden(showWelcome || keyboardVisible);
  }, [showWelcome, keyboardVisible, setTabBarHidden]);

  const scrollToEndIfSticky = useCallback((animated = true) => {
    if (!stickToBottomRef.current) return;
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
    } catch (error) {
      setErrorBanner(
        error instanceof Error ? error.message : 'Could not switch model.',
      );
    }
  };

  const handleSelectThread = async (thread: ThreadRecord) => {
    if (streaming) return;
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
    if (streaming) return;
    void haptics.light();
    setThreadSheetOpen(false);
    setErrorBanner(null);
    setProposedSpec(null);
    setPendingSpecPrompt(null);
    setApprovedSpec(null);
    setLiveRun(null);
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
  };

  const handleStop = () => {
    void haptics.medium();
    if (approvalResolverRef.current) {
      const resolve = approvalResolverRef.current;
      approvalResolverRef.current = null;
      setPendingApproval(null);
      resolve(null);
    }
    abortRef.current?.abort();
  };

  const connectRepoFromUrl = useCallback(
    async (owner: string, repo: string): Promise<ProjectRecord> => {
      const targetProject =
        project ?? (await projectsRepo.getOrCreateDefaultProject());
      const meta = await getRepoMetadata(owner, repo).catch(() => null);
      const fullName = meta?.fullName ?? `${owner}/${repo}`;
      const defaultBranch = meta?.defaultBranch ?? 'main';
      const repoIsPrivate = Boolean(meta?.isPrivate);

      const updated = await projectsRepo.updateProject(targetProject.id, {
        repoFullName: fullName,
        defaultBranch,
        repoIsPrivate,
      });
      const nextProject: ProjectRecord = updated ?? {
        ...targetProject,
        repoFullName: fullName,
        defaultBranch,
        repoIsPrivate,
      };
      setProject(nextProject);
      setProjectId(nextProject.id);
      setConnectedChip(
        repoIsPrivate
          ? `Connected: ${fullName} (private) · Prompts may be used for training on free OpenRouter models`
          : `Connected: ${fullName}`,
      );
      return nextProject;
    },
    [project],
  );

  const executeSend = async (
    trimmed: string,
    specForTurn: DesignSpec | null,
    projectOverride?: ProjectRecord | null,
  ) => {
    setErrorBanner(null);
    stickToBottomRef.current = true;
    lastPromptRef.current = trimmed;
    void haptics.light();

    let activeProject = projectOverride ?? project;
    const effectiveProjectId = activeProject?.id ?? projectId;

    // Block starting an agent turn on a model that explicitly does not support tool calling.
    const activeModelMeta =
      routing.activeModel && routing.activeModel !== AUTO_FREE_MODEL_ID
        ? cachedModels.find((m) => m.id === routing.activeModel)
        : undefined;
    if (activeModelMeta?.supportsTools === false) {
      setErrorBanner(
        `"${activeModelMeta.label}" does not support tool calling. Pick another model or switch to Auto (Best Free) to run an agent turn.`,
      );
      void haptics.warning();
      return;
    }

    let thread = activeThread;
    if (!thread) {
      const pid =
        effectiveProjectId ?? (await projectsRepo.getOrCreateDefaultProject()).id;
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

    const historySnapshot = [...messages];
    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    setStreamingText('');

    const targetLabel = activeProject?.repoFullName ?? 'Workspace';
    setLiveRun(createInitialRunSnapshot(trimmed, targetLabel));

    const appendLog = (entry: string, stage?: LiveRunStageId, progress?: number) => {
      setLiveRun((prev) => {
        if (!prev) return prev;
        const logs =
          prev.logs[prev.logs.length - 1] === entry
            ? prev.logs
            : [...prev.logs.slice(-15), entry];
        return {
          ...prev,
          activeStage: stage ?? prev.activeStage,
          progress: progress ?? prev.progress,
          logs,
        };
      });
    };

    const handleToolLifecycle = (event: AgentToolLifecycleEvent) => {
      if (event.type === 'tool_start') {
        if (event.toolName === 'list_repo_files' || event.toolName === 'read_repo_file') {
          appendLog(`Running ${event.toolName}`, 'reading', 0.45);
        } else if (
          event.toolName === 'propose_file_patch' ||
          event.toolName === 'commit_repo_changes'
        ) {
          appendLog(`Running ${event.toolName}`, 'patching', 0.68);
        } else if (
          event.toolName === 'check_ci_status' ||
          event.toolName === 'wait_for_ci'
        ) {
          appendLog('Checking CI status', 'checks', 0.85);
        } else {
          appendLog(`Running ${event.toolName}`, 'reading', 0.5);
        }
      } else if (event.type === 'tool_approval') {
        appendLog(`Approval required: ${event.toolName}`, 'patching', 0.75);
      } else if (event.type === 'tool_rejected') {
        appendLog(`Rejected ${event.toolName}`, 'patching', 0.6);
      } else if (event.type === 'tool_finish') {
        const prefix = event.ok ? 'Done' : 'Failed';
        const nextStage: LiveRunStageId | undefined =
          event.toolName === 'commit_repo_changes' && event.ok ? 'checks' : undefined;
        appendLog(
          `${prefix}: ${event.toolName}`,
          nextStage,
          nextStage === 'checks' ? 0.9 : undefined,
        );
      }
    };

    try {
      const registry = createToolRegistry();
      const parsedRepo = activeProject?.repoFullName
        ? parseRepoFullName(activeProject.repoFullName)
        : null;
      const repoContext: RepoContext | null = parsedRepo
        ? {
            owner: parsedRepo.owner,
            repo: parsedRepo.repo,
            branch: activeProject?.defaultBranch || 'main',
          }
        : null;

      // Verify any active PR is still open at the start of a new turn; reuse its branch if open, else clear.
      if (repoContext && activeProject?.activePrNumber && activeProject.activePrBranch) {
        try {
          const prState = await getPullRequestState(
            repoContext.owner,
            repoContext.repo,
            activeProject.activePrNumber,
          );
          if (prState.state === 'open') {
            setThreadActiveBranch(thread.id, {
              branch: prState.headRef || activeProject.activePrBranch,
              prNumber: activeProject.activePrNumber,
              prUrl: prState.htmlUrl || activeProject.activePrUrl || undefined,
              prTitle: prState.title || activeProject.activePrTitle || undefined,
            });
          } else {
            clearThreadActiveBranch(thread.id);
            if (effectiveProjectId) {
              const cleared = await projectsRepo.updateProject(effectiveProjectId, {
                activePrNumber: null,
                activePrUrl: null,
                activePrBranch: null,
                activePrTitle: null,
                activePrSha: null,
              });
              if (cleared) {
                activeProject = cleared;
                setProject(cleared);
              }
            }
          }
        } catch {
          // If verification fails (e.g. offline), keep current thread state intact.
        }
      } else {
        clearThreadActiveBranch(thread.id);
      }

      let noCiMap: Record<string, boolean> = {};
      try {
        const rawNoCi = await settingsRepo.getSetting('noCiProjects');
        if (rawNoCi) {
          const parsed = JSON.parse(rawNoCi) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            noCiMap = parsed as Record<string, boolean>;
          }
        }
      } catch {
        noCiMap = {};
      }

      registerCloudTools(registry, () => repoContext, {
        commitStraightToMain: () => Boolean(activeProject?.commitStraightToMain),
        getPlanSummary: () => trimmed,
        onPatchProposed(patch) {
          setStagedPatches(getStagedPatchesForThread(thread.id));
          appendLog(
            `Diff ready: ${patch.path} (+${patch.diff.additions}/-${patch.diff.deletions})`,
            'patching',
            0.72,
          );
        },
        onCommitCompleted(commitSha, _commitUrl, filesChanged, meta) {
          setStagedPatches(getStagedPatchesForThread(thread.id));
          if (meta?.prNumber && meta.prUrl && effectiveProjectId) {
            void projectsRepo
              .updateProject(effectiveProjectId, {
                activePrNumber: meta.prNumber,
                activePrUrl: meta.prUrl,
                activePrBranch: meta.branch,
                activePrTitle: meta.title ?? null,
                activePrSha: commitSha,
              })
              .then((updated) => {
                if (updated) {
                  setProject(updated);
                }
              })
              .catch(() => {
                // Best-effort persistence of active PR metadata.
              });
            appendLog(
              `Opened PR #${meta.prNumber} (${commitSha.slice(0, 7)}) on ${meta.branch}`,
              'checks',
              0.85,
            );
          } else {
            appendLog(
              `Committed ${filesChanged} file(s) (${commitSha.slice(0, 7)}) to ${meta?.branch ?? repoContext?.branch ?? 'branch'}`,
              'checks',
              0.85,
            );
          }
        },
        noCiDetected() {
          return projectId ? Boolean(noCiMap[projectId]) : false;
        },
        onNoCiChange(noCi) {
          if (!projectId) return;
          noCiMap[projectId] = noCi;
          if (!noCi) {
            delete noCiMap[projectId];
          }
          void settingsRepo
            .setSetting('noCiProjects', JSON.stringify(noCiMap))
            .catch(() => {
              // Best-effort persistence of CI detection hint.
            });
        },
        onCiStatus(status) {
          const secs = Math.max(0, Math.round(status.elapsedMs / 1000));
          const progress = status.state === 'success' || status.state === 'none' ? 1 : 0.9;
          setLiveRun((prev) =>
            prev
              ? {
                  ...prev,
                  activeStage: 'checks',
                  progress,
                  stageNotes: {
                    ...prev.stageNotes,
                    checks: `${status.summary} (${secs}s)`,
                  },
                }
              : prev,
          );
        },
        onPreviewUrl(url) {
          appendLog(`Preview URL: ${url}`, 'checks', 0.95);
          if (projectId) {
            void projectsRepo
              .updateProject(projectId, { previewUrl: url })
              .then((updated) => {
                if (updated) {
                  setProject(updated);
                }
              })
              .catch(() => {
                // Best-effort persistence of discovered preview URL.
              });
          }
        },
      });

      const mcpServers = await listMcpServers();
      const enabledMcp = mcpServers.filter((srv) => srv.enabled);
      if (enabledMcp.length > 0) {
        const mcpResults = await registerMcpTools(registry, enabledMcp, {
          signal: controller.signal,
        });
        const discoveredCount = mcpResults.reduce(
          (sum, r) => sum + (r.ok ? r.tools.length : 0),
          0,
        );
        if (discoveredCount > 0) {
          appendLog(`MCP ready (${discoveredCount} tools)`, 'thinking', 0.25);
        }
      }

      appendLog(
        `Routing via ${getModelShortLabel(routing.activeProvider, routing.activeModel || AUTO_FREE_MODEL_ID, cachedModels)}`,
        'thinking',
        0.2,
      );

      const turnResult = await runAgentTurn({
        threadId: thread.id,
        projectId: effectiveProjectId,
        userPrompt: trimmed,
        history: historySnapshot,
        activeDesignSpec: specForTurn,
        maxSteps: repoContext ? 20 : undefined,
        toolRegistry: registry,
        signal: controller.signal,
        onStreamEvent(event) {
          if (event.type === 'token') {
            setStreamingText((prev) => prev + event.delta);
            scrollToEndIfSticky(false);
          } else if (event.type === 'tool_call') {
            setStreamingText('');
          } else if (event.type === 'status') {
            appendLog(
              event.status === 'fallback'
                ? 'Switching to fallback free model'
                : 'Retrying request',
            );
          }
        },
        onToolEvent: handleToolLifecycle,
        onMessagePersisted(persisted) {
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
          scrollToEndIfSticky(true);
        },
        onApprovalRequired(approval) {
          setPendingApproval(approval);
          return new Promise<ApprovalDecision | null>((resolve) => {
            approvalResolverRef.current = resolve;
          });
        },
      });

      if (
        turnResult.status === 'aborted' ||
        turnResult.status === 'waiting_approval'
      ) {
        setLiveRun((prev) =>
          prev
            ? {
                ...prev,
                status: 'cancelled',
                progress: 0,
                subtitle: 'Stopped by user',
                logs: [...prev.logs.slice(-15), 'Run cancelled'],
              }
            : prev,
        );
      } else if (turnResult.status === 'failed') {
        const errMsg =
          turnResult.lastError ?? 'Request failed. Please try again.';
        setErrorBanner(errMsg);
        setLiveRun((prev) =>
          prev
            ? {
                ...prev,
                status: 'failed',
                progress: 0,
                subtitle: 'Run failed',
                logs: [...prev.logs.slice(-15), errMsg],
              }
            : prev,
        );
        void haptics.warning();
      } else if (turnResult.status === 'completed') {
        void haptics.success();
        setLiveRun((prev) =>
          prev
            ? {
                ...prev,
                status: 'review_ready',
                activeStage: 'checks',
                progress: 1,
                subtitle: 'Completed',
                stageNotes: {
                  ...prev.stageNotes,
                  checks: `Finished in ${turnResult.stepsUsed} step(s)`,
                },
                logs: [
                  ...prev.logs.slice(-15),
                  `Turn complete (${turnResult.stepsUsed} step${turnResult.stepsUsed === 1 ? '' : 's'})`,
                ],
              }
            : prev,
        );
      }
      scrollToEndIfSticky(true);
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Request failed. Please try again.';
      setErrorBanner(msg);
      setLiveRun((prev) =>
        prev
          ? {
              ...prev,
              status: 'failed',
              progress: 0,
              subtitle: 'Run failed',
              logs: [...prev.logs.slice(-15), msg],
            }
          : prev,
      );
      void haptics.warning();
    } finally {
      if (approvalResolverRef.current) {
        const resolve = approvalResolverRef.current;
        approvalResolverRef.current = null;
        setPendingApproval(null);
        resolve(null);
      }
      abortRef.current = null;
      setStreaming(false);
      setStreamingText('');
    }
  };

  const handleSend = async (overridePrompt?: string) => {
    const rawTrimmed = (overridePrompt ?? promptText).trim();
    if ((!rawTrimmed && !attachedSnippet) || streaming) return;

    const finalPrompt = attachedSnippet
      ? `Attached context (${attachedSnippet.label}):\n\`\`\`\n${attachedSnippet.content}\n\`\`\`\n\n${rawTrimmed || 'Analyze the attached context.'}`
      : rawTrimmed;

    // Detect GitHub repo URL in chat text and offer a one-tap connect chip instead of auto-connecting.
    const detectedRepo = extractGitHubRepoUrlFromText(rawTrimmed);
    if (detectedRepo && project?.repoFullName !== detectedRepo.fullName) {
      setSuggestedRepo(detectedRepo);
    }

    if (!approvedSpec && detectUiBuildPrompt(finalPrompt)) {
      const draftSpec = createDefaultDesignSpec(finalPrompt);
      setProposedSpec(draftSpec);
      setPendingSpecPrompt(finalPrompt);
      setPromptText('');
      setAttachedSnippet(null);
      void haptics.selection();
      return;
    }

    setPromptText('');
    setAttachedSnippet(null);
    await executeSend(finalPrompt, approvedSpec, null);
  };

  const handleOpenAttachSheet = () => {
    void haptics.selection();
    setAttachMode('menu');
    setAttachRepoError(null);
    setAttachSheetOpen(true);
  };

  const handleAttachRepoSubmit = async () => {
    const parsed = parseGitHubRepoUrl(attachRepoDraft);
    if (!parsed) {
      setAttachRepoError('Enter a valid GitHub URL (https://github.com/owner/repo) or owner/repo.');
      void haptics.warning();
      return;
    }
    setAttachRepoBusy(true);
    setAttachRepoError(null);
    try {
      await connectRepoFromUrl(parsed.owner, parsed.repo);
      setAttachRepoDraft('');
      setAttachSheetOpen(false);
      setAttachMode('menu');
      void haptics.success();
    } catch (error) {
      setAttachRepoError(
        error instanceof Error ? error.message : 'Failed to connect repository.',
      );
      void haptics.warning();
    } finally {
      setAttachRepoBusy(false);
    }
  };

  const handleAttachSnippetSubmit = () => {
    const content = snippetBody.trim();
    if (!content) return;
    setAttachedSnippet({
      label: snippetLabel.trim() || 'snippet',
      content,
    });
    setSnippetLabel('');
    setSnippetBody('');
    setAttachSheetOpen(false);
    setAttachMode('menu');
    void haptics.success();
  };

  const handleApproveSpec = async () => {
    if (!proposedSpec || !pendingSpecPrompt) return;
    const nextSpec = approveDesignSpec(proposedSpec);
    const prompt = pendingSpecPrompt;
    setApprovedSpec(nextSpec);
    setProposedSpec(null);
    setPendingSpecPrompt(null);
    await executeSend(prompt, nextSpec);
  };

  const handleSkipSpec = async () => {
    if (!proposedSpec || !pendingSpecPrompt) return;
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
    void haptics.selection();
  };

  const handleApproveToolCall = async (approval: PendingToolApproval) => {
    if (approvalResolverRef.current) {
      const resolve = approvalResolverRef.current;
      approvalResolverRef.current = null;
      setPendingApproval(null);
      resolve('approve');
      return;
    }
    setApprovalBusy(true);
    try {
      await messagesRepo.updateToolCallStatus(approval.toolCallId, 'approved');
      const ckpt = await checkpointsRepo.getLatestCheckpoint(approval.threadId);
      if (ckpt && ckpt.status === 'waiting_approval') {
        await checkpointsRepo.updateCheckpointStatus(ckpt.id, 'running');
      }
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
    if (approvalResolverRef.current) {
      const resolve = approvalResolverRef.current;
      approvalResolverRef.current = null;
      setPendingApproval(null);
      resolve('reject');
      return;
    }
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
      await loadPendingApprovalForThread(approval.threadId);
    } catch (error) {
      setErrorBanner(
        error instanceof Error ? error.message : 'Failed to reject action.',
      );
    } finally {
      setApprovalBusy(false);
    }
  };

  const handleQuickPill = (prompt: string) => {
    void haptics.selection();
    setPromptText(prompt);
    requestAnimationFrame(() => {
      composerInputRef.current?.focus();
    });
  };

  if (showWelcome) {
    return (
      <WelcomeConnectView
        paused={!isScreenFocused}
        onComplete={() => {
          setWelcomeDismissed(true);
          setTabBarHidden(false);
          void refreshConfigAndKey();
        }}
      />
    );
  }

  const modelPillLabel = getModelShortLabel(
    routing.activeProvider,
    routing.activeModel || AUTO_FREE_MODEL_ID,
    cachedModels,
  );
  const repoPillLabel = deriveRepoShortLabel(project);
  const repoDotColor = streaming
    ? colors.accent
    : hasActiveKey
      ? colors.statusSuccess
      : colors.statusWarning;

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { paddingTop: Math.max(insets.top, spacing.sm) }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <View style={styles.container}>
        {/* Top Bar: Repo/Branch Pill + Auto Free Model Pill */}
        <View style={styles.header}>
          <Pressable
            onPress={() => {
              void haptics.selection();
              setThreadSheetOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Workspace ${repoPillLabel}`}
            style={({ pressed }) => [
              styles.headerPill,
              styles.repoPill,
              innerEdgeHighlight,
              pressed && styles.pressed,
            ]}
          >
            <BreathingStatusDot color={repoDotColor} />
            <Text style={styles.headerPillText} numberOfLines={1}>
              {repoPillLabel}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              void haptics.selection();
              setModelPickerOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Model: ${modelPillLabel}`}
            style={({ pressed }) => [
              styles.headerPill,
              innerEdgeHighlight,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.headerPillText} numberOfLines={1}>
              {modelPillLabel}
            </Text>
            <ChevronDown size={13} strokeWidth={1.7} color={colors.textSecondary} />
          </Pressable>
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

        {/* One-tap prompt chip when a GitHub repo URL appears in chat */}
        {suggestedRepo ? (
          <View style={styles.connectedChipWrap}>
            <View style={[styles.connectedChip, innerEdgeHighlight]}>
              <Link2 size={12} strokeWidth={2} color={colors.textPrimary} />
              <Pressable
                onPress={() => {
                  const target = suggestedRepo;
                  setSuggestedRepo(null);
                  void connectRepoFromUrl(target.owner, target.repo);
                }}
                accessibilityRole="button"
                accessibilityLabel={`Connect ${suggestedRepo.fullName}`}
              >
                <Text style={styles.connectedChipText} numberOfLines={1}>
                  {`Connect ${suggestedRepo.fullName}?`}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setSuggestedRepo(null)}
                hitSlop={8}
                accessibilityLabel="Dismiss connect repo suggestion"
              >
                <X size={12} strokeWidth={2} color={colors.textMuted} />
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Subtle inline confirmation chip when a GitHub repo is connected */}
        {connectedChip ? (
          <View style={styles.connectedChipWrap}>
            <View style={[styles.connectedChip, innerEdgeHighlight]}>
              <Check size={12} strokeWidth={2.2} color={colors.statusSuccess} />
              <Text style={styles.connectedChipText} numberOfLines={1}>
                {connectedChip}
              </Text>
              <Pressable
                onPress={() => setConnectedChip(null)}
                hitSlop={8}
                accessibilityLabel="Dismiss connected chip"
              >
                <X size={12} strokeWidth={2} color={colors.textMuted} />
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Active / Latest Run pill when a run exists */}
        {liveRun && (visibleMessages.length > 0 || streaming) ? (
          <View style={styles.runChipWrap}>
            <Pressable
              onPress={() => {
                void haptics.selection();
                setLiveRunOpen(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Open Live Run status"
              style={({ pressed }) => [
                styles.runChip,
                innerEdgeHighlight,
                pressed && styles.pressed,
              ]}
            >
              <Activity size={13} strokeWidth={1.8} color={colors.textPrimary} />
              <Text style={styles.runChipLabel}>
                {liveRun.status === 'running'
                  ? 'Live Run · Running'
                  : liveRun.status === 'review_ready'
                    ? 'Live Run · Review ready'
                    : liveRun.status === 'failed'
                      ? 'Live Run · Failed'
                      : 'Live Run · Stopped'}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* Living Command Canvas OR Message Feed */}
        {visibleMessages.length === 0 && !streaming ? (
          <View style={styles.emptyMain}>
            <WaveMeshCanvas height={144} paused={!isScreenFocused} />

            <Text style={styles.emptyHeadline}>What are we building?</Text>

            <View style={styles.quickPillRow}>
              {QUICK_PILLS.map((pill) => (
                <Pressable
                  key={pill.label}
                  onPress={() => handleQuickPill(pill.prompt)}
                  accessibilityRole="button"
                  accessibilityLabel={pill.label}
                  style={({ pressed }) => [
                    styles.quickPill,
                    innerEdgeHighlight,
                    pressed && styles.quickPillPressed,
                  ]}
                >
                  <Text style={styles.quickPillText}>{pill.label}</Text>
                </Pressable>
              ))}
            </View>

            {!hasActiveKey ? (
              <Pressable
                onPress={() => {
                  void haptics.selection();
                  router.navigate('/control');
                }}
                accessibilityRole="button"
                accessibilityLabel="Connect OpenRouter key"
                style={({ pressed }) => [styles.connectHintBtn, pressed && styles.pressed]}
              >
                <Text style={styles.connectHintText}>Add key in Control →</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <ScrollView
            ref={scrollRef}
            style={styles.feed}
            contentContainerStyle={styles.feedContent}
            keyboardShouldPersistTaps="handled"
            onScroll={handleScroll}
            scrollEventThrottle={32}
            showsVerticalScrollIndicator={false}
          >
            {visibleMessages.map((msg) => {
              const isUser = msg.role === 'user';
              const telemetryParts = [
                msg.model
                  ? getModelShortLabel(routing.activeProvider, msg.model, cachedModels)
                  : null,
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
                      isUser ? [styles.userBubble, innerEdgeHighlight] : styles.assistantBubble,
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
                    <View style={styles.thinkingRow}>
                      <BreathingStatusDot color={colors.accent} />
                      <Text style={typography.bodySecondary}>Thinking...</Text>
                    </View>
                  )}
                </View>
              </View>
            ) : null}
          </ScrollView>
        )}

        {/* Design Spec Gate */}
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
                    pill
                    onPress={() => {
                      void handleApproveSpec();
                    }}
                  />
                  <SpringButton
                    label="Skip"
                    variant="secondary"
                    size="sm"
                    pill
                    onPress={() => {
                      void handleSkipSpec();
                    }}
                  />
                  <SpringButton
                    label="Cancel"
                    variant="ghost"
                    size="sm"
                    pill
                    onPress={handleCancelSpec}
                  />
                </View>
              </View>
            </SurfaceCard>
          </View>
        ) : null}

        {/* Thumb-Friendly Docked Pill Composer */}
        <View
          style={[
            styles.composerDock,
            { paddingBottom: keyboardVisible ? spacing.sm : spacing.md },
          ]}
        >
          {attachedSnippet ? (
            <View style={styles.snippetChipRow}>
              <View style={[styles.snippetChip, innerEdgeHighlight]}>
                <FileCode2 size={12} strokeWidth={1.8} color={colors.textSecondary} />
                <Text style={styles.snippetChipText} numberOfLines={1}>
                  {`${attachedSnippet.label} · ${attachedSnippet.content.split('\n').length} lines`}
                </Text>
                <Pressable
                  onPress={() => setAttachedSnippet(null)}
                  hitSlop={8}
                  accessibilityLabel="Remove attached snippet"
                >
                  <X size={12} strokeWidth={2} color={colors.textMuted} />
                </Pressable>
              </View>
            </View>
          ) : null}

          <View
            style={[
              styles.composerPill,
              innerEdgeHighlight,
              composerFocused && styles.composerFocused,
            ]}
          >
            <TextInput
              ref={composerInputRef}
              value={promptText}
              onChangeText={setPromptText}
              onFocus={() => setComposerFocused(true)}
              onBlur={() => setComposerFocused(false)}
              onSubmitEditing={() => {
                if (canSend || attachedSnippet) void handleSend();
              }}
              placeholder="Ask Callisto to code or patch..."
              placeholderTextColor={colors.textSecondary}
              returnKeyType="send"
              maxLength={16000}
              editable={!streaming}
              style={styles.composerInput}
            />

            <Pressable
              onPress={handleOpenAttachSheet}
              accessibilityRole="button"
              accessibilityLabel="Attach repo or snippet"
              style={({ pressed }) => [styles.attachBtn, pressed && styles.pressed]}
            >
              <PaperclipIcon color={colors.textSecondary} />
            </Pressable>

            {streaming ? (
              <Pressable
                onPress={handleStop}
                accessibilityRole="button"
                accessibilityLabel="Stop response"
                style={({ pressed }) => [styles.stopButton, pressed && styles.pressed]}
              >
                <Square size={12} strokeWidth={2.2} color={colors.statusError} />
              </Pressable>
            ) : (
              <Animated.View style={sendPulseStyle}>
                <Pressable
                  onPress={() => {
                    void handleSend();
                  }}
                  disabled={!canSend && !attachedSnippet}
                  accessibilityRole="button"
                  accessibilityLabel="Dispatch prompt"
                  style={({ pressed }) => [
                    styles.sendButton,
                    !canSend && !attachedSnippet && styles.sendButtonMuted,
                    pressed && (canSend || attachedSnippet) && styles.pressed,
                  ]}
                >
                  <DispatchArrowIcon color={colors.accentInk} />
                </Pressable>
              </Animated.View>
            )}
          </View>
        </View>
      </View>

      {/* Model Picker Sheet (Live OpenRouter free discovery preserved) */}
      <ModelPickerSheet
        visible={modelPickerOpen}
        activeProvider={routing.activeProvider}
        activeModel={routing.activeModel}
        isPrivateRepo={Boolean(project?.repoIsPrivate)}
        onClose={() => setModelPickerOpen(false)}
        onSelect={(provider, modelId) => {
          void handleSelectModel(provider, modelId);
        }}
      />

      {/* Live Run Stage & Log Modal */}
      <LiveRunModal
        visible={liveRunOpen}
        run={liveRun}
        onClose={() => setLiveRunOpen(false)}
        onCancelRun={handleStop}
        onRetry={() => {
          setLiveRunOpen(false);
          if (lastPromptRef.current) {
            void executeSend(lastPromptRef.current, approvedSpec);
          }
        }}
        onApprovePatch={() => {
          setLiveRunOpen(false);
          if (liveRun?.status === 'review_ready') {
            router.navigate('/workspace');
          }
        }}
      />

      {/* Threads / Chats Sheet */}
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
              innerEdgeHighlight,
              { paddingBottom: Math.max(insets.bottom, spacing.lg) },
            ]}
          >
            <View style={styles.grabber} />
            <View style={styles.threadSheetHeader}>
              <Text style={typography.titleMd}>Chats</Text>
              <SpringButton
                label="New"
                size="sm"
                variant="primary"
                pill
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

      {/* Attach Action Sheet (Link Repo URL / Paste Code Snippet) */}
      <Modal
        visible={attachSheetOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setAttachSheetOpen(false)}
        statusBarTranslucent
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <Pressable
            style={styles.modalDismiss}
            onPress={() => setAttachSheetOpen(false)}
          />
          <View
            style={[
              styles.threadSheet,
              innerEdgeHighlight,
              { paddingBottom: Math.max(insets.bottom, spacing.lg) },
            ]}
          >
            <View style={styles.grabber} />
            <View style={styles.threadSheetHeader}>
              <Text style={typography.titleMd}>
                {attachMode === 'repo'
                  ? 'Link GitHub Repo'
                  : attachMode === 'snippet'
                    ? 'Paste Code Snippet'
                    : 'Attach Context'}
              </Text>
              {attachMode !== 'menu' ? (
                <Pressable
                  onPress={() => {
                    setAttachMode('menu');
                    setAttachRepoError(null);
                  }}
                  hitSlop={8}
                >
                  <Text style={styles.attachBackText}>Back</Text>
                </Pressable>
              ) : (
                <Pressable
                  onPress={() => setAttachSheetOpen(false)}
                  hitSlop={8}
                  accessibilityLabel="Close attach sheet"
                >
                  <X size={18} strokeWidth={1.75} color={colors.textSecondary} />
                </Pressable>
              )}
            </View>

            {attachMode === 'menu' ? (
              <View style={styles.attachOptionList}>
                <Pressable
                  onPress={() => {
                    void haptics.selection();
                    setAttachMode('repo');
                  }}
                  style={({ pressed }) => [
                    styles.attachOptionRow,
                    innerEdgeHighlight,
                    pressed && styles.pressed,
                  ]}
                >
                  <Link2 size={18} strokeWidth={1.75} color={colors.textPrimary} />
                  <View style={styles.attachOptionCopy}>
                    <Text style={typography.label}>Link GitHub Repo URL</Text>
                    <Text style={typography.meta}>
                      Paste a public or private repo URL to connect immediately
                    </Text>
                  </View>
                </Pressable>

                <Pressable
                  onPress={() => {
                    void haptics.selection();
                    setAttachMode('snippet');
                  }}
                  style={({ pressed }) => [
                    styles.attachOptionRow,
                    innerEdgeHighlight,
                    pressed && styles.pressed,
                  ]}
                >
                  <FileCode2 size={18} strokeWidth={1.75} color={colors.textPrimary} />
                  <View style={styles.attachOptionCopy}>
                    <Text style={typography.label}>Paste Code Snippet</Text>
                    <Text style={typography.meta}>
                      Add code, logs, or file contents directly into your prompt
                    </Text>
                  </View>
                </Pressable>
              </View>
            ) : attachMode === 'repo' ? (
              <View style={styles.attachForm}>
                <TextInput
                  value={attachRepoDraft}
                  onChangeText={setAttachRepoDraft}
                  onSubmitEditing={() => {
                    if (attachRepoDraft.trim() && !attachRepoBusy) {
                      void handleAttachRepoSubmit();
                    }
                  }}
                  placeholder="https://github.com/owner/repo"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoFocus
                  keyboardType="url"
                  returnKeyType="go"
                  style={styles.attachInput}
                />
                {attachRepoError ? (
                  <Text style={styles.errorBannerText}>{attachRepoError}</Text>
                ) : null}
                <SpringButton
                  label="Connect Repo"
                  variant="primary"
                  size="md"
                  pill
                  fullWidth
                  loading={attachRepoBusy}
                  disabled={!attachRepoDraft.trim() || attachRepoBusy}
                  onPress={() => {
                    void handleAttachRepoSubmit();
                  }}
                />
              </View>
            ) : (
              <View style={styles.attachForm}>
                <TextInput
                  value={snippetLabel}
                  onChangeText={setSnippetLabel}
                  placeholder="Filename or label (optional)"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={styles.attachInput}
                />
                <TextInput
                  value={snippetBody}
                  onChangeText={setSnippetBody}
                  placeholder="Paste code, stack trace, or text..."
                  placeholderTextColor={colors.textMuted}
                  multiline
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoFocus
                  textAlignVertical="top"
                  style={[styles.attachInput, styles.attachSnippetArea]}
                />
                <SpringButton
                  label="Attach to Prompt"
                  variant="primary"
                  size="md"
                  pill
                  fullWidth
                  disabled={!snippetBody.trim()}
                  onPress={handleAttachSnippetSubmit}
                />
              </View>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <ApprovalSheet
        approval={pendingApproval}
        busy={approvalBusy}
        stagedPatches={stagedPatches}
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
  container: {
    flex: 1,
    width: '100%',
    maxWidth: 448,
    alignSelf: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.page,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
  },
  headerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radii.full,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    flexShrink: 0,
  },
  repoPill: {
    flexShrink: 1,
    minWidth: 0,
  },
  headerPillText: {
    ...typography.labelSm,
    color: colors.textPrimary,
    flexShrink: 1,
    includeFontPadding: false,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: radii.full,
    flexShrink: 0,
  },
  pressed: {
    opacity: 0.72,
  },
  errorWrap: {
    paddingHorizontal: spacing.page,
    paddingBottom: spacing.xs,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: 'rgba(255, 84, 73, 0.30)',
    backgroundColor: colors.statusErrorSubtle,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  errorBannerText: {
    ...typography.caption,
    color: colors.statusError,
    flex: 1,
  },
  runChipWrap: {
    paddingHorizontal: spacing.page,
    paddingBottom: spacing.xs,
  },
  runChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: colors.surfaceElevated,
    borderWidth: layout.borderWidth,
    borderColor: colors.innerHighlight,
  },
  runChipLabel: {
    ...typography.labelSm,
    color: colors.textPrimary,
  },
  emptyMain: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: spacing.xl,
    paddingHorizontal: spacing.page,
    paddingBottom: spacing.lg,
    gap: spacing.lg,
  },
  emptyHeadline: {
    ...typography.headline,
    textAlign: 'center',
  },
  quickPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  quickPill: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radii.full,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.innerHighlight,
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickPillPressed: {
    backgroundColor: colors.surfaceElevated,
    transform: [{ scale: 0.97 }],
  },
  quickPillText: {
    ...typography.label,
    color: colors.textPrimary,
    includeFontPadding: false,
  },
  connectHintBtn: {
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  connectHintText: {
    ...typography.labelSm,
    color: colors.textSecondary,
  },
  feed: {
    flex: 1,
  },
  feedContent: {
    paddingHorizontal: spacing.page,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
    gap: spacing.md,
    flexGrow: 1,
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
    borderColor: colors.innerHighlight,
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
  thinkingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  telemetry: {
    ...typography.meta,
    color: colors.textMuted,
    paddingHorizontal: spacing.xs,
  },
  composerDock: {
    paddingHorizontal: spacing.page,
    paddingTop: spacing.xs,
    backgroundColor: colors.bg,
  },
  composerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 8,
    paddingRight: 8,
    paddingLeft: spacing.lg,
    borderRadius: radii.full,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.innerHighlight,
  },
  composerFocused: {
    borderColor: 'rgba(255, 255, 255, 0.28)',
  },
  composerInput: {
    ...typography.bodySecondary,
    color: colors.textPrimary,
    flex: 1,
    minWidth: 0,
    minHeight: 36,
    paddingVertical: 0,
    ...noFocusOutline,
  },
  attachBtn: {
    width: 36,
    height: 36,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: radii.full,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sendButtonMuted: {
    opacity: 0.9,
  },
  stopButton: {
    width: 40,
    height: 40,
    borderRadius: radii.full,
    backgroundColor: colors.statusErrorSubtle,
    borderWidth: layout.borderWidth,
    borderColor: 'rgba(255, 84, 73, 0.40)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  specGateWrap: {
    paddingHorizontal: spacing.page,
    paddingBottom: spacing.xs,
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
    ...noFocusOutline,
  },
  specActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
  },
  modalDismiss: {
    flex: 1,
  },
  threadSheet: {
    width: '100%',
    maxWidth: 448,
    alignSelf: 'center',
    maxHeight: '60%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderTopWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    paddingHorizontal: spacing.page,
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
    backgroundColor: colors.bg,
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
  connectedChipWrap: {
    paddingHorizontal: spacing.page,
    paddingBottom: spacing.xs,
  },
  connectedChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: colors.statusSuccessSubtle,
    borderWidth: layout.borderWidth,
    borderColor: 'rgba(16, 185, 129, 0.30)',
  },
  connectedChipText: {
    ...typography.labelSm,
    color: colors.statusSuccess,
    includeFontPadding: false,
  },
  snippetChipRow: {
    paddingBottom: spacing.xs,
  },
  snippetChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: colors.surfaceElevated,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
  },
  snippetChipText: {
    ...typography.labelSm,
    color: colors.textPrimary,
    includeFontPadding: false,
  },
  attachBackText: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  attachOptionList: {
    gap: spacing.sm,
    paddingBottom: spacing.xs,
  },
  attachOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: colors.bg,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
  },
  attachOptionCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  attachForm: {
    gap: spacing.sm,
    paddingBottom: spacing.xs,
  },
  attachInput: {
    ...typography.codeSmall,
    color: colors.textPrimary,
    minHeight: layout.minTouchTarget,
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    ...noFocusOutline,
  },
  attachSnippetArea: {
    minHeight: 120,
  },
});
