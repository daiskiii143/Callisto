import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  FadeIn,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { X } from 'lucide-react-native';

import { verifyGitHubToken } from '@/cloud';
import { haptics, motionTiming, pressScale, springConfig } from '@/motion';
import { AUTO_FREE_MODEL_ID, refreshProviderModels } from '@/providers';
import { projectsRepo, saveSecret, settingsRepo } from '@/storage';
import {
  colors,
  innerEdgeHighlight,
  layout,
  noFocusOutline,
  radii,
  spacing,
  typography,
} from '@/theme';
import { FlowSphereCanvas } from './FlowSphereCanvas';
import { SpringButton } from './SpringButton';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type SheetMode = 'openrouter' | 'github' | 'repo_url' | null;

export interface WelcomeConnectViewProps {
  onComplete: () => void;
  paused?: boolean;
}

function parseRepoInput(raw: string): { repoFullName: string } | null {
  const trimmed = raw.trim().replace(/\.git$/i, '').replace(/\/+$/, '');
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/github\.com\/([^/\s]+)\/([^/\s]+)/i);
  if (urlMatch?.[1] && urlMatch[2]) {
    return { repoFullName: `${urlMatch[1]}/${urlMatch[2]}` };
  }
  const slugMatch = trimmed.match(/^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/);
  if (slugMatch?.[1] && slugMatch[2]) {
    return { repoFullName: `${slugMatch[1]}/${slugMatch[2]}` };
  }
  return null;
}

function GitHubGlyph() {
  return (
    <Svg width={16} height={16} viewBox="0 0 24 24" fill={colors.textPrimary}>
      <Path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
      />
    </Svg>
  );
}

