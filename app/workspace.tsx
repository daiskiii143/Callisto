import React, { useCallback, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowUpRight,
  FileCode2,
  FolderGit2,
  GitBranch,
  RefreshCw,
  Search,
  X,
} from 'lucide-react-native';

import { ExpandablePill, SpringButton, SurfaceCard } from '@/components';
import {
  getLatestWorkflowRun,
  getRepoTree,
  listUserRepos,
  parseRepoFullName,
  readFile,
  type CiWorkflowRun,
  type GitHubFileContent,
  type GitHubRepoSummary,
  type GitHubTreeEntry,
  type StagedPatch,
} from '@/cloud';
import { LivingIndicator, haptics, type LivingIndicatorState } from '@/motion';
import { getSecret, projectsRepo, type ProjectRecord } from '@/storage';
import { colors, layout, radii, spacing, typography } from '@/theme';

const MAX_VISIBLE_FILES = 80;

function mapCiIndicator(run: CiWorkflowRun | null): {
  state: LivingIndicatorState;
  label: string;
} {
  if (!run) {
    return { state: 'idle', label: 'No CI runs' };
  }
  if (run.status === 'queued' || run.status === 'in_progress') {
    return { state: 'building', label: `CI ${run.status.replace('_', ' ')}` };
  }
  if (run.conclusion === 'success') {
    return { state: 'idle', label: 'CI passed' };
  }
  return { state: 'error', label: `CI ${run.conclusion ?? 'failed'}` };
}

