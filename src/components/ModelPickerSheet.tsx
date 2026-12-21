import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Check,
  ChevronDown,
  RefreshCw,
  Search,
  X,
} from 'lucide-react-native';

import { haptics } from '@/motion';
import {
  AUTO_FREE_MODEL_ID,
  formatContextLength,
  getCachedModels,
  refreshProviderModels,
  type ModelOption,
} from '@/providers';
import {
  PROVIDER_IDS,
  getSecret,
  type ProviderId,
} from '@/storage';
import { colors, layout, noFocusOutline, radii, spacing, typography } from '@/theme';
import { SpringButton } from './SpringButton';

export const PROVIDER_SHORT_LABELS: Record<ProviderId, string> = {
  openrouter: 'OpenRouter',
  gemini: 'Gemini',
  groq: 'Groq',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  custom: 'Custom',
};

export interface ModelPickerSheetProps {
  visible: boolean;
  activeProvider: ProviderId;
  activeModel: string;
  onClose: () => void;
  onSelect: (provider: ProviderId, modelId: string) => void;
  /** Optionally restrict switcher to the currently selected provider. */
  lockProvider?: boolean;
  /** When true, highlights the prompt-training warning for connected private repos. */
  isPrivateRepo?: boolean;
}

function formatUpdatedAge(updatedAt: number | null): string | null {
  if (!updatedAt) return null;
  const diffMin = Math.floor((Date.now() - updatedAt) / 60_000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return 'cached';
}

function getVendorLabel(model: ModelOption): string | null {
  if (model.description) {
    return model.description;
  }
  const slash = model.id.indexOf('/');
  const vendor = slash > 0 ? model.id.slice(0, slash) : null;
  const ctx = formatContextLength(model.contextLength);
  if (vendor && ctx) return `${vendor} · ${ctx}`;
  if (vendor) return vendor;
  if (ctx) return ctx;
  return null;
}

export function ModelPickerSheet({
  visible,
  activeProvider,
  activeModel,
  onClose,
  onSelect,
  lockProvider = false,
  isPrivateRepo = false,
}: ModelPickerSheetProps) {
  const insets = useSafeAreaInsets();
  const [selectedProvider, setSelectedProvider] = useState<ProviderId>(activeProvider);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [customExpanded, setCustomExpanded] = useState(false);
  const [customModelDraft, setCustomModelDraft] = useState('');

  useEffect(() => {
    if (visible) {
      setSelectedProvider(activeProvider);
      setSearchQuery('');
      setCustomExpanded(activeProvider === 'custom');
      setCustomModelDraft(activeProvider === 'custom' ? activeModel : '');
      setStatusNote(null);
    }
  }, [visible, activeProvider, activeModel]);

  const loadModelsForProvider = useCallback(
    async (provider: ProviderId, forceRefresh = false) => {
      setStatusNote(null);
      const cached = await getCachedModels(provider);
      setModels(cached.models);
      setUpdatedAt(cached.updatedAt);

      if (provider !== 'openrouter') {
        return;
      }

      const needsAutoFetch =
        forceRefresh ||
        cached.updatedAt === null ||
        Date.now() - cached.updatedAt > 6 * 60 * 60 * 1000;

      if (!needsAutoFetch) {
        return;
      }

      setRefreshing(true);
      try {
        const key = await getSecret('openrouter').catch(() => null);
        const result = await refreshProviderModels('openrouter', key);
        setModels(result.models);
        setUpdatedAt(result.updatedAt);
        if (result.fromCache && result.error) {
          setStatusNote('Offline · cached list');
        }
      } finally {
        setRefreshing(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!visible) return;
    void loadModelsForProvider(selectedProvider, false);
  }, [visible, selectedProvider, loadModelsForProvider]);

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return models;
    return models.filter(
      (m) =>
        m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q),
    );
  }, [models, searchQuery]);

  const freeCount = useMemo(
    () => models.filter((m) => m.id !== AUTO_FREE_MODEL_ID && m.isFree).length,
    [models],
  );

  const handleChooseModel = (modelId: string) => {
    void haptics.selection();
    onSelect(selectedProvider, modelId);
    onClose();
  };

  const handleApplyCustom = () => {
    const trimmed = customModelDraft.trim();
    if (!trimmed) return;
    void haptics.selection();
    onSelect(selectedProvider, trimmed);
    onClose();
  };

  const ageLabel = formatUpdatedAge(updatedAt);
  const subtitleText =
    selectedProvider === 'openrouter'
      ? statusNote ??
        [freeCount > 0 ? `${freeCount} free` : null, ageLabel]
          .filter(Boolean)
          .join(' · ')
      : selectedProvider === 'custom'
        ? 'Compatible endpoint'
        : null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable
          style={styles.backdropTouch}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close model picker"
        />
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, spacing.xl) },
          ]}
        >
          <View style={styles.grabber} />

          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text style={styles.title}>Model</Text>
              {subtitleText ? (
                <Text style={styles.subtitle} numberOfLines={1}>
                  {subtitleText}
                </Text>
              ) : null}
            </View>

            <View style={styles.headerActions}>
              {selectedProvider === 'openrouter' ? (
                <Pressable
                  onPress={() => {
                    void haptics.light();
                    void loadModelsForProvider('openrouter', true);
                  }}
                  disabled={refreshing}
                  accessibilityRole="button"
                  accessibilityLabel="Refresh free models"
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.iconButton,
                    pressed && styles.pressed,
                  ]}
                >
                  {refreshing ? (
                    <ActivityIndicator size="small" color={colors.textSecondary} />
                  ) : (
                    <RefreshCw
                      size={15}
                      strokeWidth={1.75}
                      color={colors.textSecondary}
                    />
                  )}
                </Pressable>
              ) : null}

              <Pressable
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="Close"
                hitSlop={8}
                style={({ pressed }) => [
                  styles.iconButton,
                  pressed && styles.pressed,
                ]}
              >
                <X size={17} strokeWidth={1.75} color={colors.textSecondary} />
              </Pressable>
            </View>
          </View>

          {!lockProvider ? (
            <View style={styles.providerStrip}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.providerRow}
              >
                {PROVIDER_IDS.map((pid) => {
                  const isSelected = selectedProvider === pid;
                  return (
                    <Pressable
                      key={pid}
                      onPress={() => {
                        void haptics.selection();
                        setSelectedProvider(pid);
                        setSearchQuery('');
                        setCustomExpanded(pid === 'custom');
                      }}
                      style={[
                        styles.providerTab,
                        isSelected && styles.providerTabActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.providerTabText,
                          isSelected && styles.providerTabTextActive,
                        ]}
                        numberOfLines={1}
                      >
                        {PROVIDER_SHORT_LABELS[pid]}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          ) : null}

          {models.length > 8 ? (
            <View style={styles.searchWrap}>
              <Search size={14} strokeWidth={1.75} color={colors.textMuted} />
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder="Search models..."
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.searchInput}
              />
              {searchQuery ? (
                <Pressable onPress={() => setSearchQuery('')} hitSlop={8}>
                  <X size={14} strokeWidth={1.75} color={colors.textMuted} />
                </Pressable>
              ) : null}
            </View>
          ) : null}

          <ScrollView
            style={styles.list}
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {isPrivateRepo && selectedProvider === 'openrouter' ? (
              <View style={styles.privateRepoBanner}>
                <Text style={styles.privateRepoBannerText}>
                  Private repo connected. Prompts may be used for training on free OpenRouter models.
                </Text>
              </View>
            ) : null}
            {filteredModels.map((item, idx) => {
              const isSelected =
                selectedProvider === activeProvider &&
                (activeModel === item.id ||
                  (item.id === AUTO_FREE_MODEL_ID && !activeModel.trim()));
              const isLast = idx === filteredModels.length - 1;
              const subText = getVendorLabel(item);
              const showTrainingNotice =
                item.provider === 'openrouter' &&
                Boolean(item.isFree) &&
                item.allowsTraining !== false;

              return (
                <Pressable
                  key={item.id}
                  onPress={() => handleChooseModel(item.id)}
                  style={({ pressed }) => [
                    styles.modelRow,
                    !isLast && styles.modelRowDivider,
                    isSelected && styles.modelRowActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.modelMain}>
                    <Text
                      style={[
                        styles.modelLabel,
                        isSelected && styles.modelLabelActive,
                      ]}
                      numberOfLines={1}
                    >
                      {item.label}
                    </Text>
                    {subText ? (
                      <Text style={styles.modelSub} numberOfLines={1}>
                        {subText}
                      </Text>
                    ) : null}
                    {showTrainingNotice ? (
                      <Text style={styles.trainingLabel} numberOfLines={1}>
                        Prompts may be used for training
                      </Text>
                    ) : null}
                  </View>

                  <View style={styles.checkSlot}>
                    {isSelected ? (
                      <Check
                        size={16}
                        strokeWidth={2.2}
                        color={colors.textPrimary}
                      />
                    ) : null}
                  </View>
                </Pressable>
              );
            })}

            {selectedProvider !== 'custom' && filteredModels.length === 0 ? (
              <Text style={styles.emptyHint}>No matching models.</Text>
            ) : null}

            <View style={styles.customSection}>
              {selectedProvider !== 'custom' ? (
                <Pressable
                  onPress={() => {
                    void haptics.selection();
                    setCustomExpanded((prev) => !prev);
                  }}
                  style={styles.customToggle}
                >
                  <Text style={styles.customToggleText}>Custom model ID</Text>
                  <ChevronDown
                    size={14}
                    strokeWidth={1.75}
                    color={colors.textMuted}
                    style={customExpanded ? styles.chevronOpen : undefined}
                  />
                </Pressable>
              ) : null}

              {customExpanded || selectedProvider === 'custom' ? (
                <View style={styles.customForm}>
                  <TextInput
                    value={customModelDraft}
                    onChangeText={setCustomModelDraft}
                    placeholder={
                      selectedProvider === 'openrouter'
                        ? 'vendor/model-name:free'
                        : 'Enter model ID'
                    }
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.customInput}
                  />
                  <SpringButton
                    label="Use"
                    variant="primary"
                    size="sm"
                    disabled={!customModelDraft.trim()}
                    onPress={handleApplyCustom}
                  />
                </View>
              ) : null}
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.58)',
  },
  backdropTouch: {
    flex: 1,
  },
  sheet: {
    width: '100%',
    maxWidth: 448,
    alignSelf: 'center',
    maxHeight: '76%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    paddingTop: spacing.sm + 2,
  },
  grabber: {
    width: 34,
    height: 4,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    alignSelf: 'center',
    marginBottom: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '600',
    letterSpacing: -0.3,
    color: colors.textPrimary,
    includeFontPadding: false,
  },
  subtitle: {
    ...typography.caption,
    fontSize: 12,
    lineHeight: 16,
    color: colors.textMuted,
    includeFontPadding: false,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  iconButton: {
    width: 34,
    height: 34,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  pressed: {
    opacity: 0.65,
  },
  providerStrip: {
    flexShrink: 0,
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
    marginBottom: spacing.md,
  },
  providerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    gap: 0,
  },
  providerTab: {
    minHeight: 40,
    paddingHorizontal: spacing.sm - 1,
    justifyContent: 'center',
    alignItems: 'center',
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  providerTabActive: {
    borderBottomColor: colors.textPrimary,
  },
  providerTabText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    color: colors.textMuted,
    includeFontPadding: false,
  },
  providerTabTextActive: {
    color: colors.textPrimary,
    fontWeight: '600',
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 42,
    marginHorizontal: spacing.xl,
    marginBottom: spacing.md,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    paddingHorizontal: spacing.md + 2,
  },
  searchInput: {
    ...typography.bodySecondary,
    color: colors.textPrimary,
    flex: 1,
    paddingVertical: spacing.xs,
    ...noFocusOutline,
  },
  list: {
    flexShrink: 1,
  },
  listContent: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
  },
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    minHeight: 58,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    borderRadius: radii.md,
  },
  modelRowDivider: {
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.05)',
  },
  modelRowActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  modelMain: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  modelLabel: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '500',
    color: colors.textPrimary,
    includeFontPadding: false,
  },
  modelLabelActive: {
    fontWeight: '600',
  },
  modelSub: {
    fontSize: 12,
    lineHeight: 16,
    color: colors.textMuted,
    includeFontPadding: false,
  },
  trainingLabel: {
    fontSize: 11,
    lineHeight: 14,
    color: colors.statusWarning,
    includeFontPadding: false,
  },
  privateRepoBanner: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: 'rgba(245, 158, 11, 0.32)',
    backgroundColor: 'rgba(245, 158, 11, 0.08)',
  },
  privateRepoBannerText: {
    fontSize: 12,
    lineHeight: 16,
    color: colors.statusWarning,
    includeFontPadding: false,
  },
  checkSlot: {
    width: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyHint: {
    ...typography.caption,
    color: colors.textMuted,
    textAlign: 'center',
    paddingVertical: spacing.xl,
  },
  customSection: {
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
  customToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 38,
  },
  customToggleText: {
    ...typography.caption,
    color: colors.textMuted,
    fontWeight: '500',
  },
  chevronOpen: {
    transform: [{ rotate: '180deg' }],
  },
  customForm: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  customInput: {
    flex: 1,
    minHeight: 42,
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bg,
    color: colors.textPrimary,
    paddingHorizontal: spacing.md,
    fontSize: 13,
    ...noFocusOutline,
  },
});
