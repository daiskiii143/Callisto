import React, { useCallback, useRef, useState } from 'react';
import {
  Linking,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import {
  ArrowLeft,
  ExternalLink,
  Monitor,
  RotateCw,
  Smartphone,
  X,
} from 'lucide-react-native';

import { SpringButton, SurfaceCard } from '@/components';
import {
  LivingIndicator,
  haptics,
  springConfig,
  type LivingIndicatorState,
} from '@/motion';
import { projectsRepo, type ProjectRecord } from '@/storage';
import { colors, layout, noFocusOutline, radii, spacing, typography } from '@/theme';

type ViewportMode = 'mobile' | 'desktop';

function normalizePreviewUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export default function PreviewScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const reducedMotion = useReducedMotion();
  const webViewRef = useRef<WebView<object>>(null);

  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [activeUrl, setActiveUrl] = useState<string | null>(null);
  const [viewportMode, setViewportMode] = useState<ViewportMode>('mobile');
  const [webLoading, setWebLoading] = useState(false);
  const [webError, setWebError] = useState<string | null>(null);
  const [urlError, setUrlError] = useState<string | null>(null);

  const frameScale = useSharedValue(1);
  const framePadding = useSharedValue(0);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      projectsRepo
        .getOrCreateDefaultProject()
        .then((proj) => {
          if (!alive) return;
          setProject(proj);
          if (proj.previewUrl) {
            setUrlInput(proj.previewUrl);
            setActiveUrl(proj.previewUrl);
          }
        })
        .catch(() => {
          // Leave existing state intact.
        });
      return () => {
        alive = false;
      };
    }, []),
  );

  const switchViewport = (mode: ViewportMode) => {
    setViewportMode(mode);
    void haptics.selection();
    const targetPadding = mode === 'desktop' ? 0 : spacing.sm;
    const targetScale = mode === 'desktop' ? 1 : 0.99;
    framePadding.value = reducedMotion
      ? targetPadding
      : withSpring(targetPadding, springConfig.snappy);
    frameScale.value = reducedMotion
      ? targetScale
      : withSpring(targetScale, springConfig.snappy);
  };

  const frameAnimStyle = useAnimatedStyle(() => ({
    paddingHorizontal: framePadding.value,
    transform: [{ scale: frameScale.value }],
  }));

  const handleLoadUrl = async () => {
    const normalized = normalizePreviewUrl(urlInput);
    if (!normalized) {
      setUrlError('Enter a valid http:// or https:// URL.');
      void haptics.warning();
      return;
    }

    setUrlError(null);
    setWebError(null);
    setUrlInput(normalized);
    setActiveUrl(normalized);
    void haptics.light();

    try {
      const targetProject =
        project ?? (await projectsRepo.getOrCreateDefaultProject());
      const updated = await projectsRepo.updateProject(targetProject.id, {
        previewUrl: normalized,
      });
      if (updated) {
        setProject(updated);
      }
    } catch {
      // Non-fatal: preview still renders even if persistence fails.
    }
  };

  const handleClearUrl = async () => {
    setUrlInput('');
    setActiveUrl(null);
    setWebError(null);
    setUrlError(null);
    void haptics.selection();
    if (project) {
      await projectsRepo
        .updateProject(project.id, { previewUrl: null })
        .catch(() => {});
    }
  };

  const handleOpenExternal = () => {
    if (!activeUrl) return;
    void haptics.light();
    void Linking.openURL(activeUrl).catch(() => {
      setUrlError('Could not open URL in external browser.');
    });
  };

  const indicatorState: LivingIndicatorState = webError
    ? 'error'
    : webLoading
      ? 'building'
      : 'idle';
  const indicatorLabel = webError
    ? 'Load error'
    : webLoading
      ? 'Loading'
      : activeUrl
        ? 'Live'
        : 'Standby';

  return (
    <View
      style={[
        styles.screen,
        { paddingTop: insets.top, paddingBottom: spacing.md },
      ]}
    >
      <View style={styles.inner}>
        <View style={styles.header}>
          <Text style={typography.headline}>Preview</Text>
          <LivingIndicator state={indicatorState} label={indicatorLabel} />
        </View>

        <View style={styles.urlBarRow}>
        <TextInput
          value={urlInput}
          onChangeText={(text) => {
            setUrlInput(text);
            if (urlError) setUrlError(null);
          }}
          onSubmitEditing={() => {
            void handleLoadUrl();
          }}
          placeholder="https://your-preview.vercel.app"
          placeholderTextColor={colors.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="go"
          style={styles.urlInput}
        />
        {urlInput ? (
          <SpringButton
            variant="ghost"
            size="sm"
            accessibilityLabel="Clear preview URL"
            icon={<X size={15} strokeWidth={1.75} color={colors.textMuted} />}
            onPress={() => {
              void handleClearUrl();
            }}
            style={styles.iconBtn}
          />
        ) : null}
        <SpringButton
          label="Go"
          variant="primary"
          size="sm"
          pill
          onPress={() => {
            void handleLoadUrl();
          }}
        />
      </View>

      {urlError ? <Text style={styles.urlError}>{urlError}</Text> : null}

      <View style={styles.toolbar}>
        <View style={styles.modeGroup}>
          <SpringButton
            label="Mobile"
            size="sm"
            pill
            variant={viewportMode === 'mobile' ? 'primary' : 'secondary'}
            haptic="selection"
            icon={
              <Smartphone
                size={13}
                strokeWidth={1.75}
                color={
                  viewportMode === 'mobile' ? colors.accentInk : colors.textPrimary
                }
              />
            }
            onPress={() => switchViewport('mobile')}
          />
          <SpringButton
            label="Desktop"
            size="sm"
            pill
            variant={viewportMode === 'desktop' ? 'primary' : 'secondary'}
            haptic="selection"
            icon={
              <Monitor
                size={13}
                strokeWidth={1.75}
                color={
                  viewportMode === 'desktop' ? colors.accentInk : colors.textPrimary
                }
              />
            }
            onPress={() => switchViewport('desktop')}
          />
        </View>

        <View style={styles.toolActions}>
          <SpringButton
            variant="secondary"
            size="sm"
            disabled={!activeUrl}
            accessibilityLabel="Reload preview"
            icon={<RotateCw size={14} strokeWidth={1.75} color={colors.textPrimary} />}
            onPress={() => {
              setWebError(null);
              webViewRef.current?.reload();
            }}
            style={styles.iconBtn}
          />
          <SpringButton
            variant="secondary"
            size="sm"
            disabled={!activeUrl}
            accessibilityLabel="Open preview in browser"
            icon={<ExternalLink size={14} strokeWidth={1.75} color={colors.textPrimary} />}
            onPress={handleOpenExternal}
            style={styles.iconBtn}
          />
        </View>
      </View>

      <Animated.View style={[styles.viewportOuter, frameAnimStyle]}>
        {!activeUrl ? (
          <SurfaceCard style={styles.emptyFrame} padding={spacing.md}>
            <View style={styles.emptyViewport}>
              <Smartphone size={26} strokeWidth={1.5} color={colors.textMuted} />
              <Text style={styles.emptyTitle}>No preview yet</Text>
              <Text style={styles.emptyCopy}>
                Paste a URL above to preview it live.
              </Text>
              <SpringButton
                label="Back to Canvas"
                variant="secondary"
                size="sm"
                style={styles.centerButton}
                icon={<ArrowLeft size={14} strokeWidth={1.75} color={colors.textPrimary} />}
                onPress={() => router.navigate('/')}
              />
            </View>
          </SurfaceCard>
        ) : webError ? (
          <SurfaceCard style={styles.emptyFrame}>
            <View style={styles.emptyViewport}>
              <Text style={styles.emptyTitle}>Preview failed to load</Text>
              <Text style={styles.emptyCopy}>{webError}</Text>
              <View style={styles.errorActions}>
                <SpringButton
                  label="Retry"
                  variant="primary"
                  size="sm"
                  onPress={() => {
                    setWebError(null);
                    webViewRef.current?.reload();
                  }}
                />
                <SpringButton
                  label="Open browser"
                  variant="secondary"
                  size="sm"
                  onPress={handleOpenExternal}
                />
              </View>
            </View>
          </SurfaceCard>
        ) : Platform.OS === 'web' ? (
          <SurfaceCard style={styles.emptyFrame}>
            <View style={styles.emptyViewport}>
              <Text style={styles.emptyTitle}>Web preview mode</Text>
              <Text style={styles.emptyCopy}>
                Open the live URL directly in a browser tab when running on web.
              </Text>
              <SpringButton
                label="Open live URL"
                variant="primary"
                size="sm"
                onPress={handleOpenExternal}
              />
            </View>
          </SurfaceCard>
        ) : (
          <View style={styles.webFrame}>
            <WebView<object>
              key={`${activeUrl}_${viewportMode}`}
              ref={webViewRef}
              source={{ uri: activeUrl }}
              style={styles.webView}
              startInLoadingState={false}
              javaScriptEnabled
              domStorageEnabled
              userAgent={
                viewportMode === 'desktop'
                  ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
                  : undefined
              }
              scalesPageToFit={viewportMode === 'desktop'}
              onLoadStart={() => {
                setWebLoading(true);
                setWebError(null);
              }}
              onLoadEnd={() => {
                setWebLoading(false);
              }}
              onError={(event) => {
                setWebLoading(false);
                setWebError(
                  event.nativeEvent.description || 'Network error loading preview.',
                );
              }}
            />
          </View>
        )}
      </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: spacing.page,
    paddingTop: spacing.xl,
  },
  inner: {
    flex: 1,
    width: '100%',
    maxWidth: 448,
    alignSelf: 'center',
    gap: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  urlBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderRadius: radii.full,
    borderWidth: layout.borderWidth,
    borderColor: colors.innerHighlight,
    backgroundColor: colors.surface,
    padding: spacing.xs,
    paddingLeft: spacing.lg,
  },
  urlInput: {
    ...typography.codeSmall,
    color: colors.textPrimary,
    flex: 1,
    minHeight: 36,
    paddingVertical: 0,
    ...noFocusOutline,
  },
  urlError: {
    ...typography.caption,
    color: colors.statusError,
    marginTop: -spacing.xs,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  modeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  toolActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  iconBtn: {
    width: 36,
    paddingHorizontal: 0,
  },
  viewportOuter: {
    flex: 1,
  },
  webFrame: {
    flex: 1,
    borderRadius: radii.lg,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  webView: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  emptyFrame: {
    flex: 1,
    borderRadius: radii.lg,
    justifyContent: 'center',
  },
  emptyViewport: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    gap: spacing.md,
  },
  emptyTitle: {
    ...typography.heading,
    textAlign: 'center',
  },
  emptyCopy: {
    ...typography.bodySecondary,
    textAlign: 'center',
    maxWidth: 280,
  },
  centerButton: {
    alignSelf: 'center',
  },
  errorActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
});
