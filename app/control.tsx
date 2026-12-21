import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  useReducedMotion,
} from 'react-native-reanimated';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowUpRight,
  ChevronDown,
  FolderGit2,
  KeyRound,
  Plus,
  Plug,
  RefreshCw,
  SlidersHorizontal,
  Stethoscope,
  Trash2,
} from 'lucide-react-native';

import {
  ModelPickerSheet,
  PROVIDER_SHORT_LABELS,
  SpringButton,
  SurfaceCard,
  TraceInspector,
  useChrome,
} from '@/components';
import { getRepoMetadata, parseGitHubRepoUrl, verifyGitHubToken } from '@/cloud';
import {
  addMcpServer,
  deleteMcpServer,
  discoverMcpServer,
  listMcpServers,
  toggleMcpServer,
  type McpServerConfig,
  type McpTransport,
} from '@/mcp';
import {
  LivingIndicator,
  haptics,
  motionTiming,
  type LivingIndicatorState,
} from '@/motion';
import {
  AUTO_FREE_MODEL_ID,
  getCachedModels,
  getModelShortLabel,
  refreshProviderModels,
  testProviderConnection,
  type ModelOption,
} from '@/providers';
import {
  DEFAULT_MODEL_ROUTING,
  PROVIDER_IDS,
  deleteSecret,
  listVaultStatus,
  messagesRepo,
  projectsRepo,
  saveSecret,
  settingsRepo,
  threadsRepo,
  type MessageRecord,
  type ModelRoutingConfig,
  type ProjectRecord,
  type ProviderId,
  type SecretSlot,
  type ToolCallRecord,
  type VaultSlotStatus,
} from '@/storage';
import { colors, layout, noFocusOutline, radii, spacing, typography } from '@/theme';

const PROVIDER_PLACEHOLDERS: Record<ProviderId, string> = {
  openrouter: 'sk-or-v1-...',
  gemini: 'AIza...',
  groq: 'gsk_...',
  openai: 'sk-...',
  anthropic: 'sk-ant-...',
  custom: 'Optional bearer token',
};

const GITHUB_TOKEN_CREATE_URL =
  'https://github.com/settings/tokens/new?scopes=repo&description=Callisto';

type FeedbackTone = 'neutral' | 'success' | 'error';

interface FeedbackBanner {
  text: string;
  tone: FeedbackTone;
}