export default function WorkspaceScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const bottomClearance =
    layout.bottomNavHeight + Math.max(insets.bottom, spacing.sm) + spacing.xxxl;

  const [hasPat, setHasPat] = useState<boolean>(false);
  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [repos, setRepos] = useState<GitHubRepoSummary[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [loadingRepos, setLoadingRepos] = useState(false);

  const [treeEntries, setTreeEntries] = useState<GitHubTreeEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loadingTree, setLoadingTree] = useState(false);

  const [selectedFile, setSelectedFile] = useState<GitHubFileContent | null>(null);
  const [loadingFilePath, setLoadingFilePath] = useState<string | null>(null);

  const [ciRun, setCiRun] = useState<CiWorkflowRun | null>(null);
  const [checkingCi, setCheckingCi] = useState(false);

  const [stagedPatches] = useState<StagedPatch[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadRepoData = useCallback(async (proj: ProjectRecord) => {
    const parsed = proj.repoFullName ? parseRepoFullName(proj.repoFullName) : null;
    if (!parsed) {
      setTreeEntries([]);
      setCiRun(null);
      return;
    }

    setLoadingTree(true);
    setCheckingCi(true);
    setErrorMsg(null);
    try {
      const [tree, latestRun] = await Promise.all([
        getRepoTree(parsed.owner, parsed.repo, proj.defaultBranch),
        getLatestWorkflowRun(parsed.owner, parsed.repo, proj.defaultBranch).catch(
          () => null,
        ),
      ]);
      setTreeEntries(tree.entries.filter((entry) => entry.type === 'blob'));
      setCiRun(latestRun);
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Failed to load repository.';
      setErrorMsg(msg);
    } finally {
      setLoadingTree(false);
      setCheckingCi(false);
    }
  }, []);

  const refreshState = useCallback(async () => {
    try {
      const [pat, proj] = await Promise.all([
        getSecret('github_pat'),
        projectsRepo.getOrCreateDefaultProject(),
      ]);
      setHasPat(Boolean(pat));
      setProject(proj);

      if (pat && proj.repoFullName) {
        await loadRepoData(proj);
      } else {
        setTreeEntries([]);
        setCiRun(null);
      }
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Failed to inspect workspace.';
      setErrorMsg(msg);
    }
  }, [loadRepoData]);

  useFocusEffect(
    useCallback(() => {
      void refreshState();
    }, [refreshState]),
  );

  const handleLoadRepos = async () => {
    setLoadingRepos(true);
    setErrorMsg(null);
    try {
      const list = await listUserRepos(30);
      setRepos(list);
      setPickerOpen(true);
      void haptics.selection();
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Could not fetch GitHub repos.';
      setErrorMsg(msg);
      void haptics.warning();
    } finally {
      setLoadingRepos(false);
    }
  };

  const handleConnectRepo = async (repo: GitHubRepoSummary) => {
    if (!project) {
      return;
    }
    setErrorMsg(null);
    setPickerOpen(false);
    setSelectedFile(null);
    void haptics.success();
    try {
      const updated = await projectsRepo.updateProject(project.id, {
        repoFullName: repo.fullName,
        defaultBranch: repo.defaultBranch,
      });
      if (updated) {
        setProject(updated);
        await loadRepoData(updated);
      }
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Failed to link repository.';
      setErrorMsg(msg);
    }
  };

  const handleReadFile = async (entry: GitHubTreeEntry) => {
    if (!project?.repoFullName) {
      return;
    }
    const parsed = parseRepoFullName(project.repoFullName);
    if (!parsed) {
      return;
    }
    setLoadingFilePath(entry.path);
    setErrorMsg(null);
    void haptics.selection();
    try {
      const file = await readFile(
        parsed.owner,
        parsed.repo,
        entry.path,
        project.defaultBranch,
      );
      setSelectedFile(file);
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : `Failed to read ${entry.path}.`;
      setErrorMsg(msg);
      void haptics.warning();
    } finally {
      setLoadingFilePath(null);
    }
  };

  const handleRefreshCi = async () => {
    if (!project?.repoFullName) {
      return;
    }
    const parsed = parseRepoFullName(project.repoFullName);
    if (!parsed) {
      return;
    }
    setCheckingCi(true);
    void haptics.light();
    try {
      const latest = await getLatestWorkflowRun(
        parsed.owner,
        parsed.repo,
        project.defaultBranch,
      );
      setCiRun(latest);
    } catch (error) {
      setErrorMsg(
        error instanceof Error ? error.message : 'Failed to check CI status.',
      );
    } finally {
      setCheckingCi(false);
    }
  };

  const ciIndicator = checkingCi
    ? { state: 'building' as LivingIndicatorState, label: 'Checking CI' }
    : mapCiIndicator(ciRun);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredFiles = normalizedQuery
    ? treeEntries.filter((e) => e.path.toLowerCase().includes(normalizedQuery))
    : treeEntries;
  const visibleFiles = filteredFiles.slice(0, MAX_VISIBLE_FILES);

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: bottomClearance },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Text style={typography.display}>Files</Text>
          <LivingIndicator state={ciIndicator.state} label={ciIndicator.label} />
        </View>

        {!hasPat ? (
          <SurfaceCard elevated>
            <View style={styles.emptyBlock}>
              <FolderGit2 size={24} strokeWidth={1.6} color={colors.textMuted} />
              <Text style={typography.heading}>Connect GitHub</Text>
              <Text style={[typography.bodySecondary, styles.centerText]}>
                Save a GitHub PAT in Control Hub to browse repository trees, inspect
                diffs, and commit atomically.
              </Text>
              <SpringButton
                label="Open Control Hub"
                variant="primary"
                size="sm"
                iconPosition="right"
                icon={<ArrowUpRight size={14} strokeWidth={1.75} color={colors.accentInk} />}
                onPress={() => router.navigate('/control')}
              />
            </View>
          </SurfaceCard>
        ) : (
          <>
            <ExpandablePill
              label={project?.repoFullName ?? 'No repository selected'}
              status={ciIndicator.state}
              meta={project?.repoFullName ? project.defaultBranch : 'Pick'}
              expanded={pickerOpen}
              onToggle={(next) => {
                setPickerOpen(next);
                if (next && repos.length === 0) {
                  void handleLoadRepos();
                }
              }}
            >
              <View style={styles.repoPicker}>
                <SpringButton
                  label={loadingRepos ? 'Loading repos...' : 'Refresh repo list'}
                  variant="secondary"
                  size="sm"
                  loading={loadingRepos}
                  onPress={() => {
                    void handleLoadRepos();
                  }}
                />
                {repos.map((repo) => (
                  <Pressable
                    key={repo.id}
                    onPress={() => {
                      void handleConnectRepo(repo);
                    }}
                    style={({ pressed }) => [
                      styles.repoRow,
                      project?.repoFullName === repo.fullName && styles.repoRowActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.repoRowCopy}>
                      <Text style={typography.label} numberOfLines={1}>
                        {repo.fullName}
                      </Text>
                      <Text style={typography.meta}>
                        {`${repo.defaultBranch}${repo.isPrivate ? ' · private' : ''}`}
                      </Text>
                    </View>
                    <GitBranch size={14} strokeWidth={1.75} color={colors.textMuted} />
                  </Pressable>
                ))}
              </View>
            </ExpandablePill>

            {project?.repoFullName ? (
              <View style={styles.actionBar}>
                <SpringButton
                  label="Refresh tree"
                  variant="secondary"
                  size="sm"
                  loading={loadingTree}
                  icon={<RefreshCw size={13} strokeWidth={1.75} color={colors.textPrimary} />}
                  onPress={() => {
                    void loadRepoData(project);
                  }}
                />
                <SpringButton
                  label="Check CI"
                  variant="ghost"
                  size="sm"
                  loading={checkingCi}
                  onPress={() => {
                    void handleRefreshCi();
                  }}
                />
              </View>
            ) : null}

            {errorMsg ? (
              <View style={styles.errorBanner}>
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            ) : null}

            {project?.repoFullName ? (
              <SurfaceCard
                collapsible
                defaultExpanded
                toggleAccessibilityLabel="Toggle repository file tree"
                header={
                  <View style={styles.cardHeaderInline}>
                    <Text style={typography.heading}>File tree</Text>
                    <Text style={typography.meta}>{`${filteredFiles.length} files`}</Text>
                  </View>
                }
              >
                <View style={styles.searchWrap}>
                  <Search size={14} strokeWidth={1.75} color={colors.textMuted} />
                  <TextInput
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                    placeholder="Filter files..."
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.searchInput}
                  />
                  {searchQuery ? (
                    <Pressable
                      onPress={() => setSearchQuery('')}
                      accessibilityLabel="Clear filter"
                      hitSlop={8}
                    >
                      <X size={14} strokeWidth={1.75} color={colors.textMuted} />
                    </Pressable>
                  ) : null}
                </View>

                {visibleFiles.length === 0 ? (
                  <Text style={styles.emptyListHint}>
                    {loadingTree ? 'Loading tree...' : 'No matching files.'}
                  </Text>
                ) : (
                  <View style={styles.fileList}>
                    {visibleFiles.map((entry, idx) => {
                      const isReading = loadingFilePath === entry.path;
                      const isOpen = selectedFile?.path === entry.path;
                      return (
                        <Pressable
                          key={entry.path}
                          onPress={() => {
                            void handleReadFile(entry);
                          }}
                          style={({ pressed }) => [
                            styles.fileRow,
                            idx < visibleFiles.length - 1 && styles.rowBorder,
                            isOpen && styles.fileRowActive,
                            pressed && styles.pressed,
                          ]}
                        >
                          <FileCode2
                            size={14}
                            strokeWidth={1.75}
                            color={isOpen ? colors.textPrimary : colors.textMuted}
                          />
                          <Text
                            style={[
                              styles.filePath,
                              isOpen && { color: colors.textPrimary },
                            ]}
                            numberOfLines={1}
                          >
                            {entry.path}
                          </Text>
                          {isReading ? (
                            <LivingIndicator state="thinking" />
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </View>
                )}

                {filteredFiles.length > MAX_VISIBLE_FILES ? (
                  <Text style={styles.overflowHint}>
                    {`Showing first ${MAX_VISIBLE_FILES} of ${filteredFiles.length} files. Use filter to narrow.`}
                  </Text>
                ) : null}
              </SurfaceCard>
            ) : null}

            {selectedFile ? (
              <SurfaceCard
                elevated
                collapsible
                defaultExpanded
                toggleAccessibilityLabel="Toggle file preview"
                header={
                  <View style={styles.cardHeaderInline}>
                    <Text style={styles.viewerPath} numberOfLines={1}>
                      {selectedFile.path}
                    </Text>
                    <Pressable
                      onPress={() => setSelectedFile(null)}
                      accessibilityLabel="Close file viewer"
                      hitSlop={8}
                    >
                      <X size={15} strokeWidth={1.75} color={colors.textMuted} />
                    </Pressable>
                  </View>
                }
              >
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.codeBox}
                >
                  <Text selectable style={styles.codeText}>
                    {selectedFile.content || '(empty file)'}
                  </Text>
                </ScrollView>
              </SurfaceCard>
            ) : null}

            <SurfaceCard
              collapsible
              defaultExpanded={stagedPatches.length > 0}
              toggleAccessibilityLabel="Toggle unified diff viewer"
              header={
                <View style={styles.cardHeaderInline}>
                  <Text style={typography.heading}>Unified diff</Text>
                  <Text style={typography.meta}>{`${stagedPatches.length} staged`}</Text>
                </View>
              }
            >
              {stagedPatches.length === 0 ? (
                <Text style={typography.bodySecondary}>
                  No staged patches yet. Proposed multi-file edits from the agent
                  harness render here for review before atomic commit.
                </Text>
              ) : (
                <View style={styles.diffStack}>
                  {stagedPatches.map((staged) => (
                    <View key={staged.path} style={styles.diffFileBlock}>
                      <View style={styles.diffFileHeader}>
                        <Text style={styles.viewerPath} numberOfLines={1}>
                          {staged.path}
                        </Text>
                        <Text style={typography.meta}>
                          {`+${staged.diff.additions} -${staged.diff.deletions}`}
                        </Text>
                      </View>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                        <View style={styles.diffLinesWrap}>
                          {staged.diff.lines.map((line, i) => (
                            <Text
                              key={`${staged.path}_${i}`}
                              style={[
                                styles.diffLine,
                                line.type === 'add' && styles.diffAdd,
                                line.type === 'remove' && styles.diffRemove,
                                line.type === 'hunk' && styles.diffHunk,
                              ]}
                            >
                              {line.type === 'add'
                                ? `+ ${line.text}`
                                : line.type === 'remove'
                                  ? `- ${line.text}`
                                  : line.type === 'hunk'
                                    ? line.text
                                    : `  ${line.text}`}
                            </Text>
                          ))}
                        </View>
                      </ScrollView>
                    </View>
                  ))}
                </View>
              )}
            </SurfaceCard>
          </>
        )}
      </ScrollView>
    </View>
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
  emptyBlock: {
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.lg,
  },
  centerText: {
    textAlign: 'center',
    maxWidth: 300,
  },
  repoPicker: {
    gap: spacing.sm,
  },
  repoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: layout.minTouchTarget,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radii.sm,
    gap: spacing.sm,
  },
  repoRowActive: {
    backgroundColor: colors.surfaceElevated,
  },
  repoRowCopy: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  pressed: {
    opacity: 0.72,
  },
  actionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  errorBanner: {
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: 'rgba(248, 113, 113, 0.32)',
    backgroundColor: colors.statusErrorSubtle,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  errorText: {
    ...typography.caption,
    color: colors.statusError,
  },
  cardHeaderInline: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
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
    marginBottom: spacing.sm,
  },
  searchInput: {
    ...typography.caption,
    color: colors.textPrimary,
    flex: 1,
    paddingVertical: spacing.xs,
  },
  emptyListHint: {
    ...typography.caption,
    color: colors.textMuted,
    paddingVertical: spacing.sm,
  },
  fileList: {
    gap: 0,
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: layout.minTouchTarget,
    gap: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  fileRowActive: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.sm,
  },
  rowBorder: {
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: colors.border,
  },
  filePath: {
    ...typography.codeSmall,
    color: colors.textSecondary,
    flex: 1,
  },
  overflowHint: {
    ...typography.meta,
    marginTop: spacing.sm,
  },
  viewerPath: {
    ...typography.codeSmall,
    color: colors.textPrimary,
    flex: 1,
  },
  codeBox: {
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    padding: spacing.md,
    maxHeight: 340,
  },
  codeText: {
    ...typography.codeSmall,
    fontSize: 12,
    lineHeight: 18,
    color: colors.textPrimary,
  },
  diffStack: {
    gap: spacing.md,
  },
  diffFileBlock: {
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    overflow: 'hidden',
  },
  diffFileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: layout.borderWidth,
    borderBottomColor: colors.border,
    gap: spacing.sm,
  },
  diffLinesWrap: {
    paddingVertical: spacing.xs,
    minWidth: '100%',
  },
  diffLine: {
    ...typography.codeSmall,
    fontSize: 11,
    lineHeight: 16,
    paddingHorizontal: spacing.sm,
    color: colors.textSecondary,
  },
  diffAdd: {
    color: colors.statusSuccess,
    backgroundColor: colors.statusSuccessSubtle,
  },
  diffRemove: {
    color: colors.statusError,
    backgroundColor: colors.statusErrorSubtle,
  },
  diffHunk: {
    color: colors.textMuted,
    paddingVertical: 2,
  },
});
