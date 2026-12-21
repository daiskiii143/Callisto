export interface RepoContext {
  owner: string;
  repo: string;
  branch: string;
}

export interface GitHubUserInfo {
  login: string;
  name: string | null;
  scopes: string[];
  rateLimitRemaining: number | null;
}

export interface GitHubRepoSummary {
  id: number;
  fullName: string;
  owner: string;
  name: string;
  defaultBranch: string;
  isPrivate: boolean;
  htmlUrl: string;
  updatedAt: string;
  description: string | null;
}

export interface GitHubTreeEntry {
  path: string;
  type: 'blob' | 'tree';
  size?: number;
  sha: string;
}

export interface GitHubRepoTreeResult {
  sha: string;
  truncated: boolean;
  entries: GitHubTreeEntry[];
}

export interface GitHubFileContent {
  path: string;
  sha: string;
  size: number;
  content: string;
}

export interface AtomicFileChange {
  path: string;
  action: 'create' | 'update' | 'delete';
  content?: string;
}

export interface AtomicCommitResult {
  commitSha: string;
  treeSha: string;
  branch: string;
  url: string;
  filesChanged: number;
  prNumber?: number;
  prUrl?: string;
}

export interface GitHubPullRequestResult {
  number: number;
  htmlUrl: string;
  headRef: string;
  baseRef: string;
  title: string;
}

export interface SearchReplacePatch {
  search: string;
  replace: string;
}

export type PatchApplyResult =
  | { ok: true; content: string; appliedCount: number }
  | { ok: false; error: string; failedPatchIndex: number; matchCount: number };

export interface UnifiedDiffLine {
  type: 'add' | 'remove' | 'context' | 'hunk';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface UnifiedDiffResult {
  path: string;
  additions: number;
  deletions: number;
  lines: UnifiedDiffLine[];
  text: string;
}

export interface StagedPatch {
  id?: string;
  baseSha?: string;
  path: string;
  action: 'create' | 'update' | 'delete';
  afterContent?: string;
  diff: UnifiedDiffResult;
}

export interface CiWorkflowRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  headBranch: string;
  updatedAt: string;
}

export interface CiPollOptions {
  intervalMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  threadId?: string;
  checkpointId?: string;
  onStatus?: (run: CiWorkflowRun | null, elapsedMs: number) => void;
}

export type CommitChecksState = 'pending' | 'success' | 'failure' | 'none' | 'aborted' | 'timeout';

export interface CommitChecksResult {
  state: CommitChecksState;
  sha: string;
  summary: string;
  errorSnippet?: string;
  previewUrl?: string;
  elapsedMs: number;
}

export interface WaitForCommitChecksOptions {
  intervalMs?: number;
  timeoutMs?: number;
  noChecksGraceMs?: number;
  signal?: AbortSignal;
  onStatus?: (status: {
    state: CommitChecksState;
    summary: string;
    elapsedMs: number;
    previewUrl?: string;
  }) => void;
  onPreviewUrl?: (url: string) => void;
}
