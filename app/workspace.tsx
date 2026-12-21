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
  Link2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react-native';

import { ExpandablePill, SpringButton, SurfaceCard } from '@/components';
import {
  commitFilesAtomic,
  getLatestWorkflowRun,
  getRepoMetadata,
  getRepoTree,
  listUserRepos,
  parseGitHubRepoUrl,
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
import {
  colors,
  innerEdgeHighlight,
  layout,
  noFocusOutline,
  radii,
  spacing,
  typography,
} from '@/theme';

const MAX_VISIBLE_FILES = 80;

function formatRepoHeading(project: ProjectRecord | null): string {
  if (!project?.repoFullName) {
    return 'Connect a repository';
  }
  const formatted = project.repoFullName.replace('/', ' / ');
  return `${formatted} · ${project.defaultBranch || 'main'}`;
}

function extractPreviewHost(url: string | null): string {
  if (!url) return 'No preview URL';
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^https?:\/\//i, '').split('/')[0] ?? url;
  }
}

function mapCiIndicator(run: CiWorkflowRun | null): {
  state: LivingIndicatorState;
  label: string;
} {
  if (!run) {
    return { state: 'idle', label: 'Synced' };
  }
  if (run.status === 'queued' || run.status === 'in_progress') {
    return { state: 'building', label: 'Checking' };
  }
  if (run.conclusion === 'success') {
    return { state: 'idle', label: 'Synced' };
  }
  return { state: 'error', label: 'Check failed' };
}