export default function ControlHubScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const reducedMotion = useReducedMotion();
  const { setTabBarHidden } = useChrome();

  const [loading, setLoading] = useState(true);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [vaultStatus, setVaultStatus] = useState<Partial<Record<SecretSlot, VaultSlotStatus>>>({});
  const [keyDrafts, setKeyDrafts] = useState<Partial<Record<SecretSlot, string>>>({});
  const [busySlot, setBusySlot] = useState<SecretSlot | null>(null);

  const [routing, setRouting] = useState<ModelRoutingConfig>(DEFAULT_MODEL_ROUTING);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [customModelOpen, setCustomModelOpen] = useState(false);
  const [customModelDraft, setCustomModelDraft] = useState('');

  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [repoUrlDraft, setRepoUrlDraft] = useState('');
  const [connectingRepo, setConnectingRepo] = useState(false);
  const [editingRepoUrl, setEditingRepoUrl] = useState(false);
  const [agentRules, setAgentRules] = useState('');
  const [savingRules, setSavingRules] = useState(false);

  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);
  const [mcpFormOpen, setMcpFormOpen] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpTransport, setMcpTransport] = useState<McpTransport>('http');
  const [mcpAuthHeader, setMcpAuthHeader] = useState('');
  const [mcpAuthToken, setMcpAuthToken] = useState('');
  const [addingMcp, setAddingMcp] = useState(false);
  const [discoveringServerId, setDiscoveringServerId] = useState<string | null>(null);

  const [testingProvider, setTestingProvider] = useState(false);
  const [providerDiag, setProviderDiag] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [testingGitHub, setTestingGitHub] = useState(false);
  const [githubDiag, setGithubDiag] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [traceMessages, setTraceMessages] = useState<MessageRecord[]>([]);
  const [traceTools, setTraceTools] = useState<ToolCallRecord[]>([]);
  const [refreshingTraces, setRefreshingTraces] = useState(false);

  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  const showFeedback = (text: string, tone: FeedbackTone = 'neutral') => {
    setFeedback({ text, tone });
  };

  const loadModels = useCallback(
    async (provider: ProviderId, forceRefresh = false, apiKeyOverride?: string) => {
      const cached = await getCachedModels(provider);
      setModels(cached.models);

      if (provider !== 'openrouter') {
        return;
      }
      const needsFetch =
        forceRefresh ||
        cached.updatedAt === null ||
        Date.now() - cached.updatedAt > 6 * 60 * 60 * 1000;
      if (!needsFetch) {
        return;
      }

      setLoadingModels(true);
      try {
        const result = await refreshProviderModels('openrouter', apiKeyOverride);
        setModels(result.models);
        if (forceRefresh) {
          if (result.fromCache && result.error) {
            showFeedback('Offline — using saved model list.', 'neutral');
          } else {
            const freeCount = result.models.filter(
              (m) => m.id !== AUTO_FREE_MODEL_ID && m.isFree,
            ).length;
            showFeedback(`Loaded ${freeCount} free models.`, 'success');
          }
        }
      } finally {
        setLoadingModels(false);
      }
    },
    [],
  );

  const loadTraces = useCallback(async (projectIdHint?: string | null) => {
    setRefreshingTraces(true);
    try {
      const pid =
        projectIdHint ?? (await projectsRepo.getOrCreateDefaultProject()).id;
      const threads = await threadsRepo.listThreads({ projectId: pid, limit: 10 });
      const msgArrays = await Promise.all(
        threads.map((t) => messagesRepo.listMessages(t.id, 100)),
      );
      const toolArrays = await Promise.all(
        threads.map((t) => messagesRepo.listToolCallsForThread(t.id, 100)),
      );
      setTraceMessages(msgArrays.flat());
      setTraceTools(toolArrays.flat());
    } catch {
      // Keep prior snapshot on failure.
    } finally {
      setRefreshingTraces(false);
    }
  }, []);

  const refreshVault = useCallback(async () => {
    const statuses = await listVaultStatus();
    const nextMap: Partial<Record<SecretSlot, VaultSlotStatus>> = {};
    for (const entry of statuses) {
      nextMap[entry.slot] = entry;
    }
    setVaultStatus(nextMap);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [statuses, savedRouting, proj, fallbackRules, servers] = await Promise.all([
        listVaultStatus(),
        settingsRepo.getModelRoutingConfig(),
        projectsRepo.getOrCreateDefaultProject(),
        settingsRepo.getDefaultAgentRules(),
        listMcpServers(),
      ]);

      const nextMap: Partial<Record<SecretSlot, VaultSlotStatus>> = {};
      for (const entry of statuses) {
        nextMap[entry.slot] = entry;
      }
      setVaultStatus(nextMap);
      setRouting(savedRouting);
      setCustomModelDraft(savedRouting.activeModel);
      setProject(proj);
      setAgentRules(proj.agentRules || fallbackRules);
      setMcpServers(servers);
      await loadModels(savedRouting.activeProvider, false);
      await loadTraces(proj.id);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Could not load settings.';
      showFeedback(message, 'error');
    } finally {
      setLoading(false);
    }
  }, [loadModels, loadTraces]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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

  useEffect(() => {
    setTabBarHidden(keyboardVisible);
  }, [keyboardVisible, setTabBarHidden]);

  useFocusEffect(
    useCallback(() => {
      void Promise.all([
        refreshVault(),
        projectsRepo.getOrCreateDefaultProject().then(setProject).catch(() => {}),
        settingsRepo.getModelRoutingConfig().then((cfg) => {
          setRouting(cfg);
          setCustomModelDraft(cfg.activeModel);
        }).catch(() => {}),
      ]);
      if (project?.id) {
        void loadTraces(project.id);
      }
      return () => {
        setTabBarHidden(false);
      };
    }, [project?.id, loadTraces, refreshVault, setTabBarHidden]),
  );

  const handleSelectProvider = async (providerId: ProviderId) => {
    void haptics.selection();
    setProviderDiag(null);
    const cached = await getCachedModels(providerId);
    setModels(cached.models);
    const defaultModel =
      providerId === 'openrouter'
        ? AUTO_FREE_MODEL_ID
        : cached.models[0]?.id ?? '';
    const updated = await settingsRepo.saveModelRoutingConfig({
      activeProvider: providerId,
      activeModel: defaultModel,
    });
    setRouting(updated);
    setCustomModelDraft(defaultModel);
    if (providerId === 'openrouter') {
      void loadModels('openrouter', false);
    }
  };

  const handleSelectModel = async (providerId: ProviderId, modelId: string) => {
    void haptics.selection();
    setProviderDiag(null);
    const updated = await settingsRepo.saveModelRoutingConfig({
      activeProvider: providerId,
      activeModel: modelId,
    });
    setRouting(updated);
    setCustomModelDraft(modelId);
    if (providerId !== routing.activeProvider) {
      await loadModels(providerId, false);
    }
  };

  const handleSaveCustomModel = async () => {
    const trimmed = customModelDraft.trim();
    if (!trimmed) return;
    await handleSelectModel(routing.activeProvider, trimmed);
    setCustomModelOpen(false);
    showFeedback('Model updated.', 'success');
  };

  const handleSaveSecret = async (slot: SecretSlot, label: string) => {
    const draft = (keyDrafts[slot] ?? '').trim();
    if (!draft && slot !== 'custom') {
      showFeedback(`Enter a ${label} key first.`, 'error');
      void haptics.warning();
      return;
    }

    setBusySlot(slot);
    setFeedback(null);
    try {
      if (slot === 'custom') {
        await settingsRepo.saveModelRoutingConfig({
          customBaseUrl: routing.customBaseUrl.trim(),
        });
      }
      if (draft) {
        await saveSecret(slot, draft);
        setKeyDrafts((prev) => ({ ...prev, [slot]: '' }));
      }
      await refreshVault();
      void haptics.success();

      if (slot === 'openrouter') {
        showFeedback(`${label} key saved. Refreshing free models...`, 'success');
        void loadModels('openrouter', true, draft || undefined);
      } else {
        showFeedback(
          draft ? `${label} saved securely.` : 'Base URL updated.',
          'success',
        );
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : `Failed to save ${label}.`;
      void haptics.warning();
      showFeedback(message, 'error');
    } finally {
      setBusySlot(null);
    }
  };

  const handleClearSecret = async (slot: SecretSlot, label: string) => {
    setBusySlot(slot);
    setFeedback(null);
    try {
      await deleteSecret(slot);
      setKeyDrafts((prev) => ({ ...prev, [slot]: '' }));
      await refreshVault();
      void haptics.medium();
      showFeedback(`${label} removed.`, 'neutral');
    } catch (error) {
      const message =
        error instanceof Error ? error.message : `Failed to remove ${label}.`;
      void haptics.warning();
      showFeedback(message, 'error');
    } finally {
      setBusySlot(null);
    }
  };

  const handleConnectRepoByUrl = async () => {
    const parsed = parseGitHubRepoUrl(repoUrlDraft);
    if (!parsed) {
      showFeedback(
        'Enter a valid GitHub URL (https://github.com/owner/repo) or owner/repo.',
        'error',
      );
      void haptics.warning();
      return;
    }
    setConnectingRepo(true);
    setFeedback(null);
    try {
      const target =
        project ?? (await projectsRepo.getOrCreateDefaultProject());
      const meta = await getRepoMetadata(parsed.owner, parsed.repo).catch(() => null);
      const fullName = meta?.fullName ?? parsed.fullName;
      const defaultBranch = meta?.defaultBranch ?? 'main';
      const repoIsPrivate = Boolean(meta?.isPrivate);

      const updated = await projectsRepo.updateProject(target.id, {
        repoFullName: fullName,
        defaultBranch,
        repoIsPrivate,
      });
      setProject(
        updated ?? {
          ...target,
          repoFullName: fullName,
          defaultBranch,
          repoIsPrivate,
        },
      );
      setRepoUrlDraft('');
      setEditingRepoUrl(false);
      void haptics.success();
      showFeedback(
        repoIsPrivate
          ? `Connected ${fullName} (private) · ${defaultBranch}`
          : `Connected ${fullName} · ${defaultBranch}`,
        'success',
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to connect repository.';
      void haptics.warning();
      showFeedback(message, 'error');
    } finally {
      setConnectingRepo(false);
    }
  };

  const handleToggleStraightToMain = async (value: boolean) => {
    void haptics.selection();
    const target = project ?? (await projectsRepo.getOrCreateDefaultProject());
    const updated = await projectsRepo.updateProject(target.id, {
      commitStraightToMain: value,
    });
    if (updated) {
      setProject(updated);
    } else {
      setProject({ ...target, commitStraightToMain: value });
    }
    showFeedback(
      value
        ? 'Direct commits to default branch enabled.'
        : 'PR-first commits enabled (default).',
      'neutral',
    );
  };

  const handleOpenCreateToken = async () => {
    void haptics.light();
    try {
      await Linking.openURL(GITHUB_TOKEN_CREATE_URL);
    } catch {
      showFeedback('Could not open GitHub in browser.', 'error');
    }
  };

  const handleSaveRules = async () => {
    setSavingRules(true);
    setFeedback(null);
    try {
      const target =
        project ?? (await projectsRepo.getOrCreateDefaultProject());
      const updated = await projectsRepo.updateProject(target.id, { agentRules });
      await settingsRepo.saveDefaultAgentRules(agentRules);
      if (updated) {
        setProject(updated);
      }
      void haptics.success();
      showFeedback('Project rules saved.', 'success');
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to save rules.';
      void haptics.warning();
      showFeedback(message, 'error');
    } finally {
      setSavingRules(false);
    }
  };

  const handleAddMcpServer = async () => {
    setAddingMcp(true);
    setFeedback(null);
    try {
      await addMcpServer({
        name: mcpName,
        url: mcpUrl,
        transport: mcpTransport,
        authHeaderName: mcpAuthHeader,
        authToken: mcpAuthToken,
      });
      setMcpName('');
      setMcpUrl('');
      setMcpAuthHeader('');
      setMcpAuthToken('');
      setMcpFormOpen(false);
      setMcpServers(await listMcpServers());
      void haptics.success();
      showFeedback('MCP server added.', 'success');
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to add MCP server.';
      void haptics.warning();
      showFeedback(message, 'error');
    } finally {
      setAddingMcp(false);
    }
  };

  const handleToggleMcpServer = async (server: McpServerConfig) => {
    void haptics.selection();
    await toggleMcpServer(server.id, !server.enabled);
    setMcpServers(await listMcpServers());
  };

  const handleDiscoverMcp = async (server: McpServerConfig) => {
    setDiscoveringServerId(server.id);
    setFeedback(null);
    try {
      const result = await discoverMcpServer(server);
      setMcpServers(await listMcpServers());
      if (result.ok) {
        void haptics.success();
        showFeedback(
          `${server.name}: found ${result.tools.length} tool(s).`,
          'success',
        );
      } else {
        void haptics.warning();
        showFeedback(
          `${server.name}: ${result.error ?? 'Connection failed.'}`,
          'error',
        );
      }
    } finally {
      setDiscoveringServerId(null);
    }
  };

  const handleRemoveMcpServer = async (server: McpServerConfig) => {
    void haptics.medium();
    await deleteMcpServer(server.id);
    setMcpServers(await listMcpServers());
    showFeedback(`Removed ${server.name}.`, 'neutral');
  };

  const handleTestProvider = async () => {
    setTestingProvider(true);
    setProviderDiag(null);
    void haptics.light();
    try {
      const result = await testProviderConnection(routing.activeProvider, {
        model: routing.activeModel,
        baseUrl: routing.customBaseUrl,
      });
      setProviderDiag({
        ok: result.ok,
        message: result.ok
          ? `${getModelShortLabel(result.provider, result.model, models)} · ${result.latencyMs}ms`
          : result.message,
      });
      if (result.ok) {
        void haptics.success();
      } else {
        void haptics.warning();
      }
    } finally {
      setTestingProvider(false);
    }
  };

  const handleTestGitHub = async () => {
    setTestingGitHub(true);
    setGithubDiag(null);
    void haptics.light();
    try {
      const info = await verifyGitHubToken();
      setGithubDiag({
        ok: true,
        message: `Connected as @${info.login}`,
      });
      void haptics.success();
    } catch (error) {
      setGithubDiag({
        ok: false,
        message:
          error instanceof Error ? error.message : 'GitHub check failed.',
      });
      void haptics.warning();
    } finally {
      setTestingGitHub(false);
    }
  };

  const activeProvider = routing.activeProvider;
  const activeKeyStatus = vaultStatus[activeProvider];
  const hasProviderKey = Boolean(activeKeyStatus?.hasKey);
  const githubStatus = vaultStatus.github_pat;
  const hasGitHub = Boolean(githubStatus?.hasKey);

  const quickModels = models.slice(0, 6);
  const activeModelLabel = getModelShortLabel(activeProvider, routing.activeModel, models);

  const headerIndicatorState: LivingIndicatorState =
    feedback?.tone === 'error'
      ? 'error'
      : busySlot || savingRules || loading
        ? 'building'
        : 'idle';

  const headerIndicatorLabel =
    busySlot || savingRules
      ? 'Saving'
      : loading
        ? 'Loading'
        : feedback?.tone === 'error'
          ? 'Issue'
          : hasProviderKey
            ? 'Ready'
            : 'Setup';

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { paddingTop: insets.top }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text style={typography.headline}>Control</Text>
          <LivingIndicator
            state={headerIndicatorState}
            label={headerIndicatorLabel}
            tintColor={
              headerIndicatorState === 'idle' && !hasProviderKey
                ? colors.statusWarning
                : undefined
            }
          />
        </View>

        {feedback ? (
          <Animated.View
            entering={reducedMotion ? undefined : FadeIn.duration(motionTiming.fadeFast)}
            exiting={reducedMotion ? undefined : FadeOut.duration(motionTiming.fadeFast)}
            style={[
              styles.feedbackBar,
              feedback.tone === 'success' && styles.feedbackSuccess,
              feedback.tone === 'error' && styles.feedbackError,
            ]}
          >
            <Text
              style={[
                styles.feedbackText,
                feedback.tone === 'success' && { color: colors.statusSuccess },
                feedback.tone === 'error' && { color: colors.statusError },
              ]}
            >
              {feedback.text}
            </Text>
          </Animated.View>
        ) : null}

        {/* 1. AI Connection */}
        <SurfaceCard
          padding={spacing.md}
          header={
            <View style={styles.sectionHeaderRow}>
              <View style={styles.sectionTitleWrap}>
                <KeyRound size={16} strokeWidth={1.75} color={colors.textSecondary} />
                <Text style={typography.heading}>AI Connection</Text>
              </View>
              <View
                style={[
                  styles.statusPill,
                  hasProviderKey ? styles.statusPillSaved : styles.statusPillEmpty,
                ]}
              >
                <Text
                  style={[
                    styles.statusPillText,
                    hasProviderKey
                      ? styles.statusPillTextSaved
                      : styles.statusPillTextEmpty,
                  ]}
                  numberOfLines={1}
                >
                  {hasProviderKey
                    ? activeKeyStatus?.maskedPreview ?? 'Saved'
                    : 'No key'}
                </Text>
              </View>
            </View>
          }
        >
          <View style={styles.formStack}>
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Provider</Text>
              <View style={styles.chipWrap}>
                {PROVIDER_IDS.map((pid) => {
                  const selected = activeProvider === pid;
                  return (
                    <Pressable
                      key={pid}
                      onPress={() => {
                        void handleSelectProvider(pid);
                      }}
                      style={[
                        styles.chip,
                        selected && styles.chipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          selected && styles.chipTextActive,
                        ]}
                      >
                        {PROVIDER_SHORT_LABELS[pid]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {activeProvider === 'custom' ? (
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>Endpoint URL</Text>
                <TextInput
                  value={routing.customBaseUrl}
                  onChangeText={(text) =>
                    setRouting((prev) => ({ ...prev, customBaseUrl: text }))
                  }
                  placeholder="https://api.example.com/v1"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  style={styles.input}
                />
              </View>
            ) : null}

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>
                {hasProviderKey
                  ? `Replace ${PROVIDER_SHORT_LABELS[activeProvider]} key`
                  : `${PROVIDER_SHORT_LABELS[activeProvider]} API key`}
              </Text>
              <TextInput
                value={keyDrafts[activeProvider] ?? ''}
                onChangeText={(text) =>
                  setKeyDrafts((prev) => ({ ...prev, [activeProvider]: text }))
                }
                placeholder={PROVIDER_PLACEHOLDERS[activeProvider]}
                placeholderTextColor={colors.textMuted}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                textContentType="password"
                style={[styles.input, styles.monoInput]}
              />
              <View style={styles.inlineActions}>
                <SpringButton
                  label="Save key"
                  variant="primary"
                  size="sm"
                  loading={busySlot === activeProvider}
                  disabled={
                    busySlot === activeProvider ||
                    (activeProvider === 'custom'
                      ? !(keyDrafts.custom ?? '').trim() &&
                        !routing.customBaseUrl.trim()
                      : !(keyDrafts[activeProvider] ?? '').trim())
                  }
                  onPress={() => {
                    void handleSaveSecret(
                      activeProvider,
                      PROVIDER_SHORT_LABELS[activeProvider],
                    );
                  }}
                />
                {hasProviderKey ? (
                  <SpringButton
                    label="Remove"
                    variant="danger"
                    size="sm"
                    disabled={busySlot === activeProvider}
                    icon={
                      <Trash2
                        size={13}
                        strokeWidth={1.75}
                        color={colors.statusError}
                      />
                    }
                    onPress={() => {
                      void handleClearSecret(
                        activeProvider,
                        PROVIDER_SHORT_LABELS[activeProvider],
                      );
                    }}
                  />
                ) : null}
              </View>
            </View>

            <View style={styles.divider} />

            <View style={styles.fieldGroup}>
              <View style={styles.modelHeaderRow}>
                <Text style={styles.fieldLabel}>Model</Text>
                <View style={styles.modelHeaderActions}>
                  {activeProvider === 'openrouter' ? (
                    <Pressable
                      onPress={() => {
                        void haptics.light();
                        void loadModels('openrouter', true);
                      }}
                      disabled={loadingModels}
                      style={styles.miniActionBtn}
                      accessibilityLabel="Refresh free models"
                    >
                      {loadingModels ? (
                        <ActivityIndicator size="small" color={colors.textSecondary} />
                      ) : (
                        <RefreshCw
                          size={13}
                          strokeWidth={1.8}
                          color={colors.textSecondary}
                        />
                      )}
                      <Text style={styles.miniActionText}>Refresh</Text>
                    </Pressable>
                  ) : null}
                  {models.length > 0 ? (
                    <Pressable
                      onPress={() => {
                        void haptics.selection();
                        setModelPickerOpen(true);
                      }}
                      style={styles.miniActionBtn}
                    >
                      <Text style={styles.miniActionText}>Browse all</Text>
                      <ChevronDown
                        size={13}
                        strokeWidth={1.8}
                        color={colors.textSecondary}
                      />
                    </Pressable>
                  ) : null}
                </View>
              </View>

              <Pressable
                onPress={() => {
                  void haptics.selection();
                  setModelPickerOpen(true);
                }}
                style={({ pressed }) => [
                  styles.selectedModelRow,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.selectedModelCopy}>
                  <Text style={typography.label} numberOfLines={1}>
                    {activeModelLabel}
                  </Text>
                  <Text style={styles.slotDescription} numberOfLines={1}>
                    {routing.activeModel === AUTO_FREE_MODEL_ID
                      ? 'Automatically picks the best free model'
                      : routing.activeModel || 'Choose a model'}
                  </Text>
                </View>
                <ChevronDown size={15} strokeWidth={1.75} color={colors.textMuted} />
              </Pressable>

              {quickModels.length > 0 ? (
                <View style={styles.chipWrap}>
                  {quickModels.map((item) => {
                    const selected =
                      routing.activeModel === item.id ||
                      (item.id === AUTO_FREE_MODEL_ID && !routing.activeModel.trim());
                    return (
                      <Pressable
                        key={item.id}
                        onPress={() => {
                          void handleSelectModel(activeProvider, item.id);
                        }}
                        style={[
                          styles.modelChip,
                          selected && styles.chipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.modelChipText,
                            selected && styles.chipTextActive,
                          ]}
                          numberOfLines={1}
                        >
                          {item.id === AUTO_FREE_MODEL_ID
                            ? 'Auto (Best Free)'
                            : item.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              <Pressable
                onPress={() => {
                  void haptics.selection();
                  setCustomModelOpen((prev) => !prev);
                }}
                style={styles.customToggle}
              >
                <Text style={styles.customToggleText}>Custom model ID</Text>
                <ChevronDown
                  size={14}
                  strokeWidth={1.75}
                  color={colors.textMuted}
                  style={customModelOpen ? styles.chevronExpanded : undefined}
                />
              </Pressable>

              {customModelOpen || activeProvider === 'custom' ? (
                <View style={styles.customRow}>
                  <TextInput
                    value={customModelDraft}
                    onChangeText={setCustomModelDraft}
                    placeholder="vendor/model-name"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[styles.input, styles.monoInput, styles.flex1]}
                  />
                  <SpringButton
                    label="Use"
                    variant="secondary"
                    size="sm"
                    disabled={!customModelDraft.trim()}
                    onPress={() => {
                      void handleSaveCustomModel();
                    }}
                  />
                </View>
              ) : null}
            </View>
          </View>
        </SurfaceCard>

        {/* 2. GitHub */}
        <SurfaceCard
          padding={spacing.md}
          header={
            <View style={styles.sectionHeaderRow}>
              <View style={styles.sectionTitleWrap}>
                <FolderGit2 size={16} strokeWidth={1.75} color={colors.textSecondary} />
                <Text style={typography.heading}>GitHub</Text>
              </View>
              <View
                style={[
                  styles.statusPill,
                  hasGitHub ? styles.statusPillSaved : styles.statusPillEmpty,
                ]}
              >
                <Text
                  style={[
                    styles.statusPillText,
                    hasGitHub
                      ? styles.statusPillTextSaved
                      : styles.statusPillTextEmpty,
                  ]}
                  numberOfLines={1}
                >
                  {hasGitHub ? githubStatus?.maskedPreview ?? 'Saved' : 'Not linked'}
                </Text>
              </View>
            </View>
          }
        >
          <View style={styles.formStack}>
            {/* Connected Repo / Direct Paste Repo URL */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Repository</Text>
              {project?.repoFullName && !editingRepoUrl ? (
                <View style={styles.repoStatusRow}>
                  <View style={styles.repoStatusCopy}>
                    <Text style={typography.label} numberOfLines={1}>
                      {project.repoFullName}
                    </Text>
                    <Text style={styles.slotDescription}>
                      {`Branch: ${project.defaultBranch || 'main'}`}
                    </Text>
                  </View>
                  <View style={styles.repoActionsRow}>
                    <SpringButton
                      label="Change"
                      variant="ghost"
                      size="sm"
                      onPress={() => {
                        void haptics.selection();
                        setEditingRepoUrl(true);
                      }}
                    />
                    <SpringButton
                      label="Files"
                      variant="secondary"
                      size="sm"
                      iconPosition="right"
                      icon={
                        <ArrowUpRight
                          size={13}
                          strokeWidth={1.75}
                          color={colors.textPrimary}
                        />
                      }
                      onPress={() => router.navigate('/workspace')}
                    />
                  </View>
                </View>
              ) : (
                <View style={styles.fieldGroup}>
                  <View style={styles.customRow}>
                    <TextInput
                      value={repoUrlDraft}
                      onChangeText={setRepoUrlDraft}
                      onSubmitEditing={() => {
                        if (repoUrlDraft.trim() && !connectingRepo) {
                          void handleConnectRepoByUrl();
                        }
                      }}
                      placeholder="https://github.com/owner/repo"
                      placeholderTextColor={colors.textMuted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="url"
                      returnKeyType="go"
                      style={[styles.input, styles.monoInput, styles.flex1]}
                    />
                    <SpringButton
                      label="Connect"
                      variant="primary"
                      size="sm"
                      loading={connectingRepo}
                      disabled={!repoUrlDraft.trim() || connectingRepo}
                      onPress={() => {
                        void handleConnectRepoByUrl();
                      }}
                    />
                  </View>
                  {editingRepoUrl && project?.repoFullName ? (
                    <Pressable
                      onPress={() => setEditingRepoUrl(false)}
                      hitSlop={6}
                    >
                      <Text style={styles.miniActionText}>Cancel</Text>
                    </Pressable>
                  ) : null}
                  <Text style={styles.slotDescription}>
                    Public repos work immediately without a token.
                  </Text>
                </View>
              )}
            </View>

            <View style={styles.divider} />

            {/* Per-project commit strategy */}
            <View style={styles.repoStatusRow}>
              <View style={styles.repoStatusCopy}>
                <Text style={typography.label}>Commit straight to main</Text>
                <Text style={styles.slotDescription}>
                  {project?.commitStraightToMain
                    ? 'Commits push directly to the default branch.'
                    : 'Creates a callisto/... branch and opens a PR (default).'}
                </Text>
              </View>
              <Switch
                value={Boolean(project?.commitStraightToMain)}
                onValueChange={(next) => {
                  void handleToggleStraightToMain(next);
                }}
                trackColor={{ false: colors.surfaceElevated, true: colors.accent }}
                thumbColor={
                  project?.commitStraightToMain
                    ? colors.accentInk
                    : colors.textSecondary
                }
                accessibilityLabel="Commit straight to main"
              />
            </View>

            {project?.repoIsPrivate &&
            routing.activeProvider === 'openrouter' &&
            (routing.activeModel === AUTO_FREE_MODEL_ID ||
              routing.activeModel.endsWith(':free') ||
              models.find((m) => m.id === routing.activeModel)?.isFree) ? (
              <Text style={styles.privacyWarningText}>
                Private repo connected with a free OpenRouter model: Prompts may be used for training.
              </Text>
            ) : null}

            <View style={styles.divider} />

            {/* Optional GitHub Token for pushing / private repos */}
            <View style={styles.fieldGroup}>
              <View style={styles.modelHeaderRow}>
                <Text style={styles.fieldLabel}>
                  {hasGitHub
                    ? 'Replace access token'
                    : 'Access token (optional for private/push)'}
                </Text>
                <Pressable
                  onPress={() => {
                    void handleOpenCreateToken();
                  }}
                  style={styles.miniActionBtn}
                  accessibilityRole="link"
                  accessibilityLabel="Create token on GitHub"
                >
                  <Text style={styles.createTokenLink}>Create token on GitHub</Text>
                  <ArrowUpRight
                    size={12}
                    strokeWidth={1.8}
                    color={colors.textPrimary}
                  />
                </Pressable>
              </View>
              <TextInput
                value={keyDrafts.github_pat ?? ''}
                onChangeText={(text) =>
                  setKeyDrafts((prev) => ({ ...prev, github_pat: text }))
                }
                placeholder="ghp_... or github_pat_..."
                placeholderTextColor={colors.textMuted}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                textContentType="password"
                style={[styles.input, styles.monoInput]}
              />
              <View style={styles.inlineActions}>
                <SpringButton
                  label="Save token"
                  variant="primary"
                  size="sm"
                  loading={busySlot === 'github_pat'}
                  disabled={
                    busySlot === 'github_pat' || !(keyDrafts.github_pat ?? '').trim()
                  }
                  onPress={() => {
                    void handleSaveSecret('github_pat', 'GitHub token');
                  }}
                />
                {hasGitHub ? (
                  <SpringButton
                    label="Remove"
                    variant="danger"
                    size="sm"
                    disabled={busySlot === 'github_pat'}
                    icon={
                      <Trash2
                        size={13}
                        strokeWidth={1.75}
                        color={colors.statusError}
                      />
                    }
                    onPress={() => {
                      void handleClearSecret('github_pat', 'GitHub token');
                    }}
                  />
                ) : null}
              </View>
            </View>
          </View>
        </SurfaceCard>

        {/* 3. Advanced (collapsed by default) */}
        <SurfaceCard
          collapsible
          defaultExpanded={false}
          padding={spacing.md}
          toggleAccessibilityLabel="Toggle advanced settings"
          header={
            <View style={styles.sectionHeaderRow}>
              <View style={styles.sectionTitleWrap}>
                <SlidersHorizontal
                  size={16}
                  strokeWidth={1.75}
                  color={colors.textSecondary}
                />
                <Text style={typography.heading}>Advanced</Text>
              </View>
              <Text style={typography.meta}>Rules · MCP · Diagnostics</Text>
            </View>
          }
        >
          <View style={styles.advancedStack}>
            {/* Project rules */}
            <View style={styles.advancedBlock}>
              <Text style={typography.label}>Project rules</Text>
              <TextInput
                value={agentRules}
                onChangeText={setAgentRules}
                placeholder={'# Workspace rules\n- Prefer clean minimal diffs'}
                placeholderTextColor={colors.textMuted}
                multiline
                textAlignVertical="top"
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.input, styles.rulesInput]}
              />
              <SpringButton
                label="Save rules"
                variant="secondary"
                size="sm"
                loading={savingRules}
                onPress={() => {
                  void handleSaveRules();
                }}
              />
            </View>

            <View style={styles.divider} />

            {/* MCP servers */}
            <View style={styles.advancedBlock}>
              <View style={styles.sectionHeaderRow}>
                <View style={styles.sectionTitleWrap}>
                  <Plug size={14} strokeWidth={1.75} color={colors.textMuted} />
                  <Text style={typography.label}>MCP servers</Text>
                </View>
                <SpringButton
                  label={mcpFormOpen ? 'Close' : 'Add'}
                  size="sm"
                  variant="secondary"
                  icon={
                    mcpFormOpen ? undefined : (
                      <Plus size={13} strokeWidth={1.75} color={colors.textPrimary} />
                    )
                  }
                  onPress={() => {
                    void haptics.selection();
                    setMcpFormOpen((prev) => !prev);
                  }}
                />
              </View>

              {mcpFormOpen ? (
                <View style={styles.mcpFormBox}>
                  <TextInput
                    value={mcpName}
                    onChangeText={setMcpName}
                    placeholder="Server name"
                    placeholderTextColor={colors.textMuted}
                    style={styles.input}
                  />
                  <TextInput
                    value={mcpUrl}
                    onChangeText={setMcpUrl}
                    placeholder="https://example.com/mcp"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    style={[styles.input, styles.monoInput]}
                  />
                  <View style={styles.chipWrap}>
                    {(['http', 'sse'] as const).map((t) => (
                      <Pressable
                        key={t}
                        onPress={() => setMcpTransport(t)}
                        style={[
                          styles.chip,
                          mcpTransport === t && styles.chipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            mcpTransport === t && styles.chipTextActive,
                          ]}
                        >
                          {t.toUpperCase()}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  <TextInput
                    value={mcpAuthHeader}
                    onChangeText={setMcpAuthHeader}
                    placeholder="Auth header (optional)"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[styles.input, styles.monoInput]}
                  />
                  <TextInput
                    value={mcpAuthToken}
                    onChangeText={setMcpAuthToken}
                    placeholder="Auth token (optional)"
                    placeholderTextColor={colors.textMuted}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[styles.input, styles.monoInput]}
                  />
                  <SpringButton
                    label="Add server"
                    variant="primary"
                    size="sm"
                    fullWidth
                    loading={addingMcp}
                    disabled={!mcpName.trim() || !mcpUrl.trim()}
                    onPress={() => {
                      void handleAddMcpServer();
                    }}
                  />
                </View>
              ) : null}

              {mcpServers.length === 0 ? (
                <Text style={styles.slotDescription}>No MCP servers added.</Text>
              ) : (
                <View style={styles.mcpList}>
                  {mcpServers.map((server, idx) => (
                    <View
                      key={server.id}
                      style={[
                        styles.mcpServerItem,
                        idx < mcpServers.length - 1 && styles.rowBorder,
                      ]}
                    >
                      <View style={styles.mcpServerHeader}>
                        <View style={styles.flex1}>
                          <Text style={typography.label} numberOfLines={1}>
                            {server.name}
                          </Text>
                          <Text style={styles.slotDescription} numberOfLines={1}>
                            {server.url}
                          </Text>
                        </View>
                        <Text style={typography.meta}>
                          {server.lastError
                            ? 'Error'
                            : typeof server.lastToolCount === 'number'
                              ? `${server.lastToolCount} tools`
                              : 'Ready'}
                        </Text>
                      </View>
                      <View style={styles.inlineActions}>
                        <SpringButton
                          label="Discover"
                          variant="secondary"
                          size="sm"
                          loading={discoveringServerId === server.id}
                          onPress={() => {
                            void handleDiscoverMcp(server);
                          }}
                        />
                        <SpringButton
                          label={server.enabled ? 'On' : 'Off'}
                          variant={server.enabled ? 'primary' : 'ghost'}
                          size="sm"
                          onPress={() => {
                            void handleToggleMcpServer(server);
                          }}
                        />
                        <SpringButton
                          label="Remove"
                          variant="danger"
                          size="sm"
                          onPress={() => {
                            void handleRemoveMcpServer(server);
                          }}
                        />
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </View>

            <View style={styles.divider} />

            {/* Diagnostics */}
            <View style={styles.advancedBlock}>
              <View style={styles.sectionTitleWrap}>
                <Stethoscope size={14} strokeWidth={1.75} color={colors.textMuted} />
                <Text style={typography.label}>Diagnostics</Text>
              </View>

              <View style={styles.inlineActions}>
                <SpringButton
                  label={`Test ${PROVIDER_SHORT_LABELS[activeProvider]}`}
                  variant="secondary"
                  size="sm"
                  loading={testingProvider}
                  onPress={() => {
                    void handleTestProvider();
                  }}
                />
                <SpringButton
                  label="Test GitHub"
                  variant="secondary"
                  size="sm"
                  loading={testingGitHub}
                  onPress={() => {
                    void handleTestGitHub();
                  }}
                />
              </View>

              {providerDiag ? (
                <View style={styles.diagResult}>
                  <LivingIndicator
                    state={providerDiag.ok ? 'idle' : 'error'}
                    label={providerDiag.ok ? 'AI OK' : 'AI Failed'}
                  />
                  <Text
                    style={[
                      styles.diagResultText,
                      providerDiag.ok
                        ? { color: colors.statusSuccess }
                        : { color: colors.statusError },
                    ]}
                  >
                    {providerDiag.message}
                  </Text>
                </View>
              ) : null}

              {githubDiag ? (
                <View style={styles.diagResult}>
                  <LivingIndicator
                    state={githubDiag.ok ? 'idle' : 'error'}
                    label={githubDiag.ok ? 'GitHub OK' : 'GitHub Failed'}
                  />
                  <Text
                    style={[
                      styles.diagResultText,
                      githubDiag.ok
                        ? { color: colors.statusSuccess }
                        : { color: colors.statusError },
                    ]}
                  >
                    {githubDiag.message}
                  </Text>
                </View>
              ) : null}
            </View>

            <View style={styles.divider} />

            {/* Usage & traces */}
            <TraceInspector
              messages={traceMessages}
              toolCalls={traceTools}
              refreshing={refreshingTraces}
              onRefresh={() => {
                void loadTraces(project?.id);
              }}
            />
          </View>
        </SurfaceCard>
      </ScrollView>

      <ModelPickerSheet
        visible={modelPickerOpen}
        activeProvider={activeProvider}
        activeModel={routing.activeModel}
        isPrivateRepo={Boolean(project?.repoIsPrivate)}
        onClose={() => setModelPickerOpen(false)}
        onSelect={(providerId, modelId) => {
          void handleSelectModel(providerId, modelId);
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
  content: {
    width: '100%',
    maxWidth: 448 + spacing.page * 2,
    alignSelf: 'center',
    paddingHorizontal: spacing.page,
    paddingTop: spacing.xl,
    paddingBottom: spacing.xxxl,
    gap: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    marginBottom: spacing.xs,
  },
  feedbackBar: {
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  feedbackSuccess: {
    borderColor: 'rgba(16, 185, 129, 0.30)',
    backgroundColor: colors.statusSuccessSubtle,
  },
  feedbackError: {
    borderColor: 'rgba(255, 84, 73, 0.32)',
    backgroundColor: colors.statusErrorSubtle,
  },
  feedbackText: {
    ...typography.caption,
    color: colors.textPrimary,
    fontWeight: '500',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  sectionTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  statusPill: {
    borderRadius: radii.full,
    borderWidth: layout.borderWidth,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    maxWidth: 130,
  },
  statusPillSaved: {
    borderColor: 'rgba(16, 185, 129, 0.30)',
    backgroundColor: colors.statusSuccessSubtle,
  },
  statusPillEmpty: {
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
  },
  statusPillText: {
    ...typography.codeSmall,
    fontSize: 11,
    lineHeight: 14,
    includeFontPadding: false,
  },
  statusPillTextSaved: {
    color: colors.statusSuccess,
  },
  statusPillTextEmpty: {
    color: colors.textMuted,
  },
  formStack: {
    gap: spacing.md,
  },
  fieldGroup: {
    gap: spacing.xs + 2,
  },
  fieldLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs + 2,
  },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.full,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  chipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  chipText: {
    ...typography.caption,
    fontWeight: '500',
    color: colors.textSecondary,
    includeFontPadding: false,
  },
  chipTextActive: {
    color: colors.accentInk,
    fontWeight: '600',
  },
  modelChip: {
    maxWidth: '100%',
    paddingHorizontal: spacing.md - 2,
    paddingVertical: 6,
    borderRadius: radii.full,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  modelChipText: {
    ...typography.caption,
    fontSize: 12,
    fontWeight: '500',
    color: colors.textSecondary,
    includeFontPadding: false,
  },
  input: {
    minHeight: layout.minTouchTarget,
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bg,
    color: colors.textPrimary,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 14,
    ...noFocusOutline,
  },
  monoInput: {
    ...typography.codeSmall,
    color: colors.textPrimary,
  },
  rulesInput: {
    ...typography.codeSmall,
    color: colors.textPrimary,
    minHeight: 112,
    paddingTop: spacing.md,
  },
  inlineActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  divider: {
    height: layout.borderWidth,
    backgroundColor: colors.border,
  },
  modelHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  modelHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  miniActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 2,
  },
  miniActionText: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '500',
    includeFontPadding: false,
  },
  selectedModelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    minHeight: layout.minTouchTarget + 4,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bg,
  },
  selectedModelCopy: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  slotDescription: {
    ...typography.caption,
    fontSize: 12,
    color: colors.textMuted,
  },
  pressed: {
    opacity: 0.72,
  },
  customToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
  },
  customToggleText: {
    ...typography.caption,
    color: colors.textMuted,
    fontWeight: '500',
  },
  chevronExpanded: {
    transform: [{ rotate: '180deg' }],
  },
  customRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  flex1: {
    flex: 1,
    minWidth: 0,
  },
  repoStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingTop: spacing.xs,
  },
  repoStatusCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  repoActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexShrink: 0,
  },
  createTokenLink: {
    ...typography.caption,
    color: colors.textPrimary,
    fontWeight: '500',
    includeFontPadding: false,
  },
  advancedStack: {
    gap: spacing.md,
  },
  advancedBlock: {
    gap: spacing.sm,
  },
  mcpFormBox: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  mcpList: {
    gap: 0,
  },
  mcpServerItem: {
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  mcpServerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  rowBorder: {
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: colors.border,
  },
  diagResult: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
  diagResultText: {
    ...typography.caption,
    flex: 1,
  },
  privacyWarningText: {
    ...typography.caption,
    color: colors.statusWarning,
  },
});