function FloatingPillButton({
  label,
  variant,
  icon,
  onPress,
}: {
  label: string;
  variant: 'primary' | 'secondary';
  icon?: React.ReactNode;
  onPress: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <AnimatedPressable
      onPress={onPress}
      onPressIn={() => {
        if (!reducedMotion) {
          scale.value = withSpring(pressScale.subtle, springConfig.snappy);
        }
        void haptics.light();
      }}
      onPressOut={() => {
        if (!reducedMotion) {
          scale.value = withSpring(1, springConfig.snappy);
        }
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[
        styles.ctaPill,
        variant === 'primary' ? styles.ctaPrimary : styles.ctaSecondary,
        variant === 'secondary' && innerEdgeHighlight,
        animStyle,
      ]}
    >
      {icon}
      <Text
        style={[
          styles.ctaText,
          variant === 'primary' ? styles.ctaTextPrimary : styles.ctaTextSecondary,
        ]}
      >
        {label}
      </Text>
    </AnimatedPressable>
  );
}

export function WelcomeConnectView({
  onComplete,
  paused = false,
}: WelcomeConnectViewProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [sheetMode, setSheetMode] = useState<SheetMode>(null);
  const [inputValue, setInputValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const openSheet = (mode: SheetMode) => {
    void haptics.selection();
    setInputValue('');
    setErrorMsg(null);
    setSheetMode(mode);
  };

  const closeSheet = () => {
    if (busy) return;
    setSheetMode(null);
    setErrorMsg(null);
  };

  const handleSubmit = async () => {
    const trimmed = inputValue.trim();
    setErrorMsg(null);

    if (sheetMode === 'openrouter') {
      if (!trimmed) {
        setErrorMsg('Paste your OpenRouter key to continue.');
        void haptics.warning();
        return;
      }
      setBusy(true);
      try {
        await saveSecret('openrouter', trimmed);
        await settingsRepo.saveModelRoutingConfig({
          activeProvider: 'openrouter',
          activeModel: AUTO_FREE_MODEL_ID,
        });
        void refreshProviderModels('openrouter', trimmed).catch(() => {});
        void haptics.success();
        setSheetMode(null);
        onComplete();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Could not save key.');
        void haptics.warning();
      } finally {
        setBusy(false);
      }
      return;
    }

    if (sheetMode === 'github') {
      if (!trimmed) {
        setErrorMsg('Paste a GitHub token to connect.');
        void haptics.warning();
        return;
      }
      setBusy(true);
      try {
        await saveSecret('github_pat', trimmed);
        await verifyGitHubToken();
        void haptics.success();
        setSheetMode(null);
        onComplete();
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Token could not be verified with GitHub.',
        );
        void haptics.warning();
      } finally {
        setBusy(false);
      }
      return;
    }

    if (sheetMode === 'repo_url') {
      if (!trimmed) {
        setSheetMode(null);
        onComplete();
        return;
      }
      const parsed = parseRepoInput(trimmed);
      if (!parsed) {
        setErrorMsg('Enter owner/repo or a github.com repository URL.');
        void haptics.warning();
        return;
      }
      setBusy(true);
      try {
        const proj = await projectsRepo.getOrCreateDefaultProject();
        await projectsRepo.updateProject(proj.id, {
          repoFullName: parsed.repoFullName,
        });
        void haptics.success();
        setSheetMode(null);
        onComplete();
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Could not save repository.',
        );
        void haptics.warning();
      } finally {
        setBusy(false);
      }
    }
  };

  const sheetTitle =
    sheetMode === 'openrouter'
      ? 'Continue with OpenRouter'
      : sheetMode === 'github'
        ? 'Connect GitHub'
        : 'Repo URL';

  const sheetHint =
    sheetMode === 'openrouter'
      ? 'Stored privately in your device vault. Starts on Auto Free models.'
      : sheetMode === 'github'
        ? 'Personal access token with repo access to browse and push patches.'
        : 'Enter owner/repo or a GitHub URL to jump right into Command Canvas.';

  const sheetPlaceholder =
    sheetMode === 'openrouter'
      ? 'sk-or-v1-...'
      : sheetMode === 'github'
        ? 'ghp_... or github_pat_...'
        : 'owner/repo or https://github.com/owner/repo';

  return (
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
        {/* Top Wordmark */}
        <Animated.View
          entering={reducedMotion ? undefined : FadeIn.duration(motionTiming.fadeNormal)}
          style={styles.header}
        >
          <Text style={styles.wordmark}>Callisto</Text>
          <Text style={styles.subtitle}>AI coding & cloud-build partner</Text>
        </Animated.View>

        {/* Center 4D Orbital Particle Sphere */}
        <View style={styles.stage} accessibilityLabel="Kinetic particle sphere">
          <FlowSphereCanvas size={288} paused={paused} />
        </View>

        {/* Floating Borderless CTAs */}
        <View style={styles.actions}>
          <FloatingPillButton
            label="Continue with OpenRouter"
            variant="primary"
            onPress={() => openSheet('openrouter')}
          />

          <FloatingPillButton
            label="Connect GitHub"
            variant="secondary"
            icon={<GitHubGlyph />}
            onPress={() => openSheet('github')}
          />

          <Pressable
            onPress={() => openSheet('repo_url')}
            accessibilityRole="button"
            accessibilityLabel="Enter Repo URL"
            style={({ pressed }) => [styles.repoUrlBtn, pressed && styles.pressed]}
          >
            <Text style={styles.repoUrlText}>Repo URL</Text>
          </Pressable>
        </View>
      </View>

      {/* Obsidian Connect Modal */}
      <Modal
        visible={sheetMode !== null}
        transparent
        animationType="slide"
        onRequestClose={closeSheet}
        statusBarTranslucent
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <Pressable
            style={styles.modalDismiss}
            onPress={closeSheet}
            accessibilityLabel="Close dialog"
          />
          <View
            style={[
              styles.sheet,
              innerEdgeHighlight,
              { paddingBottom: Math.max(insets.bottom, spacing.xl) },
            ]}
          >
            <View style={styles.grabber} />
            <View style={styles.sheetHeader}>
              <Text style={typography.titleMd}>{sheetTitle}</Text>
              <Pressable
                onPress={closeSheet}
                hitSlop={10}
                accessibilityLabel="Close"
                style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
              >
                <X size={16} strokeWidth={1.8} color={colors.textSecondary} />
              </Pressable>
            </View>
            <Text style={typography.bodySecondary}>{sheetHint}</Text>

            <TextInput
              value={inputValue}
              onChangeText={(text) => {
                setInputValue(text);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder={sheetPlaceholder}
              placeholderTextColor={colors.textMuted}
              secureTextEntry={sheetMode === 'openrouter' || sheetMode === 'github'}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={() => {
                void handleSubmit();
              }}
              style={styles.sheetInput}
            />

            {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

            <View style={styles.sheetActions}>
              {sheetMode === 'repo_url' ? (
                <SpringButton
                  label="Open Canvas"
                  variant="secondary"
                  pill
                  disabled={busy}
                  onPress={() => {
                    setSheetMode(null);
                    onComplete();
                  }}
                  style={styles.sheetActionBtn}
                />
              ) : (
                <SpringButton
                  label="Skip for now"
                  variant="ghost"
                  pill
                  disabled={busy}
                  onPress={() => {
                    setSheetMode(null);
                    onComplete();
                  }}
                  style={styles.sheetActionBtn}
                />
              )}
              <SpringButton
                label={sheetMode === 'repo_url' ? 'Save & Continue' : 'Connect'}
                variant="primary"
                pill
                loading={busy}
                onPress={() => {
                  void handleSubmit();
                }}
                style={styles.sheetActionBtn}
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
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
    justifyContent: 'space-between',
    paddingHorizontal: spacing.page,
  },
  header: {
    gap: spacing.xs,
    paddingTop: spacing.xs,
  },
  wordmark: {
    ...typography.display,
    color: colors.textPrimary,
    includeFontPadding: false,
  },
  subtitle: {
    ...typography.bodySecondary,
    color: colors.textSecondary,
  },
  stage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.sm,
  },
  actions: {
    gap: spacing.sm,
    paddingBottom: spacing.xs,
  },
  ctaPill: {
    width: '100%',
    height: 48,
    borderRadius: radii.full,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  ctaPrimary: {
    backgroundColor: colors.accent,
  },
  ctaSecondary: {
    backgroundColor: colors.surfaceElevated,
    borderWidth: layout.borderWidth,
    borderColor: colors.innerHighlight,
  },
  ctaText: {
    ...typography.labelLg,
    includeFontPadding: false,
  },
  ctaTextPrimary: {
    color: colors.accentInk,
  },
  ctaTextSecondary: {
    color: colors.textPrimary,
  },
  repoUrlBtn: {
    width: '100%',
    minHeight: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xs,
  },
  repoUrlText: {
    ...typography.label,
    color: colors.textSecondary,
  },
  pressed: {
    opacity: 0.72,
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.68)',
  },
  modalDismiss: {
    flex: 1,
  },
  sheet: {
    width: '100%',
    maxWidth: 448,
    alignSelf: 'center',
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    borderTopWidth: layout.borderWidth,
    borderLeftWidth: layout.borderWidth,
    borderRightWidth: layout.borderWidth,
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
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
  },
  sheetInput: {
    ...typography.codeSmall,
    color: colors.textPrimary,
    backgroundColor: colors.bg,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    minHeight: 48,
    paddingHorizontal: spacing.md,
    ...noFocusOutline,
  },
  errorText: {
    ...typography.caption,
    color: colors.statusError,
  },
  sheetActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
  sheetActionBtn: {
    flex: 1,
  },
});
