import React, { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { DarkTheme, Tabs, ThemeProvider, type Theme } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import {
  BottomNavBar,
  ChromeProvider,
  SpringButton,
  useChrome,
  type CallistoRouteKey,
} from '@/components';
import { initDatabase } from '@/storage';
import { colors, layout, spacing, typography } from '@/theme';

const STITCH_WEB_FONT_HREF =
  'https://fonts.googleapis.com/css2?family=Wix+Madefor+Display:wght@500;600;700&family=Instrument+Sans:wght@400;500;600&family=Spline+Sans+Mono:wght@400;500&display=swap';

const CallistoNavTheme: Theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.bg,
    card: colors.navBg,
    border: colors.border,
    text: colors.textPrimary,
    primary: colors.accent,
  },
};

function isCallistoRoute(name: string): name is CallistoRouteKey {
  return (
    name === 'index' ||
    name === 'workspace' ||
    name === 'preview' ||
    name === 'control'
  );
}

type DbStatus = 'loading' | 'ready' | 'error';

function RootTabs() {
  const { tabBarHidden } = useChrome();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: styles.scene,
        animation: 'none',
        tabBarHideOnKeyboard: true,
      }}
      tabBar={({ state, emitter, navigateToTab }) => {
        if (tabBarHidden) {
          return null;
        }
        const currentRouteName = state.routes[state.index]?.name ?? 'index';
        const activeRoute: CallistoRouteKey = isCallistoRoute(currentRouteName)
          ? currentRouteName
          : 'index';

        return (
          <BottomNavBar
            activeRoute={activeRoute}
            onSelect={(nextRoute) => {
              const target = state.routes.find((r) => r.name === nextRoute);
              if (!target) {
                return;
              }
              const event = emitter.emit({
                type: 'tabPress',
                target: target.key,
                canPreventDefault: true,
              });
              if (!event.defaultPrevented) {
                navigateToTab(target.key);
              }
            }}
          />
        );
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Canvas' }} />
      <Tabs.Screen name="workspace" options={{ title: 'Files' }} />
      <Tabs.Screen name="preview" options={{ title: 'Preview' }} />
      <Tabs.Screen name="control" options={{ title: 'Control' }} />
    </Tabs>
  );
}

export default function RootLayout() {
  const [dbStatus, setDbStatus] = useState<DbStatus>('loading');
  const [dbError, setDbError] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') {
      return;
    }
    if (!document.getElementById('callisto-stitch-fonts')) {
      const link = document.createElement('link');
      link.id = 'callisto-stitch-fonts';
      link.rel = 'stylesheet';
      link.href = STITCH_WEB_FONT_HREF;
      document.head.appendChild(link);
    }
    if (!document.getElementById('callisto-obsidian-chrome')) {
      const style = document.createElement('style');
      style.id = 'callisto-obsidian-chrome';
      style.textContent = `
        html, body, #root {
          background-color: #060608;
          color: #FFFFFF;
          color-scheme: dark;
          -webkit-font-smoothing: antialiased;
          -moz-osx-font-smoothing: grayscale;
        }
        ::selection {
          background: rgba(255, 255, 255, 0.18);
          color: #FFFFFF;
        }
        input, textarea {
          caret-color: #FFFFFF;
        }
      `;
      document.head.appendChild(style);
    }
  }, []);

  const bootDatabase = useCallback(async () => {
    setDbStatus('loading');
    setDbError(null);
    try {
      await initDatabase();
      setDbStatus('ready');
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to open local database.';
      setDbError(message);
      setDbStatus('error');
    }
  }, []);

  useEffect(() => {
    let active = true;
    initDatabase()
      .then(() => {
        if (active) {
          setDbStatus('ready');
        }
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        const message =
          error instanceof Error ? error.message : 'Unable to open local database.';
        setDbError(message);
        setDbStatus('error');
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider style={styles.root}>
        <ChromeProvider>
          <ThemeProvider value={CallistoNavTheme}>
            <StatusBar style="light" />
            {dbStatus === 'error' ? (
              <View style={styles.errorScreen}>
                <Text style={typography.title}>Storage unavailable</Text>
                <Text style={[typography.bodySecondary, styles.errorCopy]}>
                  {dbError ?? 'Unable to open local storage.'}
                </Text>
                <SpringButton
                  label="Retry"
                  variant="primary"
                  pill
                  style={styles.retryBtn}
                  onPress={() => {
                    void bootDatabase();
                  }}
                />
              </View>
            ) : dbStatus === 'loading' ? (
              <View style={styles.loadingCanvas} />
            ) : (
              <RootTabs />
            )}
          </ThemeProvider>
        </ChromeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  scene: {
    backgroundColor: colors.bg,
  },
  loadingCanvas: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  errorScreen: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: layout.screenPaddingX,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  errorCopy: {
    textAlign: 'center',
    maxWidth: 320,
    marginBottom: spacing.sm,
  },
  retryBtn: {
    alignSelf: 'center',
  },
});
