import React, { useCallback, useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  useReducedMotion,
} from 'react-native-reanimated';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ChevronDown,
  KeyRound,
  Plus,
  Plug,
  Stethoscope,
  Trash2,
} from 'lucide-react-native';

import {
  ExpandablePill,
  SpringButton,
  SurfaceCard,
  TraceInspector,
} from '@/components';
import { verifyGitHubToken } from '@/cloud';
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
  springConfig,
  type LivingIndicatorState,
} from '@/motion';
import { testProviderConnection } from '@/providers';
import {
  DEFAULT_MODEL_ROUTING,
  PROVIDER_IDS,
  SCHEMA_VERSION,
  VAULT_SLOT_META,
  deleteSecret,
  listVaultStatus,
  messagesRepo,
  projectsRepo,
  saveSecret,
  settingsRepo,
  threadsRepo,
  type MessageRecord,
  type ModelRoutingConfig,
  type ProviderId,
  type SecretSlot,
  type ToolCallRecord,
  type VaultSlotStatus,
} from '@/storage';
import { colors, layout, radii, spacing, typography } from '@/theme';

const PROVIDER_LABELS: Record<ProviderId, string> = {
  openrouter: 'OpenRouter',
  gemini: 'Gemini',
  groq: 'Groq',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  custom: 'Custom',
};

const SWATCHES = [
  { name: 'bg', hex: colors.bg },
  { name: 'surface', hex: colors.surface },
  { name: 'elevated', hex: colors.surfaceElevated },
  { name: 'accent', hex: colors.accent },
  { name: 'success', hex: colors.statusSuccess },
  { name: 'warning', hex: colors.statusWarning },
  { name: 'error', hex: colors.statusError },
] as const;

const SPRINGS = Object.entries(springConfig) as [
  keyof typeof springConfig,
  (typeof springConfig)[keyof typeof springConfig],
][];

const rowLayoutTransition = LinearTransition.springify()
  .mass(springConfig.fluid.mass)
  .stiffness(springConfig.fluid.stiffness)
  .damping(springConfig.fluid.damping);

type FeedbackTone = 'neutral' | 'success' | 'error';

interface FeedbackBanner {
  text: string;
  tone: FeedbackTone;
}