export default function WorkspaceScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const [hasPat, setHasPat] = useState(false);
  const [project, setProject] = useState<ProjectRecord | null>(null);
  const [repos, setRepos] = useState<GitHubRepoSummary[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [repoUrlDraft, setRepoUrlDraft] = useState('');
  const [connectingUrl, setConnectingUrl] = useState(false);
  const [showUrlForm, setShowUrlForm] = useState(false);

  const [treeEntries, setTreeEntries] = useState<GitHubTreeEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loadingTree, setLoadingTree] = useState(false);

  const [selectedFile, setSelectedFile] = useState<GitHubFileContent | null>(null);
  const [loadingFilePath, setLoadingFilePath] = useState<string | null>(null);

  const [ciRun, setCiRun] = useState<CiWorkflowRun | null>(null);
  const [checkingCi, setCheckingCi] = useState(false);

  const [stagedPatches, setStagedPatches] = useState<StagedPatch[]>([]);
  const [expandedDiffPath, setExpandedDiffPath] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const loadRepoData = useCallback(async (proj: ProjectRecord, patPresent: boolean) => {
    const parsed = proj.repoFullName ? parseRepoFullName(proj.repoFullName) : null;
    if (!parsed) {
      setTreeEntries([]);
      setCiRun(null);
      return;
    }

    setLoadingTree(true);
    setCheckingCi(patPresent);
    setErrorMsg(null);
    try {
      const [tree, latestRun] = await Promise.all([
        getRepoTree(parsed.owner, parsed.repo, proj.defaultBranch || 'main'),
        patPresent
          ? getLatestWorkflowRun(
              parsed.owner,
              parsed.repo,
              proj.defaultBranch || 'main',
            ).catch(() => null)
          : Promise.resolve(null),
      ]);
      setTreeEntries(tree.entries.filter((entry) => entry.type === 'blob'));
      setCiRun(latestRun);
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Failed to load repository.';
      setErrorMsg(msg);
      setTreeEntries([]);
    } finally {
      setLoadingTree(false);
      setCheckingCi(false);
    }
  }, []);

  const refreshState = useCallback(async () => {
    try {
      const [pat, proj] = await Promise.all([
        getSecret('github_pat').catch(() => null),
        projectsRepo.getOrCreateDefaultProject(),
      ]);
      const patPresent = Boolean(pat);
      setHasPat(patPresent);
      setProject(proj);

      if (proj.repoFullName) {
        await loadRepoData(proj, patPresent);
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
    if (!project) return;
    setErrorMsg(null);
    setStatusNote(null);
    setPickerOpen(false);
    setSelectedFile(null);
    void haptics.success();
    try {
      const updated = await projectsRepo.updateProject(project.id, {
        repoFullName: repo.fullName,
        defaultBranch: repo.defaultBranch,
        repoIsPrivate: repo.isPrivate,
      });
      if (updated) {
        setProject(updated);
        setShowUrlForm(false);
        if (repo.isPrivate) {
          setStatusNote(
            `Connected ${repo.fullName} (private). Prompts may be used for training on free OpenRouter models.`,
          );
        }
        await loadRepoData(updated, hasPat);
      }
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Failed to link repository.';
      setErrorMsg(msg);
    }
  };

  const handleConnectByUrl = async () => {
    const parsed = parseGitHubRepoUrl(repoUrlDraft);
    if (!parsed) {
      setErrorMsg('Enter a valid GitHub URL (e.g. https://github.com/owner/repo) or owner/repo.');
      void haptics.warning();
      return;
    }
    setConnectingUrl(true);
    setErrorMsg(null);
    setStatusNote(null);
    setSelectedFile(null);
    try {
      const targetProject =
        project ?? (await projectsRepo.getOrCreateDefaultProject());
      const meta = await getRepoMetadata(parsed.owner, parsed.repo).catch(() => null);
      const fullName = meta?.fullName ?? parsed.fullName;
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
      setRepoUrlDraft('');
      setShowUrlForm(false);
      setStatusNote(
        repoIsPrivate
          ? `Connected ${fullName} (private) · ${defaultBranch} — Prompts may be used for training on free OpenRouter models.`
          : `Connected ${fullName} · ${defaultBranch}`,
      );
      void haptics.success();
      await loadRepoData(nextProject, hasPat);
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : 'Failed to connect repository URL.';
      setErrorMsg(msg);
      void haptics.warning();
    } finally {
      setConnectingUrl(false);
    }
  };

  const handleReadFile = async (entry: GitHubTreeEntry) => {
    if (!project?.repoFullName) return;
    const parsed = parseRepoFullName(project.repoFullName);
    if (!parsed) return;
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
    if (!project?.repoFullName) return;
    const parsed = parseRepoFullName(project.repoFullName);
    if (!parsed) return;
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

  const handleCommitAndOpenPreview = async () => {
    setErrorMsg(null);
    setStatusNote(null);

    if (stagedPatches.length > 0 && hasPat && project?.repoFullName) {
      const parsed = parseRepoFullName(project.repoFullName);
      if (!parsed) {
        setErrorMsg('Invalid repository name.');
        return;
      }
      setCommitting(true);
      try {
        await commitFilesAtomic(
          parsed.owner,
          parsed.repo,
          project.defaultBranch,
          `chore(callisto): apply ${stagedPatches.length} patch(es)`,
          stagedPatches.map((p) => ({
            path: p.path,
            action: p.action,
            content: p.action === 'delete' ? undefined : (p.afterContent ?? ''),
          })),
        );
        setStagedPatches([]);
        setStatusNote('Committed cleanly to GitHub.');
        void haptics.success();
      } catch (error) {
        setErrorMsg(
          error instanceof Error ? error.message : 'Commit failed.',
        );
        void haptics.warning();
        setCommitting(false);
        return;
      } finally {
        setCommitting(false);
      }
    } else {
      void haptics.light();
    }

    router.navigate('/preview');
  };

  const ciIndicator = checkingCi
    ? { state: 'building' as LivingIndicatorState, label: 'Checking' }
    : project?.repoFullName
      ? hasPat
        ? mapCiIndicator(ciRun)
        : { state: 'idle' as LivingIndicatorState, label: 'Public' }
      : { state: 'idle' as LivingIndicatorState, label: 'Local' };

  const statusColor =
    ciIndicator.state === 'error'
      ? colors.statusError
      : ciIndicator.state === 'building'
        ? colors.textPrimary
        : project?.repoFullName
          ? colors.statusSuccess
          : colors.textSecondary;

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredFiles = normalizedQuery
    ? treeEntries.filter((e) => e.path.toLowerCase().includes(normalizedQuery))
    : treeEntries;
  const visibleFiles = filteredFiles.slice(0, MAX_VISIBLE_FILES);

  const previewHost = extractPreviewHost(project?.previewUrl ?? null);
  const previewSummary =
    stagedPatches.length > 0
      ? `${stagedPatches.length} patched ${stagedPatches.length === 1 ? 'file' : 'files'} verified and ready to ship.`
      : project?.previewUrl
        ? 'No staged diffs pending. Open your live deployment preview.'
        : 'Open Preview to inspect or link a live deployment URL.';

  return (
    <View style={[styles.screen, { paddingTop: Math.max(insets.top, spacing.sm) }]}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.inner}>
          {/* Header: Connected GitHub Repo + Status Pill */}
          <View style={styles.header}>
            <Text style={styles.repoTitle} numberOfLines={1}>
              {formatRepoHeading(project)}
            </Text>

            <View style={[styles.syncPill, innerEdgeHighlight]}>
              <View style={[styles.syncDot, { backgroundColor: statusColor }]} />
              <Text style={[styles.syncText, { color: statusColor }]}>
                {ciIndicator.label}
              </Text>
            </View>
          </View>

          {errorMsg ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          {statusNote ? (
            <View style={styles.statusBanner}>
              <Text style={styles.statusBannerText}>{statusNote}</Text>
            </View>
          ) : null}

          {/* Direct GitHub Repo URL Connection (top of empty state or when changing repo) */}
          {!project?.repoFullName || showUrlForm ? (
            <SurfaceCard padding={spacing.md}>
              <View style={styles.urlCard}>
                <View style={styles.urlHeaderRow}>
                  <View style={styles.urlTitleWrap}>
                    <Link2 size={15} strokeWidth={1.75} color={colors.textSecondary} />
                    <Text style={typography.heading}>
                      {project?.repoFullName ? 'Switch Repository' : 'Connect Repository'}
                    </Text>
                  </View>
                  {project?.repoFullName ? (
                    <Pressable
                      onPress={() => setShowUrlForm(false)}
                      hitSlop={8}
                      accessibilityLabel="Close repo URL input"
                    >
                      <X size={15} strokeWidth={1.75} color={colors.textSecondary} />
                    </Pressable>
                  ) : null}
                </View>
                <Text style={typography.bodySecondary}>
                  Paste a GitHub repo URL to browse files immediately — no token required for public repos.
                </Text>
                <View style={styles.urlInputRow}>
                  <TextInput
                    value={repoUrlDraft}
                    onChangeText={setRepoUrlDraft}
                    onSubmitEditing={() => {
                      if (repoUrlDraft.trim() && !connectingUrl) {
                        void handleConnectByUrl();
                      }
                    }}
                    placeholder="https://github.com/owner/repo"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    returnKeyType="go"
                    style={styles.urlInput}
                  />
                  <SpringButton
                    label="Connect"
                    variant="primary"
                    size="sm"
                    pill
                    loading={connectingUrl}
                    disabled={!repoUrlDraft.trim() || connectingUrl}
                    onPress={() => {
                      void handleConnectByUrl();
                    }}
                  />
                </View>
              </View>
            </SurfaceCard>
          ) : null}

          {/* Changed Files Card (Minimal Hairline Strips) */}
          <View style={[styles.card, innerEdgeHighlight]}>
            <View style={styles.cardHeaderRow}>
              <Text style={typography.heading}>Changed Files</Text>
              <Text style={styles.countMeta}>
                {`${stagedPatches.length} ${stagedPatches.length === 1 ? 'file' : 'files'}`}
              </Text>
            </View>

            {stagedPatches.length === 0 ? (
              <View style={styles.emptyFilesRow}>
                <Text style={styles.emptyFilesText}>
                  No staged patches yet. Browse repository files below or run a patch from Canvas.
                </Text>
              </View>
            ) : (
              <View style={styles.divideList}>
                {stagedPatches.map((staged, idx) => {
                  const isOpen = expandedDiffPath === staged.path;
                  return (
                    <View
                      key={staged.path}
                      style={idx > 0 ? styles.hairlineTop : undefined}
                    >
                      <Pressable
                        onPress={() => {
                          void haptics.selection();
                          setExpandedDiffPath(isOpen ? null : staged.path);
                        }}
                        style={({ pressed }) => [styles.changeRow, pressed && styles.pressed]}
                      >
                        <Text style={styles.changePath} numberOfLines={1}>
                          {staged.path}
                        </Text>
                        <Text style={styles.diffCounts}>
                          <Text style={styles.diffAddText}>{`+${staged.diff.additions}`}</Text>
                          <Text style={styles.diffDelText}>{` / -${staged.diff.deletions}`}</Text>
                        </Text>
                      </Pressable>

                      {isOpen ? (
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          style={styles.inlineDiffBox}
                        >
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
                      ) : null}
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          {/* Compact Unified Live Preview Card + Single Primary CTA */}
          <View style={[styles.previewCard, innerEdgeHighlight]}>
            <View style={styles.previewCardTop}>
              <View style={styles.previewMeta}>
                <View style={styles.previewHostRow}>
                  <View style={styles.previewHostDot} />
                  <Text style={styles.previewHostText} numberOfLines={1}>
                    {previewHost}
                  </Text>
                </View>
                <Text style={styles.previewSummary}>{previewSummary}</Text>
              </View>

              {/* Miniature Phone Preview */}
              <View style={styles.miniPhone} accessibilityElementsHidden>
                <View style={styles.miniNotch} />
                <View style={styles.miniCenter}>
                  <View style={styles.miniOrbitRing}>
                    <View style={styles.miniOrbitCore} />
                  </View>
                  <View style={styles.miniLine} />
                </View>
                <View style={styles.miniBar} />
              </View>
            </View>

            <SpringButton
              label="Commit & Open Preview"
              variant="primary"
              size="lg"
              pill
              fullWidth
              loading={committing}
              onPress={() => {
                void handleCommitAndOpenPreview();
              }}
            />
          </View>

          {/* Repository Controls, File Tree & Viewer */}
          <View style={styles.repoSection}>
            {hasPat ? (
              <ExpandablePill
                label={project?.repoFullName ?? 'Select repository'}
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
                    pill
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
                      <GitBranch size={14} strokeWidth={1.75} color={colors.textSecondary} />
                    </Pressable>
                  ))}
                </View>
              </ExpandablePill>
            ) : null}

            {project?.repoFullName ? (
              <View style={styles.actionBar}>
                <SpringButton
                  label="Refresh tree"
                  variant="secondary"
                  size="sm"
                  pill
                  loading={loadingTree}
                  icon={<RefreshCw size={13} strokeWidth={1.75} color={colors.textPrimary} />}
                  onPress={() => {
                    void loadRepoData(project, hasPat);
                  }}
                />
                {hasPat ? (
                  <SpringButton
                    label="Check CI"
                    variant="ghost"
                    size="sm"
                    pill
                    loading={checkingCi}
                    onPress={() => {
                      void handleRefreshCi();
                    }}
                  />
                ) : null}
                <SpringButton
                  label="Change repo"
                  variant="ghost"
                  size="sm"
                  pill
                  onPress={() => {
                    void haptics.selection();
                    setShowUrlForm((prev) => !prev);
                  }}
                />
              </View>
            ) : null}

            {project?.repoFullName ? (
              <SurfaceCard
                collapsible
                defaultExpanded={!hasPat || treeEntries.length > 0}
                padding={spacing.md}
                toggleAccessibilityLabel="Toggle repository file tree"
                header={
                  <View style={styles.cardHeaderInline}>
                    <Text style={typography.heading}>File Tree</Text>
                    <Text style={styles.countMeta}>
                      {loadingTree ? 'Loading...' : `${filteredFiles.length} files`}
                    </Text>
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
                  <View>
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
                            color={isOpen ? colors.textPrimary : colors.textSecondary}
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
                          {isReading ? <LivingIndicator state="thinking" /> : null}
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
                      <X size={15} strokeWidth={1.75} color={colors.textSecondary} />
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

            {!hasPat ? (
              <SurfaceCard padding={spacing.md}>
                <View style={styles.connectCard}>
                  <FolderGit2 size={18} strokeWidth={1.6} color={colors.textSecondary} />
                  <View style={styles.connectCopy}>
                    <Text style={typography.label}>Need private repos or push?</Text>
                    <Text style={typography.meta}>
                      Add a GitHub token in Control to commit patches or access private repos.
                    </Text>
                  </View>
                  <SpringButton
                    label="Token"
                    variant="secondary"
                    size="sm"
                    pill
                    iconPosition="right"
                    icon={<ArrowUpRight size={13} strokeWidth={1.8} color={colors.textPrimary} />}
                    onPress={() => router.navigate('/control')}
                  />
                </View>
              </SurfaceCard>
            ) : null}
          </View>
        </View>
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
    paddingHorizontal: spacing.page,
    paddingTop: spacing.xl,
    paddingBottom: spacing.xxxl,
  },
  inner: {
    width: '100%',
    maxWidth: 448,
    alignSelf: 'center',
    gap: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingBottom: spacing.xs,
  },
  repoTitle: {
    ...typography.heading,
    flex: 1,
    minWidth: 0,
  },
  syncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    flexShrink: 0,
  },
  syncDot: {
    width: 6,
    height: 6,
    borderRadius: radii.full,
  },
  syncText: {
    ...typography.labelSm,
    includeFontPadding: false,
  },
  errorBanner: {
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: 'rgba(255, 84, 73, 0.32)',
    backgroundColor: colors.statusErrorSubtle,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  errorText: {
    ...typography.caption,
    color: colors.statusError,
  },
  statusBanner: {
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: 'rgba(16, 185, 129, 0.32)',
    backgroundColor: colors.statusSuccessSubtle,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  statusBannerText: {
    ...typography.caption,
    color: colors.statusSuccess,
  },
  card: {
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.xl,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.xs,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: spacing.xs,
  },
  countMeta: {
    ...typography.labelSm,
    color: colors.textSecondary,
    fontVariant: ['tabular-nums'],
  },
  emptyFilesRow: {
    paddingVertical: spacing.sm,
    borderTopWidth: layout.borderWidth,
    borderTopColor: colors.border,
  },
  emptyFilesText: {
    ...typography.bodySecondary,
    color: colors.textSecondary,
  },
  divideList: {
    gap: 0,
  },
  hairlineTop: {
    borderTopWidth: layout.borderWidth,
    borderTopColor: colors.border,
  },
  changeRow: {
    minHeight: 40,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  changePath: {
    ...typography.codeSmall,
    color: colors.textPrimary,
    flex: 1,
    minWidth: 0,
  },
  diffCounts: {
    ...typography.labelSm,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  diffAddText: {
    color: colors.textPrimary,
  },
  diffDelText: {
    color: colors.textSecondary,
  },
  inlineDiffBox: {
    borderRadius: radii.sm,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    marginBottom: spacing.sm,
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
  previewCard: {
    backgroundColor: colors.surface,
    borderWidth: layout.borderWidth,
    borderColor: colors.border,
    borderRadius: radii.xl,
    padding: spacing.lg,
    gap: spacing.lg,
  },
  previewCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.lg,
  },
  previewMeta: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xs,
  },
  previewHostRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  previewHostDot: {
    width: 6,
    height: 6,
    borderRadius: radii.full,
    backgroundColor: colors.accent,
    flexShrink: 0,
  },
  previewHostText: {
    ...typography.labelSm,
    color: colors.textPrimary,
    flexShrink: 1,
  },
  previewSummary: {
    ...typography.bodySecondary,
    color: colors.textSecondary,
  },
  miniPhone: {
    width: 56,
    height: 96,
    borderRadius: radii.md,
    backgroundColor: colors.bg,
    borderWidth: layout.borderWidth,
    borderColor: colors.innerHighlight,
    padding: 6,
    justifyContent: 'space-between',
    flexShrink: 0,
  },
  miniNotch: {
    width: 16,
    height: 4,
    borderRadius: radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.20)',
    alignSelf: 'center',
  },
  miniCenter: {
    alignItems: 'center',
    gap: 4,
  },
  miniOrbitRing: {
    width: 20,
    height: 20,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniOrbitCore: {
    width: 6,
    height: 6,
    borderRadius: radii.full,
    backgroundColor: colors.accent,
  },
  miniLine: {
    width: 28,
    height: 4,
    borderRadius: radii.full,
    backgroundColor: colors.textSecondary,
  },
  miniBar: {
    width: '100%',
    height: 8,
    borderRadius: radii.full,
    backgroundColor: colors.accent,
  },
  connectCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  connectCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  urlCard: {
    gap: spacing.sm,
  },
  urlHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  urlTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  urlInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  urlInput: {
    ...typography.codeSmall,
    color: colors.textPrimary,
    flex: 1,
    minWidth: 0,
    minHeight: layout.minTouchTarget,
    borderRadius: radii.md,
    borderWidth: layout.borderWidth,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    ...noFocusOutline,
  },
  repoSection: {
    gap: spacing.md,
    paddingTop: spacing.xs,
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
  actionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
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
    borderRadius: radii.full,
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
    ...noFocusOutline,
  },
  emptyListHint: {
    ...typography.caption,
    color: colors.textMuted,
    paddingVertical: spacing.sm,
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
    color: colors.textPrimary,
  },
  pressed: {
    opacity: 0.72,
  },
});
