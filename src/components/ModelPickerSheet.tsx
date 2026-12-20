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
  Sparkles,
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
import { colors, layout, radii, spacing, typography } from '@/theme';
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
}

function formatUpdatedAge(updatedAt: number | null): string | null {
  if (!updatedAt) return null;
  const diffMin = Math.floor((Date.now() - updatedAt) / 60_000);
  if (diffMin < 1) return 'Updated just now';
  if (diffMin < 60) return `Updated ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Updated ${diffHr}h ago`;
  return `Cached`;
}

export function ModelPickerSheet({
  visible,
  activeProvider,
  activeModel,
  onClose,
  onSelect,
  lockProvider = false,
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
          setStatusNote('Offline · showing cached models');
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
        [
          freeCount > 0 ? `${freeCount} free` : null,
          ageLabel,
        ]
          .filter(Boolean)
          .join(' · ')
      : selectedProvider === 'custom'
        ? 'Enter any compatible model ID'
        : 'Curated models';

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
            { paddingBottom: Math.max(insets.bottom, spacing.lg) },
          ]}
        >
          <View style={styles.grabber} />

          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text style={typography.heading}>Model</Text>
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
                      size={16}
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
                <X size={18} strokeWidth={1.75} color={colors.textSecondary} />
              </Pressable>
            </View>
          </View>

          {!lockProvider ? (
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
                      styles.providerChip,
                      isSelected && styles.providerChipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.providerChipText,
                        isSelected && styles.providerChipTextActive,
                      ]}
                    >
                      {PROVIDER_SHORT_LABELS[pid]}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          {models.length > 7 ? (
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
            {filteredModels.map((item) => {
              const isSelected =
                selectedProvider === activeProvider &&
                (activeModel === item.id ||
                  (item.id === AUTO_FREE_MODEL_ID && !activeModel.trim()));
              const isAuto = item.id === AUTO_FREE_MODEL_ID;
              const ctx = formatContextLength(item.contextLength);

              return (
                <Pressable
                  key={item.id}
                  onPress={() => handleChooseModel(item.id)}
                  style={({ pressed }) => [
                    styles.modelRow,
                    isSelected && styles.modelRowActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.modelMain}>
                    <View style={styles.modelTitleLine}>
                      {isAuto ? (
                        <Sparkles
                          size={14}
                          strokeWidth={1.85}
                          color={colors.textPrimary}
                        />
                      ) : null}
                      <Text
                        style={[
                          styles.modelLabel,
                          isSelected && styles.modelLabelActive,
                        ]}
                        numberOfLines={1}
                      >
                        {item.label}
                      </Text>
                      {item.isFree && !isAuto ? (
                        <View style={styles.freeBadge}>
                          <Text style={styles.freeBadgeText}>Free</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.modelSub} numberOfLines={1}>
                      {item.description ??
                        [item.id, ctx ? `${ctx} ctx` : null]
                          .filter(Boolean)
                          .join(' · ')}
                    </Text>
                  </View>

                  {isSelected ? (
                    <Check
                      size={17}
                      strokeWidth={2.2}
                      color={colors.textPrimary}
                    />
                  ) : null}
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
                    size={15}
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
                        : 'Enter exact model ID'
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
    backgroundColor: 'rgba(0, 0, 0, 0.62)',
  },
  backdropTouch: {
    flex: 1,
  },
  sheet: {
    maxHeight: '78%',
    backgroundColor: '#111114',
    borderTopLeftRadius: radii.xl + 4,
    borderTopRightRadius: radii.xl + 4,
    borderTopWidth: layout.borderWidth,
    borderLeftWidth: layout.borderWidth,
    borderRightWidth: layout.borderWidth,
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
    marginBottom: spacing.xs,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  subtitle: {
    ...typography.caption,
    color: colors.textMuted,
    includeFontPadding: false,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
  },
  pressed: {
    opacity: 0.72,
  },
  providerRow: {
    gap: spacing.xs,
    paddingVertical: 2,
  },
  providerChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radii.full,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
  },
  providerChipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  providerChipText: {
    ...typography.caption,
    fontWeight: '500',
    color: colors.textSecondary,
    includeFontPadding: false,
  },
  providerChipTextActive: {
    color: colors.accentInk,
    fontWeight: '600',
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 40,
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bg,
    paddingHorizontal: spacing.md,
  },
  searchInput: {
    ...typography.caption,
    fontSize: 13,
    color: colors.textPrimary,
    flex: 1,
    paddingVertical: spacing.xs,
  },
  list: {
    flexGrow: 0,
  },
  listContent: {
    gap: spacing.xs,
    paddingBottom: spacing.sm,
  },
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: 'transparent',
    backgroundColor: colors.surface,
  },
  modelRowActive: {
    backgroundColor: colors.surfaceElevated,
    borderColor: colors.borderStrong,
  },
  modelMain: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  modelTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  modelLabel: {
    ...typography.label,
    color: colors.textPrimary,
    flexShrink: 1,
    includeFontPadding: false,
  },
  modelLabelActive: {
    fontWeight: '600',
  },
  modelSub: {
    ...typography.meta,
    fontSize: 11,
    color: colors.textMuted,
    includeFontPadding: false,
  },
  freeBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radii.full,
    backgroundColor: colors.statusSuccessSubtle,
    borderWidth: layout.borderWidth,
    borderColor: 'rgba(52, 211, 153, 0.28)',
  },
  freeBadgeText: {
    fontSize: 10,
    lineHeight: 13,
    fontWeight: '600',
    color: colors.statusSuccess,
    includeFontPadding: false,
  },
  emptyHint: {
    ...typography.caption,
    color: colors.textMuted,
    textAlign: 'center',
    paddingVertical: spacing.lg,
  },
  customSection: {
    marginTop: spacing.xs,
    borderTopWidth: layout.borderWidth,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
  customToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 36,
    paddingHorizontal: spacing.xs,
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
    minHeight: 40,
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bg,
    color: colors.textPrimary,
    paddingHorizontal: spacing.md,
    fontSize: 13,
  },
});
