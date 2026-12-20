import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { DarkTheme, Tabs, ThemeProvider, type Theme } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { BottomNavBar, SpringButton, type CallistoRouteKey } from '@/components';
import { initDatabase } from '@/storage';
import { colors, layout, spacing, typography } from '@/theme';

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

export default function RootLayout() {
  const [dbStatus, setDbStatus] = useState<DbStatus>('loading');
  const [dbError, setDbError] = useState<string | null>(null);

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
                onPress={() => {
                  void bootDatabase();
                }}
              />
            </View>
          ) : dbStatus === 'loading' ? (
            <View style={styles.loadingCanvas} />
          ) : (
            <Tabs
              screenOptions={{
                headerShown: false,
                sceneStyle: styles.scene,
                animation: 'none',
                tabBarHideOnKeyboard: true,
              }}
              tabBar={({ state, emitter, navigateToTab }) => {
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
          )}
        </ThemeProvider>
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
});