export default function ControlHubScreen() {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const bottomClearance =
    layout.bottomNavHeight + Math.max(insets.bottom, spacing.sm) + spacing.xxxl;

  const [loading, setLoading] = useState(true);
  const [vaultStatus, setVaultStatus] = useState<Partial<Record<SecretSlot, VaultSlotStatus>>>({});
  const [expandedSlot, setExpandedSlot] = useState<SecretSlot | null>(null);
  const [keyDrafts, setKeyDrafts] = useState<Partial<Record<SecretSlot, string>>>({});
  const [busySlot, setBusySlot] = useState<SecretSlot | null>(null);

  const [routing, setRouting] = useState<ModelRoutingConfig>(DEFAULT_MODEL_ROUTING);
  const [savingRouting, setSavingRouting] = useState(false);

  const [defaultProjectId, setDefaultProjectId] = useState<string | null>(null);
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
      // Keep prior trace snapshot if reload fails.
    } finally {
      setRefreshingTraces(false);
    }
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [statuses, savedRouting, project, fallbackRules, servers] = await Promise.all([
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
      setDefaultProjectId(project.id);
      setAgentRules(project.agentRules || fallbackRules);
      setMcpServers(servers);
      await loadTraces(project.id);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Could not load local settings.';
      setFeedback({ text: message, tone: 'error' });
    } finally {
      setLoading(false);
    }
  }, [loadTraces]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useFocusEffect(
    useCallback(() => {
      if (defaultProjectId) {
        void loadTraces(defaultProjectId);
      }
    }, [defaultProjectId, loadTraces]),
  );

  const refreshVault = useCallback(async () => {
    const statuses = await listVaultStatus();
    const nextMap: Partial<Record<SecretSlot, VaultSlotStatus>> = {};
    for (const entry of statuses) {
      nextMap[entry.slot] = entry;
    }
    setVaultStatus(nextMap);
  }, []);

  const handleSaveSecret = async (slot: SecretSlot, label: string) => {
    const draft = (keyDrafts[slot] ?? '').trim();
    if (!draft && slot !== 'custom') {
      setFeedback({ text: `Enter a ${label} key before saving.`, tone: 'error' });
      void haptics.warning();
      return;
    }

    setBusySlot(slot);
    setFeedback(null);
    try {
      if (slot === 'custom') {
        const savedUrl = routing.customBaseUrl.trim();
        await settingsRepo.saveModelRoutingConfig({ customBaseUrl: savedUrl });
      }
      if (draft) {
        await saveSecret(slot, draft);
        setKeyDrafts((prev) => ({ ...prev, [slot]: '' }));
      }
      await refreshVault();
      void haptics.success();
      setFeedback({
        text: draft
          ? `${label} saved in encrypted vault.`
          : 'Custom base URL updated.',
        tone: 'success',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : `Failed to save ${label}.`;
      void haptics.warning();
      setFeedback({ text: message, tone: 'error' });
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
      setFeedback({ text: `Cleared ${label} from vault.`, tone: 'neutral' });
    } catch (error) {
      const message = error instanceof Error ? error.message : `Failed to clear ${label}.`;
      void haptics.warning();
      setFeedback({ text: message, tone: 'error' });
    } finally {
      setBusySlot(null);
    }
  };

  const handleSaveRouting = async () => {
    if (!routing.activeModel.trim()) {
      setFeedback({ text: 'Active model cannot be empty.', tone: 'error' });
      void haptics.warning();
      return;
    }

    setSavingRouting(true);
    setFeedback(null);
    try {
      const updated = await settingsRepo.saveModelRoutingConfig({
        activeProvider: routing.activeProvider,
        activeModel: routing.activeModel,
        fallbackProvider: routing.fallbackProvider,
        fallbackModel: routing.fallbackModel,
        customBaseUrl: routing.customBaseUrl,
      });
      setRouting(updated);
      void haptics.success();
      setFeedback({ text: 'Model routing saved to SQLite.', tone: 'success' });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to save model routing.';
      void haptics.warning();
      setFeedback({ text: message, tone: 'error' });
    } finally {
      setSavingRouting(false);
    }
  };

  const handleSaveRules = async () => {
    setSavingRules(true);
    setFeedback(null);
    try {
      const projectId =
        defaultProjectId ?? (await projectsRepo.getOrCreateDefaultProject()).id;
      await Promise.all([
        projectsRepo.updateProject(projectId, { agentRules }),
        settingsRepo.saveDefaultAgentRules(agentRules),
      ]);
      setDefaultProjectId(projectId);
      void haptics.success();
      setFeedback({ text: 'AGENT.md rules saved.', tone: 'success' });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to save project rules.';
      void haptics.warning();
      setFeedback({ text: message, tone: 'error' });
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
      setFeedback({ text: 'MCP server saved.', tone: 'success' });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to add MCP server.';
      void haptics.warning();
      setFeedback({ text: message, tone: 'error' });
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
        setFeedback({
          text: `${server.name}: discovered ${result.tools.length} tool(s).`,
          tone: 'success',
        });
      } else {
        void haptics.warning();
        setFeedback({
          text: `${server.name}: ${result.error ?? 'Connection failed.'}`,
          tone: 'error',
        });
      }
    } finally {
      setDiscoveringServerId(null);
    }
  };

  const handleRemoveMcpServer = async (server: McpServerConfig) => {
    void haptics.medium();
    await deleteMcpServer(server.id);
    setMcpServers(await listMcpServers());
    setFeedback({ text: `Removed MCP server ${server.name}.`, tone: 'neutral' });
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
          ? `${PROVIDER_LABELS[result.provider]} (${result.model}) · ${result.latencyMs}ms`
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
      const scopesText = info.scopes.length > 0 ? ` · scopes: ${info.scopes.join(', ')}` : '';
      setGithubDiag({
        ok: true,
        message: `Signed in as @${info.login}${scopesText}`,
      });
      void haptics.success();
    } catch (error) {
      setGithubDiag({
        ok: false,
        message:
          error instanceof Error ? error.message : 'GitHub token check failed.',
      });
      void haptics.warning();
    } finally {
      setTestingGitHub(false);
    }
  };

  const savedCount = VAULT_SLOT_META.reduce(
    (count, meta) => count + (vaultStatus[meta.slot]?.hasKey ? 1 : 0),
    0,
  );

  const headerIndicatorState: LivingIndicatorState =
    feedback?.tone === 'error'
      ? 'error'
      : busySlot || savingRouting || savingRules || loading
        ? 'building'
        : 'idle';

  const headerIndicatorLabel =
    busySlot || savingRouting || savingRules
      ? 'Saving'
      : loading
        ? 'Loading'
        : feedback?.tone === 'error'
          ? 'Issue'
          : 'Vault ready';

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { paddingTop: insets.top }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: bottomClearance },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text style={typography.display}>Control</Text>
          <LivingIndicator
            state={headerIndicatorState}
            label={headerIndicatorLabel}
          />
        </View>

        <Text style={typography.bodySecondary}>
          Keys are encrypted via device Keychain / Keystore. Routing config and
          AGENT.md rules persist locally in SQLite.
        </Text>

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

        <ExpandablePill
          label="Encrypted vault status"
          status={savedCount > 0 ? 'idle' : 'thinking'}
          meta={`${savedCount}/${VAULT_SLOT_META.length}`}
          details={[
            {
              id: 'storage',
              label: 'Key storage',
              value: Platform.OS === 'web' ? 'Memory (web)' : 'SecureStore',
            },
            {
              id: 'active',
              label: 'Active provider',
              value: PROVIDER_LABELS[routing.activeProvider],
            },
            {
              id: 'model',
              label: 'Active model',
              value: routing.activeModel || 'unset',
            },
          ]}
        />

        <SurfaceCard
          padding={spacing.md}
          header={
            <View style={styles.sectionHeaderRow}>
              <View style={styles.sectionTitleWrap}>
                <KeyRound size={16} strokeWidth={1.75} color={colors.textSecondary} />
                <Text style={typography.heading}>BYOK keys & tokens</Text>
              </View>
              <Text style={typography.meta}>{`${savedCount}/${VAULT_SLOT_META.length}`}</Text>
            </View>
          }
        >
          <View style={styles.slotList}>
            {VAULT_SLOT_META.map((meta, idx) => {
              const status = vaultStatus[meta.slot];
              const isSaved = Boolean(status?.hasKey);
              const isExpanded = expandedSlot === meta.slot;
              const isBusy = busySlot === meta.slot;
              const isLast = idx === VAULT_SLOT_META.length - 1;
              const draftValue = keyDrafts[meta.slot] ?? '';

              return (
                <Animated.View
                  key={meta.slot}
                  layout={reducedMotion ? undefined : rowLayoutTransition}
                  style={[styles.slotItem, !isLast && styles.rowBorder]}
                >
                  <Pressable
                    onPress={() => {
                      void haptics.selection();
                      setExpandedSlot(isExpanded ? null : meta.slot);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: isExpanded }}
                    accessibilityLabel={`${meta.label}, ${isSaved ? 'saved' : 'not set'}`}
                    style={({ pressed }) => [
                      styles.slotTrigger,
                      pressed && styles.pressedOpacity,
                    ]}
                  >
                    <View style={styles.slotInfo}>
                      <Text style={typography.label}>{meta.label}</Text>
                      <Text style={styles.slotDescription} numberOfLines={1}>
                        {meta.description}
                      </Text>
                    </View>

                    <View style={styles.slotRight}>
                      <View
                        style={[
                          styles.statusPill,
                          isSaved ? styles.statusPillSaved : styles.statusPillEmpty,
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusPillText,
                            isSaved
                              ? styles.statusPillTextSaved
                              : styles.statusPillTextEmpty,
                          ]}
                          numberOfLines={1}
                        >
                          {isSaved ? (status?.maskedPreview ?? 'Saved') : 'Not set'}
                        </Text>
                      </View>
                      <ChevronDown
                        size={15}
                        strokeWidth={1.75}
                        color={colors.textMuted}
                        style={
                          isExpanded ? styles.chevronExpanded : undefined
                        }
                      />
                    </View>
                  </Pressable>

                  {isExpanded ? (
                    <Animated.View
                      entering={
                        reducedMotion
                          ? undefined
                          : FadeIn.duration(motionTiming.fadeFast)
                      }
                      exiting={
                        reducedMotion
                          ? undefined
                          : FadeOut.duration(motionTiming.fadeFast)
                      }
                      style={styles.slotEditor}
                    >
                      {meta.slot === 'custom' ? (
                        <View style={styles.fieldGroup}>
                          <Text style={styles.fieldLabel}>Base URL</Text>
                          <TextInput
                            value={routing.customBaseUrl}
                            onChangeText={(text) =>
                              setRouting((prev) => ({
                                ...prev,
                                customBaseUrl: text,
                              }))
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
                          {isSaved ? 'Replace key' : 'API key / token'}
                        </Text>
                        <TextInput
                          value={draftValue}
                          onChangeText={(text) =>
                            setKeyDrafts((prev) => ({
                              ...prev,
                              [meta.slot]: text,
                            }))
                          }
                          placeholder={meta.placeholder}
                          placeholderTextColor={colors.textMuted}
                          secureTextEntry
                          autoCapitalize="none"
                          autoCorrect={false}
                          spellCheck={false}
                          textContentType="password"
                          style={[styles.input, styles.monoInput]}
                        />
                      </View>

                      <View style={styles.editorActions}>
                        <SpringButton
                          label="Save"
                          variant="primary"
                          size="sm"
                          loading={isBusy}
                          disabled={
                            isBusy ||
                            (meta.slot === 'custom'
                              ? !draftValue.trim() && !routing.customBaseUrl.trim()
                              : !draftValue.trim())
                          }
                          onPress={() => {
                            void handleSaveSecret(meta.slot, meta.label);
                          }}
                        />
                        <SpringButton
                          label="Clear"
                          variant="danger"
                          size="sm"
                          disabled={isBusy || !isSaved}
                          icon={
                            <Trash2
                              size={13}
                              strokeWidth={1.75}
                              color={colors.statusError}
                            />
                          }
                          onPress={() => {
                            void handleClearSecret(meta.slot, meta.label);
                          }}
                        />
                      </View>
                    </Animated.View>
                  ) : null}
                </Animated.View>
              );
            })}
          </View>
        </SurfaceCard>

        <SurfaceCard
          header={<Text style={typography.heading}>Active & fallback model</Text>}
        >
          <View style={styles.formStack}>
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Active provider</Text>
              <View style={styles.chipWrap}>
                {PROVIDER_IDS.map((providerId) => {
                  const selected = routing.activeProvider === providerId;
                  return (
                    <SpringButton
                      key={providerId}
                      label={PROVIDER_LABELS[providerId]}
                      size="sm"
                      variant={selected ? 'primary' : 'secondary'}
                      haptic="selection"
                      onPress={() =>
                        setRouting((prev) => ({
                          ...prev,
                          activeProvider: providerId,
                        }))
                      }
                    />
                  );
                })}
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Active model ID</Text>
              <TextInput
                value={routing.activeModel}
                onChangeText={(text) =>
                  setRouting((prev) => ({ ...prev, activeModel: text }))
                }
                placeholder="anthropic/claude-sonnet-4"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.input, styles.monoInput]}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Fallback provider</Text>
              <View style={styles.chipWrap}>
                <SpringButton
                  label="None"
                  size="sm"
                  variant={routing.fallbackProvider === null ? 'primary' : 'secondary'}
                  haptic="selection"
                  onPress={() =>
                    setRouting((prev) => ({
                      ...prev,
                      fallbackProvider: null,
                    }))
                  }
                />
                {PROVIDER_IDS.map((providerId) => {
                  const selected = routing.fallbackProvider === providerId;
                  return (
                    <SpringButton
                      key={providerId}
                      label={PROVIDER_LABELS[providerId]}
                      size="sm"
                      variant={selected ? 'primary' : 'secondary'}
                      haptic="selection"
                      onPress={() =>
                        setRouting((prev) => ({
                          ...prev,
                          fallbackProvider: providerId,
                        }))
                      }
                    />
                  );
                })}
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Fallback model ID</Text>
              <TextInput
                value={routing.fallbackModel}
                onChangeText={(text) =>
                  setRouting((prev) => ({ ...prev, fallbackModel: text }))
                }
                placeholder="gemini-2.5-pro"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.input, styles.monoInput]}
              />
            </View>

            <SpringButton
              label="Save routing"
              variant="primary"
              fullWidth
              loading={savingRouting}
              onPress={() => {
                void handleSaveRouting();
              }}
            />
          </View>
        </SurfaceCard>

        <SurfaceCard
          header={
            <View style={styles.sectionTitleStack}>
              <Text style={typography.heading}>Project rules (AGENT.md)</Text>
              <Text style={typography.caption}>
                Stored on the default workspace and injected into agent prompts in
                Step 4.
              </Text>
            </View>
          }
        >
          <View style={styles.formStack}>
            <TextInput
              value={agentRules}
              onChangeText={setAgentRules}
              placeholder={'# Workspace rules\n- Prefer TypeScript strict types\n- Keep diffs minimal'}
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
              fullWidth
              loading={savingRules}
              onPress={() => {
                void handleSaveRules();
              }}
            />
          </View>
        </SurfaceCard>

        <SurfaceCard
          header={
            <View style={styles.sectionHeaderRow}>
              <View style={styles.sectionTitleWrap}>
                <Plug size={16} strokeWidth={1.75} color={colors.textSecondary} />
                <Text style={typography.heading}>MCP servers</Text>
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
          }
        >
          <View style={styles.formStack}>
            {mcpFormOpen ? (
              <View style={styles.mcpFormBox}>
                <View style={styles.fieldGroup}>
                  <Text style={styles.fieldLabel}>Server name</Text>
                  <TextInput
                    value={mcpName}
                    onChangeText={setMcpName}
                    placeholder="Vercel MCP"
                    placeholderTextColor={colors.textMuted}
                    style={styles.input}
                  />
                </View>

                <View style={styles.fieldGroup}>
                  <Text style={styles.fieldLabel}>Endpoint URL</Text>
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
                </View>

                <View style={styles.fieldGroup}>
                  <Text style={styles.fieldLabel}>Transport</Text>
                  <View style={styles.chipWrap}>
                    {(['http', 'sse'] as const).map((t) => (
                      <SpringButton
                        key={t}
                        label={t.toUpperCase()}
                        size="sm"
                        variant={mcpTransport === t ? 'primary' : 'secondary'}
                        haptic="selection"
                        onPress={() => setMcpTransport(t)}
                      />
                    ))}
                  </View>
                </View>

                <View style={styles.fieldGroup}>
                  <Text style={styles.fieldLabel}>
                    Auth header name (optional)
                  </Text>
                  <TextInput
                    value={mcpAuthHeader}
                    onChangeText={setMcpAuthHeader}
                    placeholder="Authorization"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[styles.input, styles.monoInput]}
                  />
                </View>

                <View style={styles.fieldGroup}>
                  <Text style={styles.fieldLabel}>
                    Auth token (stored in SecureStore)
                  </Text>
                  <TextInput
                    value={mcpAuthToken}
                    onChangeText={setMcpAuthToken}
                    placeholder="Optional bearer token or API key"
                    placeholderTextColor={colors.textMuted}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[styles.input, styles.monoInput]}
                  />
                </View>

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
              <Text style={typography.bodySecondary}>
                No remote MCP servers configured. Add an HTTP or SSE endpoint to
                discover external tools.
              </Text>
            ) : (
              <View style={styles.slotList}>
                {mcpServers.map((server, idx) => {
                  const isDiscovering = discoveringServerId === server.id;
                  const isLast = idx === mcpServers.length - 1;
                  return (
                    <View
                      key={server.id}
                      style={[styles.mcpServerItem, !isLast && styles.rowBorder]}
                    >
                      <View style={styles.mcpServerHeader}>
                        <View style={styles.slotInfo}>
                          <Text style={typography.label} numberOfLines={1}>
                            {server.name}
                          </Text>
                          <Text style={styles.slotDescription} numberOfLines={1}>
                            {`${server.transport.toUpperCase()} · ${server.url}`}
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.statusPill,
                            server.lastError
                              ? styles.mcpPillError
                              : typeof server.lastToolCount === 'number'
                                ? styles.statusPillSaved
                                : styles.statusPillEmpty,
                          ]}
                        >
                          <Text
                            style={[
                              styles.statusPillText,
                              server.lastError
                                ? { color: colors.statusError }
                                : typeof server.lastToolCount === 'number'
                                  ? styles.statusPillTextSaved
                                  : styles.statusPillTextEmpty,
                            ]}
                          >
                            {server.lastError
                              ? 'Error'
                              : typeof server.lastToolCount === 'number'
                                ? `${server.lastToolCount} tools`
                                : 'Untested'}
                          </Text>
                        </View>
                      </View>

                      {server.lastError ? (
                        <Text style={styles.mcpErrorText} numberOfLines={2}>
                          {server.lastError}
                        </Text>
                      ) : null}

                      <View style={styles.editorActions}>
                        <SpringButton
                          label="Discover Tools"
                          variant="secondary"
                          size="sm"
                          loading={isDiscovering}
                          onPress={() => {
                            void handleDiscoverMcp(server);
                          }}
                        />
                        <SpringButton
                          label={server.enabled ? 'Enabled' : 'Disabled'}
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
                  );
                })}
              </View>
            )}
          </View>
        </SurfaceCard>

        <SurfaceCard
          header={
            <View style={styles.sectionHeaderRow}>
              <View style={styles.sectionTitleWrap}>
                <Stethoscope
                  size={16}
                  strokeWidth={1.75}
                  color={colors.textSecondary}
                />
                <Text style={typography.heading}>Diagnostics</Text>
              </View>
              <Text style={typography.meta}>{`DB v${SCHEMA_VERSION}`}</Text>
            </View>
          }
        >
          <View style={styles.formStack}>
            <View style={styles.diagSummaryRow}>
              <Text style={styles.diagMeta}>
                {`Vault: ${savedCount}/${VAULT_SLOT_META.length} keys`}
              </Text>
              <Text style={styles.diagMeta}>
                {`MCP: ${mcpServers.filter((s) => s.enabled).length} enabled`}
              </Text>
            </View>

            <View style={styles.diagItem}>
              <SpringButton
                label={`Test ${PROVIDER_LABELS[routing.activeProvider]}`}
                variant="secondary"
                size="sm"
                fullWidth
                loading={testingProvider}
                onPress={() => {
                  void handleTestProvider();
                }}
              />
              {providerDiag ? (
                <View style={styles.diagResult}>
                  <LivingIndicator
                    state={providerDiag.ok ? 'idle' : 'error'}
                    label={providerDiag.ok ? 'Pass' : 'Failed'}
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
            </View>

            <View style={styles.diagItem}>
              <SpringButton
                label="Test GitHub token"
                variant="secondary"
                size="sm"
                fullWidth
                loading={testingGitHub}
                onPress={() => {
                  void handleTestGitHub();
                }}
              />
              {githubDiag ? (
                <View style={styles.diagResult}>
                  <LivingIndicator
                    state={githubDiag.ok ? 'idle' : 'error'}
                    label={githubDiag.ok ? 'Pass' : 'Failed'}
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
          </View>
        </SurfaceCard>

        <TraceInspector
          messages={traceMessages}
          toolCalls={traceTools}
          refreshing={refreshingTraces}
          onRefresh={() => {
            void loadTraces(defaultProjectId);
          }}
        />

        <SurfaceCard
          collapsible
          defaultExpanded={false}
          toggleAccessibilityLabel="Toggle setup guide"
          header={<Text style={typography.heading}>Setup guide</Text>}
        >
          <View style={styles.guideList}>
            <Text style={typography.caption}>
              1. OpenRouter / Gemini: generate a free-tier API key at
              openrouter.ai/keys or aistudio.google.com/apikey and save it under
              BYOK keys above.
            </Text>
            <Text style={typography.caption}>
              2. GitHub PAT: create a fine-grained token with Contents (Read &
              Write), Actions (Read), and Metadata (Read).
            </Text>
            <Text style={typography.caption}>
              3. Verify both connections using Diagnostics above, then pick a
              repository inside the Files tab.
            </Text>
          </View>
        </SurfaceCard>

        <SurfaceCard
          collapsible
          defaultExpanded={false}
          toggleAccessibilityLabel="Toggle design system tokens"
          header={<Text style={typography.heading}>Design tokens</Text>}
        >
          <View style={styles.swatchGrid}>
            {SWATCHES.map((swatch) => (
              <View key={swatch.name} style={styles.swatchItem}>
                <View
                  style={[styles.swatchDot, { backgroundColor: swatch.hex }]}
                />
                <View style={styles.swatchMeta}>
                  <Text style={typography.caption}>{swatch.name}</Text>
                  <Text style={styles.hex}>{swatch.hex}</Text>
                </View>
              </View>
            ))}
          </View>
        </SurfaceCard>

        <SurfaceCard
          collapsible
          defaultExpanded={false}
          toggleAccessibilityLabel="Toggle calibrated spring presets"
          header={<Text style={typography.heading}>Spring presets</Text>}
        >
          {SPRINGS.map(([name, cfg], idx) => (
            <View
              key={name}
              style={[
                styles.row,
                idx < SPRINGS.length - 1 && styles.rowBorder,
              ]}
            >
              <Text style={styles.presetName}>{name}</Text>
              <Text style={styles.presetSpec}>
                {`m:${cfg.mass} k:${cfg.stiffness} c:${cfg.damping}`}
              </Text>
            </View>
          ))}
        </SurfaceCard>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    paddingHorizontal: layout.screenPaddingX,
    paddingTop: spacing.xl,
    gap: spacing.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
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
    borderColor: 'rgba(52, 211, 153, 0.3)',
    backgroundColor: colors.statusSuccessSubtle,
  },
  feedbackError: {
    borderColor: 'rgba(248, 113, 113, 0.32)',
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
  sectionTitleStack: {
    gap: 2,
  },
  slotList: {
    gap: 0,
  },
  slotItem: {
    overflow: 'hidden',
  },
  slotTrigger: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
    gap: spacing.md,
  },
  pressedOpacity: {
    opacity: 0.78,
  },
  slotInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  slotDescription: {
    ...typography.caption,
    color: colors.textMuted,
  },
  slotRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  statusPill: {
    borderRadius: radii.full,
    borderWidth: layout.borderWidth,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    maxWidth: 120,
  },
  statusPillSaved: {
    borderColor: 'rgba(52, 211, 153, 0.3)',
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
  },
  statusPillTextSaved: {
    color: colors.statusSuccess,
  },
  statusPillTextEmpty: {
    color: colors.textMuted,
  },
  chevronExpanded: {
    transform: [{ rotate: '180deg' }],
  },
  slotEditor: {
    paddingBottom: spacing.md,
    paddingTop: spacing.xs,
    gap: spacing.md,
  },
  editorActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  formStack: {
    gap: spacing.md,
  },
  fieldGroup: {
    gap: spacing.xs,
  },
  fieldLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '500',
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
  },
  monoInput: {
    ...typography.codeSmall,
    color: colors.textPrimary,
  },
  rulesInput: {
    ...typography.codeSmall,
    color: colors.textPrimary,
    minHeight: 128,
    paddingTop: spacing.md,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  mcpFormBox: {
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  mcpServerItem: {
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  mcpServerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  mcpPillError: {
    borderColor: 'rgba(248, 113, 113, 0.34)',
    backgroundColor: colors.statusErrorSubtle,
  },
  mcpErrorText: {
    ...typography.caption,
    color: colors.statusError,
  },
  diagSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: colors.border,
  },
  diagMeta: {
    ...typography.codeSmall,
    color: colors.textSecondary,
  },
  diagItem: {
    gap: spacing.xs,
  },
  diagResult: {
    gap: 4,
    paddingHorizontal: spacing.xs,
  },
  diagResultText: {
    ...typography.caption,
  },
  guideList: {
    gap: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  rowBorder: {
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: colors.border,
  },
  swatchGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  swatchItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minWidth: '44%',
  },
  swatchDot: {
    width: 24,
    height: 24,
    borderRadius: radii.sm,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
  },
  swatchMeta: {
    gap: 1,
  },
  hex: {
    ...typography.codeSmall,
    fontSize: 11,
    lineHeight: 14,
    color: colors.textMuted,
  },
  presetName: {
    ...typography.codeSmall,
    color: colors.textPrimary,
  },
  presetSpec: {
    ...typography.codeSmall,
    color: colors.textMuted,
  },
});
