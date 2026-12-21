# Callisto — Engineering Review Packet

Generated: 2026-12-20  
Project Version: `0.2.1` (Android `versionCode: 3`, package `com.callisto.mobile`)  
Scope: Read-only audit bundle (no code modified during packaging).

---

## 1. Executive Summary

Callisto is a mobile-first, zero-backend, BYOK (bring-your-own-key) AI coding and website-building app built with Expo SDK 58, React Native 0.88, and TypeScript. On-device storage (WAL-mode SQLite v2 with tool-turn persistence + `expo-secure-store`), a multi-provider streaming SSE client (OpenRouter with `auto:free` tool-aware cycling, Gemini, Groq, OpenAI, Anthropic, and custom OpenAI-compatible endpoints), a lightweight GitHub REST client with single atomic multi-file commits, a remote MCP JSON-RPC 2.0 client, the anti-slop Design Spec Gate, and the obsidian UI with particle/wave canvas visuals are all implemented and wired end-to-end. As of Phase 2, `app/index.tsx` runs the bounded ReAct agent loop via `runAgentTurn()`, registers GitHub cloud tools (`list_repo_files`, `read_repo_file`, `propose_file_patch`, `commit_repo_changes`, `wait_for_ci`, `check_ci_status`) and enabled MCP tools per turn, gates `commit_repo_changes` behind `ApprovalSheet` with real unified diffs, polls GitHub check runs / Vercel-style commit statuses / deployment preview URLs via `waitForCommitChecks()`, and enforces `MAX_SELF_HEAL_RETRIES = 3`. Unit tests (`npm test` using `node:test` + `tsx`) cover the patcher, diff hunks, SSE parser, `toChatHistory`, and MCP tool naming. Manual repository browsing, file reading, atomic commits, and CI status checks also work inside `app/workspace.tsx`.

---

## 2. Tech Stack (Exact Versions)

From `package.json`:

| Layer | Package | Version |
|---|---|---|
| Runtime / Framework | `expo` | `~58.1.4` |
| UI Library | `react` | `19.3.0` |
| React Native | `react-native` | `0.88.2` |
| Navigation | `expo-router` | `~58.1.1` |
| Screens / Safe Area | `react-native-screens` / `react-native-safe-area-context` | `~4.31.0` / `~5.11.1` |
| Gestures | `react-native-gesture-handler` | `~3.3.0` |
| Animations | `react-native-reanimated` | `4.7.1` |
| Worklets | `react-native-worklets` | `0.13.3` |
| Database | `expo-sqlite` | `~58.0.19` |
| Encrypted Vault | `expo-secure-store` | `~58.0.4` |
| WebView (Preview & Canvas) | `react-native-webview` | `14.0.1` |
| SVG / Icons | `react-native-svg` / `lucide-react-native` | `15.16.0` / `^1.94.0` |
| Haptics / Constants / Linking | `expo-haptics` / `expo-constants` / `expo-linking` | `~58.0.8` / `~58.0.16` / `~58.0.17` |
| Status Bar / Metro Runtime | `expo-status-bar` / `@expo/metro-runtime` | `~58.0.6` / `~58.0.19` |
| Web Support | `react-native-web` / `react-dom` (override) | `^0.21.4` / `19.3.0` |
| Language | `typescript` | `~5.9.3` |

Scripts: `npm start`, `npm run android`, `npm run ios`, `npm run typecheck` (`tsc --noEmit`), `npm run check:deps` (`expo install --check`).  
Note: No test runner (Jest/Vitest) or linter (ESLint/Prettier) is configured in `package.json`.

---

## 3. Folder Tree (2–3 Levels Deep)

```text
.
├── .github/workflows/
│   └── release.yml               # GitHub Actions workflow building & releasing Android APK
├── app/                          # Expo Router file-based screens (4 bottom tabs)
│   ├── _layout.tsx               # Root GestureHandler, SafeArea, ChromeProvider, SQLite boot, Tabs
│   ├── index.tsx                 # Canvas (chat, streaming, Design Spec Gate, ApprovalSheet, LiveRunModal)
│   ├── workspace.tsx             # Files (GitHub repo picker, filtered tree, file view, manual atomic commit, CI status)
│   ├── preview.tsx               # Preview (live WebView with Mobile/Desktop spring toggle)
│   └── control.tsx               # Control (BYOK vault, routing, AGENT.md rules, MCP servers, Diagnostics, Traces)
├── src/
│   ├── agent/                    # ReAct harness & prompt engineering (mostly unwired from UI)
│   │   ├── context.ts            # Non-mutating sliding-window context compression
│   │   ├── harness.ts            # createToolRegistry(), runAgentTurn(), resolvePendingToolCall()
│   │   ├── rules.ts              # CALLISTO_CORE_IDENTITY, loadActiveAgentRules(), buildSystemPrompt()
│   │   ├── schemaRepair.ts       # JSON extraction & tool-call argument repair/validation
│   │   ├── specGate.ts           # Anti-slop DesignSpec detection, generation, parsing & prompt formatting
│   │   ├── types.ts              # Agent, Tool, Plan, Approval, and DesignSpec types
│   │   └── index.ts              # Barrel exports
│   ├── cloud/                    # Zero-Octokit GitHub REST client & CI poller
│   │   ├── base64.ts             # Hermes-safe UTF-8 base64 encode/decode
│   │   ├── ciPoller.ts           # getLatestWorkflowRun(), getFailedRunErrorSnippet(), pollCiUntilDone(), MAX_SELF_HEAL_RETRIES
│   │   ├── github.ts             # githubRequest(), tree filtering, readFile(), commitFilesAtomic() (Git Data API)
│   │   ├── patcher.ts            # applySearchReplacePatch() (strict exact match) & buildUnifiedDiff()
│   │   ├── tools.ts              # registerCloudTools() (5 GitHub tools; currently unwired in app/index.tsx)
│   │   ├── types.ts              # Cloud, diff, commit, and CI types
│   │   └── index.ts              # Barrel exports
│   ├── components/               # Shared obsidian UI components & canvas visuals
│   │   ├── ApprovalSheet.tsx     # Swipe-dismissible Approve/Reject bottom sheet for write/destructive tool calls
│   │   ├── BottomNavBar.tsx      # Floating bottom navigation bar for the 4 tabs
│   │   ├── ChromeContext.tsx     # Tab bar visibility context (e.g. hides nav when keyboard open)
│   │   ├── ExpandablePill.tsx    # Expandable status/action pill with LivingIndicator
│   │   ├── FlowSphereCanvas.tsx  # 3D-projected particle sphere animation (HTML5 Canvas / WebView)
│   │   ├── LiveRunModal.tsx      # Modal showing run stages, progress bar, and rolling log tail
│   │   ├── ModelPickerSheet.tsx  # Searchable provider/model picker bottom sheet
│   │   ├── SpringButton.tsx      # Tactile press-scaled button using calibrated springs
│   │   ├── SurfaceCard.tsx       # Hairline-bordered elevated obsidian card
│   │   ├── TraceInspector.tsx    # Token/latency/cost trace viewer rendered in Control Hub
│   │   ├── WaveMeshCanvas.tsx    # 4D Lissajous topographic wave mesh visual (HTML5 Canvas / WebView)
│   │   ├── WelcomeConnectView.tsx# Empty-state onboarding screen embedding FlowSphereCanvas
│   │   └── index.ts              # Barrel exports
│   ├── mcp/                      # Remote Model Context Protocol (JSON-RPC 2.0) client
│   │   ├── bridge.ts             # classifyMcpToolRisk(), discoverMcpServer(), registerMcpTools()
│   │   ├── client.ts             # McpClient (Streamable HTTP POST + SSE response parsing fallback)
│   │   ├── storage.ts            # Server configs in SQLite app_settings; tokens in SecureStore
│   │   ├── types.ts              # MCP JSON-RPC and tool schema types
│   │   └── index.ts              # Barrel exports
│   ├── motion/                   # Shared physics, haptics & living status dot
│   │   ├── LivingIndicator.tsx   # Animated state indicator (idle / thinking / building / error)
│   │   ├── haptics.ts            # Safe wrapper around expo-haptics
│   │   ├── springConfig.ts       # springConfig, motionTiming, pressScale constants
│   │   └── index.ts              # Barrel exports
│   ├── providers/                # Multi-provider streaming SSE engine
│   │   ├── adapters/             # Request builders & SSE parsers (openaiCompat, gemini, anthropic, index)
│   │   ├── client.ts             # streamChatCompletion() with retry backoff & fallback routing; testProviderConnection()
│   │   ├── models.ts             # Model catalog, cache, AUTO_FREE_MODEL_ID & OpenRouter auto candidates
│   │   ├── sse.ts                # postSseStream() (expo/fetch + XHR fallback) & createSseLineParser()
│   │   ├── types.ts              # Provider defaults, StreamEvent, StreamResult types
│   │   └── index.ts              # Barrel exports
│   ├── storage/                  # Local persistence & secret vault
│   │   ├── db.ts                 # initDatabase(), WAL mode, foreign keys, runMigrations(), runTransaction()
│   │   ├── schema.ts             # SQLite v1 DDL (6 tables + 6 indexes)
│   │   ├── vault.ts              # expo-secure-store wrapper (web uses ephemeral in-memory Map)
│   │   ├── types.ts              # SecretSlot metadata, record types, defaults
│   │   ├── repositories/         # projectsRepo, threadsRepo, messagesRepo, checkpointsRepo, settingsRepo
│   │   └── index.ts              # Barrel exports
│   └── theme/                    # Design tokens
│       ├── tokens.ts             # colors, spacing, radii, typography, layout, monoTextStyle, innerEdgeHighlight
│       └── index.ts              # Barrel exports
├── app.json                      # Expo config (scheme: callisto, dark UI, plugins, typedRoutes)
├── babel.config.js               # Babel preset/plugin config
├── metro.config.js               # Metro bundler config
├── tsconfig.json                 # TypeScript config
├── package.json                  # Dependencies & scripts
├── package-lock.json             # Locked dependency graph
├── .env.example                  # Optional CI signing env vars (no secrets)
├── .gitignore                    # Ignores node_modules, native dirs, .env, keystores, dist
└── README.md                     # Project overview & setup instructions
```

---

## 4. Architecture Overview

### Screens & Navigation (`app/`)
- Uses `expo-router` (`~58.1.1`) with `typedRoutes: true` and a 4-tab layout in `app/_layout.tsx` (`index` = Canvas, `workspace` = Files, `preview` = Preview, `control` = Control).
- Custom floating `BottomNavBar` replaces the default tab bar and hides when `ChromeContext.tabBarHidden` is true (e.g., when keyboard is visible).
- `RootLayout` initializes SQLite before mounting tabs, injects Google Fonts and obsidian CSS rules on web, and shows a Retry screen if DB init fails.

### State Management
- **No global store library** (no Zustand/Redux/Context data store).
- Each screen holds local `React.useState` / `useRef` state and reloads from SQLite repositories inside `useFocusEffect` when switching tabs.
- Only `ChromeContext` (`src/components/ChromeContext.tsx`) exists as shared UI context (controls `tabBarHidden`).

### Data Layer (`src/storage/`)
- `expo-sqlite` database `callisto.db`, initialized with `PRAGMA journal_mode = WAL;` (native only) and `PRAGMA foreign_keys = ON;`.
- Uses `withExclusiveTransactionAsync` on native and `withTransactionAsync` on web (`runTransaction()` in `db.ts`).
- Schema version `1` (`src/storage/schema.ts`) defines **6 tables** and **6 indexes**:
  1. `app_settings` (`key` PK, `value`, `updated_at`) — model routing, default `AGENT.md` rules, MCP server configs (URLs/metadata only, no tokens).
  2. `projects` (`id` PK, `name`, `repo_full_name`, `default_branch`, `agent_rules`, `preview_url`, `created_at`, `updated_at`).
  3. `threads` (`id` PK, `project_id` FK → `projects` `ON DELETE SET NULL`, `title`, `created_at`, `updated_at`).
  4. `messages` (`id` PK, `thread_id` FK → `threads` `ON DELETE CASCADE`, `role`, `content`, `model`, `provider`, `input_tokens`, `output_tokens`, `latency_ms`, `est_cost_usd`, `created_at`).
  5. `tool_calls` (`id` PK, `message_id` FK → `messages`, `thread_id` FK → `threads`, `tool_name`, `risk_level`, `args_json`, `result_json`, `status`, `created_at`, `updated_at`).
  6. `agent_checkpoints` (`id` PK, `thread_id` FK → `threads`, `phase`, `step_index`, `state_json`, `external_run_id`, `status`, `updated_at`).
- Vault (`src/storage/vault.ts`): stores API keys and GitHub PAT under `callisto.secret.<slot>` in `expo-secure-store` (`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`). On web, falls back to an ephemeral in-memory `Map` (never `localStorage`).

### Provider Layer (`src/providers/`)
- `src/providers/client.ts`: `streamChatCompletion()` resolves primary + optional fallback target(s) from SQLite `settingsRepo.getModelRoutingConfig()`, expands OpenRouter `auto:free` into ranked candidate models (`resolveOpenRouterAutoCandidates`), retries transient errors with jittered exponential backoff (`DEFAULT_MAX_RETRIES = 2`, `BASE_BACKOFF_MS = 450`, `MAX_BACKOFF_MS = 6000`), and switches fallback models **only while `state.content.length === 0`** to avoid duplicating or splicing streamed output.
- `src/providers/sse.ts`: `postSseStream()` streams via `expo/fetch` with chunked parsing via `createSseLineParser()`.
- Adapters (`src/providers/adapters/`):
  - `openaiCompat.ts` — OpenRouter, Groq, OpenAI, Custom endpoints.
  - `gemini.ts` — Google Gemini (`:streamGenerateContent?alt=sse`), sends API key via `x-goog-api-key` header (not query string).
  - `anthropic.ts` — Anthropic Messages API (`anthropic-version: 2023-06-01`), sends API key via `x-api-key` header.
- Default models (`PROVIDER_DEFAULTS` in `src/providers/types.ts`): OpenRouter `auto:free`, Gemini `gemini-2.5-flash`, Groq `llama-3.3-70b-versatile`, OpenAI `gpt-4o-mini`, Anthropic `claude-sonnet-4-20250514`, Custom `gpt-4o-mini`.

### GitHub Integration (`src/cloud/`)
- `github.ts`: direct `fetch` calls to `https://api.github.com` (`X-GitHub-Api-Version: 2022-11-28`) with Bearer PAT from `getSecret('github_pat')`.
  - `getRepoTree()` fetches recursive tree and filters out `node_modules/`, `.next/`, `.git/`, `.expo/`, `dist/`, `build/`, lockfiles, and binary extensions.
  - `readFile()` fetches file contents and decodes UTF-8 base64 safely for Hermes (`base64.ts`).
  - `commitFilesAtomic()` performs the 6-step Git Data API flow (`GET ref` → `GET commit` → `POST blobs` → `POST tree` → `POST commit` → `PATCH ref` with `force: false`).
- `patcher.ts`: strict exact-match `applySearchReplacePatch()` (fails loudly on missing or ambiguous matches) and `buildUnifiedDiff()` (LCS diff capped at `MAX_LCS_LINES = 600` before falling back to prefix/suffix diff to avoid stalling the JS thread).
- `tools.ts`: `registerCloudTools()` defines 5 tools: `list_repo_files` (`read`), `read_repo_file` (`read`), `propose_file_patch` (`write`, `requiresApproval: true`), `commit_repo_changes` (`write`, `requiresApproval: true`), `check_ci_status` (`read`).

### MCP Client (`src/mcp/`)
- `client.ts`: `McpClient` implements Streamable HTTP JSON-RPC 2.0 (`POST`) with `MCP_PROTOCOL_VERSION = '2025-03-26'`, session tracking via `Mcp-Session-Id`, `20_000ms` timeout, paginated `tools/list` (capped at `MAX_TOOL_PAGES = 10`), and SSE response parsing fallback via `createSseLineParser`.
- `storage.ts`: persists server configs in SQLite `app_settings` (`mcpServers`); validates URLs allow only `http:` / `https:`; stores optional tokens strictly in `expo-secure-store` under `callisto.mcp.<serverId>`.
- `bridge.ts`: `classifyMcpToolRisk()` classifies tools as `destructive`, `write`, or `read` using `annotations` hints and regex name patterns (defaulting conservatively to `write` when ambiguous). `registerMcpTools()` namespaces tools as `mcp_<serverId>_<toolName>` and sets `requiresApproval: riskLevel !== 'read'`.

### Build-Poll / Self-Healing Retry Loop (`src/cloud/ciPoller.ts`)
- `getLatestWorkflowRun()` fetches the latest Actions run for a branch (`per_page=1`).
- `getFailedRunErrorSnippet()` inspects failed/cancelled/timed-out jobs, fetches raw job logs if PAT allows, and trims to the last `MAX_LOG_LINES = 80` lines / `MAX_LOG_CHARS = 4000` chars.
- `pollCiUntilDone()` polls with abort support (default `intervalMs = 5000`, `timeoutMs = 300_000`) and updates `agent_checkpoints` status to `waiting_ci` / `completed` / `failed`.
- `MAX_SELF_HEAL_RETRIES = 3` is exported, **but there is no orchestrator loop anywhere calling `pollCiUntilDone()` or retrying on CI failure**.

---

## 5. Core Agent Loop (Intended vs. Actual)

### Intended Loop (Library Modules — Currently Unwired)
1. **Prompt → Spec Gate**: `detectUiBuildPrompt()` / `createDefaultDesignSpec()` (`src/agent/specGate.ts`).
2. **Rules & Context**: `loadActiveAgentRules()` + `buildSystemPrompt()` (`src/agent/rules.ts`) → `compressContextMessages()` (`src/agent/context.ts`).
3. **Bounded ReAct Loop**: `runAgentTurn()` (`src/agent/harness.ts:159`), capped by `DEFAULT_MAX_STEPS = 8` / `MAX_ALLOWED_STEPS = 20`.
4. **Model Call**: `streamChatCompletion()` (`src/providers/client.ts:301`) with `tools: toolDefinitions`.
5. **Tool Call Parsing & Repair**: `parseAndRepairToolArgs()` (`src/agent/schemaRepair.ts`) with `allowModelRepair: true`.
6. **Approval Gate**: `requiresUserApproval()` (`src/agent/harness.ts:105`) pauses `write` / `destructive` tools, persists `tool_calls` as `pending` and `agent_checkpoints` as `waiting_approval`, and awaits `onApprovalRequired(pendingApproval)`. Resuming standalone uses `resolvePendingToolCall()` (`src/agent/harness.ts:513`).
7. **Tool Execution**: `registry.executeTool()` calls handlers registered via `registerCloudTools()` (`src/cloud/tools.ts:27`) or `registerMcpTools()` (`src/mcp/bridge.ts:107`).
8. **Patch & Diff Review**: `applySearchReplacePatch()` + `buildUnifiedDiff()` (`src/cloud/patcher.ts`).
9. **Atomic Commit**: `commitFilesAtomic()` (`src/cloud/github.ts:349`).
10. **CI Poll & Self-Heal**: `pollCiUntilDone()` + `getFailedRunErrorSnippet()` (`src/cloud/ciPoller.ts:145`, `:89`) — **no retry loop calls this yet**.

### Actual Runtime Path (`app/index.tsx` & `app/workspace.tsx`)
- In `app/index.tsx`, `handleSend()` runs the Design Spec Gate if `detectUiBuildPrompt()` matches, then calls `executeSend()`.
- `executeSend()` creates a per-turn `ToolExecutor` via `createToolRegistry()`, registers `registerCloudTools()` (with staged patch store + `onCiStatus` + `onPreviewUrl`) and `registerMcpTools()` for enabled servers (session-cached), and calls `runAgentTurn()` with `maxSteps: 20` when a repo is connected.
- `propose_file_patch` is `read` (no approval) and stages a `StagedPatch` (`{ id, path, baseSha, afterContent, diff }`) per thread. `commit_repo_changes` is `write` + approval, verifies each file's `baseSha` before committing, enforces `MAX_SELF_HEAL_RETRIES = 3`, and renders real unified diffs inside `ApprovalSheet`.
- After a commit, the system prompt instructs the model to call `wait_for_ci(sha)`, which polls check runs, commit statuses, and deployments (saving `environment_url` as `preview_url`).
- `handleApproveToolCall()` / `handleRejectToolCall()` resolve the in-memory `approvalResolverRef` Promise so the ReAct loop continues cleanly without restarting.
- In `app/workspace.tsx`, manual file edits can be committed directly via `commitFilesAtomic()`, and CI status is fetched on demand via `getLatestWorkflowRun()`.

---

## 6. Design System

Defined in `src/theme/tokens.ts`:
- **Colors (Obsidian Monochrome)**:
  - Surfaces: `bg: #060608`, `surface: #0E0E12`, `surfaceElevated: #16161B`, `surfaceDock: #0A0A0D`
  - Borders: `border: rgba(255,255,255,0.06)`, `borderSubtle: 0.04`, `borderStrong: 0.10`, `borderActive: 0.20`, `innerHighlight: 0.08`, `outline: #1C1C22`, `outlineSubtle: #151519`, `outlineActive: #2E2E36`
  - Text: `textPrimary: #FFFFFF`, `textSecondary: #96969D`, `textMuted: #7A7A82`
  - Accent: `accent: #FFFFFF`, `accentInk: #060608`, `accentSubtle: rgba(255,255,255,0.08)`
  - Status: `statusSuccess: #10B981`, `statusWarning: #FBBF24`, `statusError: #FF5449` (with `0.12` alpha subtle tints)
- **Spacing**: `xs: 4`, `sm: 8`, `md: 12`, `lg: 16`, `page: 20`, `xl: 24`, `xxl: 24`, `xxxl: 32`, `section: 32`.
- **Radii**: `xs: 6`, `sm: 10`, `default: 14`, `md: 16`, `lg: 20`, `xl: 24`, `full: 9999`.
- **Layout**: `borderWidth: 1`, `hairlineWidth: 1`, `minTouchTarget: 44`, `screenPaddingX: 20`, `bottomNavHeight: 58`.
- **Typography**: On web, loads `Wix Madefor Display` (display), `Instrument Sans` (body), and `Spline Sans Mono` (mono) from Google Fonts in `app/_layout.tsx`. On native iOS/Android, uses system default fonts (`Menlo` on iOS / `monospace` on Android for code) with `tabular-nums` on numeric/meta styles.
- **Motion (`src/motion/springConfig.ts`)**:
  - `snappy`: `{ mass: 0.7, stiffness: 420, damping: 30 }`
  - `fluid`: `{ mass: 0.9, stiffness: 240, damping: 26 }`
  - `sheet`: `{ mass: 1, stiffness: 280, damping: 34, overshootClamping: true }`
  - `gentle`: `{ mass: 1.2, stiffness: 120, damping: 22 }`
  - Timings: `fadeFast: 140`, `fadeNormal: 200`, `idleBreathMs: 2400`, `thinkingMorphMs: 1100`, `buildingSweepMs: 1250`, `errorPulseMs: 900`.
  - Press scales: `default: 0.96`, `subtle: 0.98`.
- **Particle / Wave Visuals**:
  - `src/components/WaveMeshCanvas.tsx` — 4D Lissajous topographic wave mesh rendered on HTML5 Canvas inside a `WebView` (used on `app/index.tsx` line 915).
  - `src/components/FlowSphereCanvas.tsx` — 3D-projected volumetric particle sphere with filaments rendered on HTML5 Canvas inside a `WebView` (used on `src/components/WelcomeConnectView.tsx` line 279).
  - `src/motion/LivingIndicator.tsx` — Reanimated state dot (`idle`, `thinking`, `building`, `error`).

---

## 7. CI/CD (`.github/workflows/release.yml`)

- Triggers: pushes matching tag `v*` and manual `workflow_dispatch`.
- Runner: `ubuntu-latest`, Node `22`, Java `17` (Temurin).
- Steps:
  1. Checkout → Setup Node (npm cache) → Setup Java → Accept preinstalled Android SDK licenses.
  2. `npm ci` → `npx tsc --noEmit`.
  3. `npx expo prebuild --platform android --non-interactive` (generates native `android/` project on CI).
  4. Optional release signing using `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEYSTORE_ALIAS`, `ANDROID_KEY_PASSWORD` secrets. If any are missing, falls back to debug signing so sideloaded APKs still install.
  5. `./gradlew assembleRelease --no-daemon` inside `android/`.
  6. Copies APK to `callisto-${GITHUB_REF_NAME:-manual}.apk`, uploads as workflow artifact (30-day retention).
  7. On `refs/tags/v*`, publishes a GitHub Release via `softprops/action-gh-release@v2` with the APK attached and auto-generated release notes.

---

## 8. Known Bugs, Gaps, Tech Debt & Uncertainties

1. **Agent loop is disconnected from the UI**: `runAgentTurn`, `resolvePendingToolCall`, `registerCloudTools`, `registerMcpTools`, `pollCiUntilDone`, `getFailedRunErrorSnippet`, and `MAX_SELF_HEAL_RETRIES` are never imported in `app/`. Canvas (`app/index.tsx`) only runs plain streaming chat.
2. **Approval execution gap**: `handleApproveToolCall()` in `app/index.tsx:745` updates SQLite statuses but never executes the approved tool or resumes the agent turn.
3. **No self-healing CI retry orchestrator**: `ciPoller.ts` exports `MAX_SELF_HEAL_RETRIES = 3`, but nothing loops `commit -> poll -> extract snippet -> re-prompt -> retry`.
4. **Monolithic screen files**: `app/index.tsx` (1,627 lines), `app/control.tsx` (1,578 lines), and `app/workspace.tsx` (1,068 lines) mix data loading, persistence, modal UI, and styles in single files.
5. **No automated tests or linting**: No Jest/Vitest unit tests, no ESLint config, and CI only checks `tsc --noEmit` (not runtime behavior, `expo export`, or patcher/SSE edge cases).
6. **Version mismatch in MCP handshake**: `src/mcp/client.ts:215` sends `clientInfo.version: '0.1.0'` while `package.json` and `app.json` are at `0.2.1`.
7. **Over-gated read-only patch preview**: `propose_file_patch` in `src/cloud/tools.ts:123` is marked `riskLevel: 'write'` and `requiresApproval: true`, even though it only computes a diff in memory without modifying the repo.
8. **Plain-text HTTP allowed for MCP URLs**: `src/mcp/storage.ts:47` permits `http://` alongside `https://`, which could expose bearer tokens over unencrypted transport if misconfigured.
9. **Web secret storage is ephemeral**: `vault.ts` and `mcp/storage.ts` keep secrets in an in-memory `Map` on web (safe against `localStorage` leaks, but keys vanish on reload).
10. **Uncertain / unverified items**:
    - Native Android/iOS runtime behavior of `expo/fetch` streaming vs. XHR fallback and `WebView` canvas performance was not executed during this read-only packaging task.
    - No `android/` or `ios/` directories exist locally; native builds rely on `expo prebuild` in CI.
    - `custom` provider base URL validation and exact OpenAI-compat SSE edge cases in `src/providers/adapters/openaiCompat.ts` were not audited line-by-line during packaging.
    - No hardcoded secrets, `.env` files, keystores, `google-services.json`, or `.apk`/`.aab` files were present in the repo.

---

## 9. Security Notes

- **Key Storage**: Provider API keys, `github_pat`, and MCP auth tokens are stored via `expo-secure-store` using `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` (never written to SQLite). Masked previews only expose prefix + last 4 chars.
- **Outbound Network Destinations**: Zero Callisto backend. Requests go directly from the device to:
  - Configured AI provider base URLs (with `x-goog-api-key` for Gemini, `x-api-key` for Anthropic, Bearer auth for OpenAI-compat).
  - `https://api.github.com` (with Bearer PAT).
  - User-configured MCP server URLs (optional auth header from SecureStore).
  - `https://fonts.googleapis.com` (web only, for Stitch fonts in `app/_layout.tsx`).
- **Path & URL Safety**:
  - `assertSafeRelativePath()` (`src/cloud/github.ts:86`) strips leading slashes and rejects `..` and null bytes.
  - `normalizePreviewUrl()` (`app/preview.tsx:40`) allows only `http:` / `https:`.
  - `validateServerUrl()` (`src/mcp/storage.ts:36`) allows only `http:` / `https:`.
- **MCP Permission Gates**: `classifyMcpToolRisk()` (`src/mcp/bridge.ts:25`) checks server-provided hints (`destructiveHint`, `readOnlyHint`) and tool name regexes, defaulting conservatively to `write` (`requiresApproval: true`). Note that malicious servers could falsely set `readOnlyHint: true` to bypass approval gating.

---

## 10. Top 5 Weakest / Riskiest Areas

1. **Unwired Core Architecture**: README presents Callisto as a working end-to-end coding agent with MCP, atomic commits, and CI polling, but `app/index.tsx` bypasses `runAgentTurn()`, tools, approval execution, and `ciPoller.ts`. Reviewers must prioritize wiring these layers cleanly before adding features.
2. **Zero Automated Test Coverage**: Critical pure logic—`applySearchReplacePatch()`, `buildUnifiedDiff()`, `createSseLineParser()`, `parseAndRepairToolArgs()`, `classifyMcpToolRisk()`, and `commitFilesAtomic()`—has no unit tests.
3. **Oversized Screen Components**: `app/index.tsx` (1,627 lines), `app/control.tsx` (1,578 lines), and `app/workspace.tsx` (1,068 lines) are brittle to change and have no shared state layer or error boundaries.
4. **Trust & Transport Risks in MCP / Custom Endpoints**: Allowing `http://` MCP endpoints can leak bearer tokens in transit, and trusting server-declared `readOnlyHint: true` without user override could let an untrusted MCP server execute side effects without `ApprovalSheet`.
5. **WebView-Based Visuals (`WaveMeshCanvas` & `FlowSphereCanvas`)**: Running continuous 2D/3D-projected HTML5 Canvas animation loops inside `WebView` instances adds memory overhead, startup latency, and potential jank compared to native rendering or static/lightweight SVG fallbacks on low-end Android devices.

---

## 11. Phase 1.5 changes

Built on top of Phase 1 (which wired `runAgentTurn`, migration v2 tool-turn persistence, idle SSE timeouts, OpenRouter `auto:free` tool filtering, and MCP handshake/naming into `app/index.tsx`), Phase 1.5 hardens the agent loop against interruptions and stale state (no UI/theme changes):

1. **Unanswered tool calls & history safety net (`src/agent/harness.ts`)**:
   - Tracks `pendingToolCallsForStep` and `answeredToolCallIds` inside `runAgentTurn`. Whenever a turn exits with unanswered tool calls (abort, Stop during approval, `maxSteps`, or exception), `flushUnansweredToolCalls()` persists a synthetic `tool` message (`"Interrupted before this tool ran."`) with matching `toolCallId` and `toolName`.
   - Aborted streams no longer persist `toolCallsJson` from partially streamed tool calls (text only).
   - `toChatHistory()` inspects each assistant message's contiguous `tool`/`system` tail up to the next `user`/`assistant` message; if any tool call is unmatched, it drops both `toolCalls` (keeping assistant text if non-empty) and the partial matched tool rows.
2. **Abort during approval (`src/agent/harness.ts`, `app/index.tsx`)**:
   - When `onApprovalRequired` returns `null` or `signal.aborted` is true, `runAgentTurn` marks the persisted `tool_call` as `failed`, flushes unanswered tool calls, marks the checkpoint `failed`, and returns `status: 'aborted'` instead of `'waiting_approval'`.
   - `app/index.tsx` handles both `'aborted'` and `'waiting_approval'` by finalizing `LiveRunModal` as `cancelled`.
3. **Phantom approval cleanup (`app/index.tsx`)**:
   - `loadPendingApprovalForThread()` only surfaces a `pending` `tool_call` when `riskLevel` is `'write'` or `'destructive'` **and** `approvalResolverRef.current` is active.
   - All other `pending` tool calls found on app start or thread load are marked `'failed'` with result `"Interrupted"`, and a stale `'waiting_approval'` / `'running'` checkpoint is marked `'failed'`.
4. **SSE first-byte timeout (`src/providers/sse.ts`)**:
   - Raised default `firstByteTimeoutMs` from `15_000` to `40_000`. `idleTimeoutMs` remains `45_000`.
5. **MCP session-expiry retry (`src/mcp/bridge.ts`)**:
   - If `callTool` fails with HTTP `404` or a session-expired/invalid error (`isMcpSessionExpiredError`), `registerMcpTools`'s execute handler deletes that server's `sessionDiscoveryCache` entry, creates and initializes a fresh `McpClient`, refreshes the cache entry, and retries `callTool` once.

---

## 12. Phase 2 changes

Hardens edits, makes CI work across GitHub Actions / Vercel / Pages, upgrades Android release signing verification, and adds automated unit tests (no UI theme/visual changes):

1. **Quick fixes (Part A)**:
   - `src/agent/harness.ts`: checks `options.signal?.aborted` at the top of each tool-call iteration, flushing unanswered tool calls, marking checkpoint `failed`, and returning `'aborted'`.
   - `src/mcp/bridge.ts`: on session-expiry retry, reassigns outer `client = freshClient` so subsequent calls reuse the refreshed session.
   - `src/providers/client.ts`: caps OpenRouter `auto:free` candidates at `4` per request and emits `"Trying free model X/Y"` status messages.
   - `src/cloud/github.ts`: `assertSafeRelativePath` rejects only path segments equal to `".."`, and `encodeBranchPath` encodes branch names per segment in tree/ref URLs.
2. **Staged patches & ApprovalSheet diffs (Part B)**:
   - `src/cloud/tools.ts`: `propose_file_patch` is now `riskLevel: 'read'` (no approval), staging `{ id, path, baseSha, afterContent, diff }` in an in-memory per-thread store and returning `patchId` + diff text. `commit_repo_changes` accepts `{ message, patchIds?, creates?, deletes? }`, re-reads each patched file's `sha` to detect drift (`"file changed since proposal, propose again"`), and stays `write` + approval.
   - `src/components/ApprovalSheet.tsx`: renders real unified diffs (green additions, red deletions, monospace) plus created and deleted paths for `commit_repo_changes` instead of raw JSON.
3. **CRLF line-ending preservation (Part C)**:
   - `src/cloud/patcher.ts`: detects CRLF in `originalContent`, normalizes file content and search/replace blocks to LF for exact matching, uses slice concatenation (preserving literal `"$&"`), and restores CRLF in output when original used CRLF.
4. **CI for Vercel, Pages & Actions (Part D)**:
   - `src/cloud/ciPoller.ts`: adds `waitForCommitChecks(owner, repo, sha, options)` polling `check-runs`, `status`, and `deployments?sha={sha}`. Returns `{ state: 'none' }` if no CI reports within 60s; extracts bounded Actions job log snippets or Vercel status description + `target_url` on failure; surfaces `environment_url` preview URLs. `getLatestWorkflowRun` now accepts optional `headSha`.
   - `src/cloud/tools.ts`: adds read tool `wait_for_ci(sha)`, enforces `MAX_SELF_HEAL_RETRIES = 3` (max 4 commits per turn), and returns commit `sha` from `commit_repo_changes`.
   - `src/agent/rules.ts`: instructs the model to use `propose_file_patch` → `commit_repo_changes` → `wait_for_ci`.
   - `app/index.tsx`: wires `onCiStatus` (elapsed time in `LiveRunModal`), `onPreviewUrl` (persists `preview_url` to project), `stagedPatches` to `ApprovalSheet`, and `maxSteps: 20` when a repo is connected.
5. **Release build hardening (Part E)**:
   - `app.config.js`: sets `android.versionCode` from `GITHUB_RUN_NUMBER` when available.
   - `.github/workflows/release.yml`: runs `npm test` before building, patches `android/app/build.gradle` with `signingConfigs.release` reading `MYAPP_UPLOAD_*`, runs `apksigner verify --print-certs`, writes cert SHA-256 to `$GITHUB_STEP_SUMMARY`, and fails if release secrets were provided but the APK is still debug-signed.
6. **Unit tests (Part F)**:
   - Extracted pure modules: `src/providers/sseParser.ts` (re-exported from `sse.ts`), `src/agent/history.ts` (`toChatHistory`, re-exported from `harness.ts` & `agent/index.ts`), and `src/mcp/naming.ts` (`buildMcpToolName`, re-exported from `bridge.ts` & `mcp/index.ts`).
   - Added `tsx` devDependency, `"test": "tsx --test tests/*.test.ts"` script, and 4 test files (`tests/patcher.test.ts`, `tests/sseParser.test.ts`, `tests/harness.test.ts`, `tests/mcpNaming.test.ts`). All **12/12 tests pass** alongside `npx tsc --noEmit`.

---

## 13. Phase 2.5 changes

Closes remaining edit-safety, CI polling, and release-build gaps (no UI theme changes):

1. **Create guards & duplicate path rejection (`src/cloud/tools.ts`, `src/cloud/stagedPatches.ts`)**:
   - `commit_repo_changes` verifies every `creates` path via `readFile` and only proceeds on `404`; existing files fail with `"<path> already exists; use propose_file_patch"`.
   - Rejects duplicate paths across `patchIds`, `creates`, and `deletes`.
2. **Patch stacking (`src/cloud/stagedPatches.ts`, `src/cloud/tools.ts`)**:
   - When `propose_file_patch` runs on a path that already has a staged patch in the thread, it applies the new patches on top of that staged `afterContent`, preserves the original `baseSha`, replaces the old staged entry, and returns the new `patchId`.
3. **ApprovalSheet `creates` preview & sensitive path chips (`src/components/ApprovalSheet.tsx`)**:
   - Renders `creates` file content in monospace (first 40 lines, tap to expand) with a `"new file"` label.
   - Displays a warning chip for paths under `.github/` or root-level `package.json`, `*.env*`, `*.yml`, or `*.yaml`.
4. **Hardened CI polling (`src/cloud/ciCore.ts`, `src/cloud/ciPoller.ts`)**:
   - Also polls `GET /actions/runs?head_sha=<sha>` and treats non-completed runs as pending (and failed conclusions as failure).
   - Requires **2 consecutive green polls >= 10s apart** before returning `success`.
   - Reports failed latest deployment statuses with `description` and `target_url`, and returns `success` when a deployment succeeded with `environment_url` and no checks/statuses exist.
   - Fetches deployments only every 3rd poll (`pollIndex % 3 === 1`).
5. **Per-project "no CI" memory (`app/index.tsx`, `src/cloud/tools.ts`, `src/storage/types.ts`)**:
   - Persists `noCiProjects` in `app_settings` on the first `'none'` result, shortening the grace window from `60s` to `15s` on subsequent commits, and clears the flag if any later commit reports checks.
6. **Release build hardening (`app.config.js`, `.github/workflows/release.yml`)**:
   - `app.config.js` sets `android.versionCode = GITHUB_RUN_NUMBER + 100`.
   - Gradle patch step throws (non-zero exit) if either regex replacement fails to modify `android/app/build.gradle`.
7. **Mixed line-ending guard (`src/cloud/patcher.ts`)**:
   - Returns `{ ok: false, error: "File has mixed line endings; edit manually." }` if a file contains both bare LF and CRLF.
8. **Unused export cleanup (`src/cloud/tools.ts`, `src/cloud/index.ts`)**:
   - Removed unused `clearStagedPatchesForThread` export.
9. **Unit tests (`tests/`)**:
   - Added tests for mixed line endings (`tests/patcher.test.ts`), stacked patches, duplicate paths, and `creates` 404/exists checks (`tests/stagedPatches.test.ts`), plus 2-poll green stability, deployment polling cadence, and deployment failure reporting (`tests/ciCore.test.ts`). All **18/18 tests pass** alongside `npx tsc --noEmit`.

---

## 14. Phase 3 changes

Implements PR-first commits, cached repo search tools, the patch ladder, model trust guardrails, placeholder app assets, and paused particle canvases (no UI theme or design-system rewrites):

1. **PR-first commits (`src/cloud/prCore.ts`, `src/cloud/github.ts`, `src/cloud/tools.ts`, `src/storage/schema.ts`, `src/storage/repositories/projectsRepo.ts`, `app/control.tsx`, `app/preview.tsx`, `app/index.tsx`)**:
   - SQLite migration v3 adds `commit_straight_to_main` (default `0` / OFF), `repo_is_private`, and active PR metadata columns (`active_pr_number`, `active_pr_url`, `active_pr_branch`, `active_pr_title`, `active_pr_sha`) to `projects`.
   - `commit_repo_changes` creates branch `callisto/<short-slug>-<4 char id>` from the default branch head, commits atomically there, opens a pull request (title = commit message, body = changed files + plan), and returns `{ prUrl, sha }`.
   - `wait_for_ci` polls the commit/branch `sha` returned by `commit_repo_changes`.
   - Added per-project **"Commit straight to main"** switch in Control Hub (default OFF). When ON, commits go directly to the default branch.
   - Preview tab surfaces the active PR with **Merge** (squash merge via API) and **Close** (closes PR and deletes branch) buttons, both gated by confirmation alerts.
2. **Search tools (`src/cloud/searchCore.ts`, `src/storage/repositories/blobCacheRepo.ts`, `src/cloud/tools.ts`, `src/agent/rules.ts`)**:
   - Added read-level, no-approval tools `glob_repo(pattern)` and `grep_repo(pattern, glob?, maxResults=50)`.
   - Fetches and caches the recursive git tree once per head SHA; caches text blobs under 200 KB by blob SHA in SQLite (`repo_blobs`).
   - `grep_repo` runs over cached text only, reports how many files could not be scanned, returns `path:line: context`, and caps total output at 8 KB.
   - Updated `CALLISTO_CORE_IDENTITY` in `src/agent/rules.ts` to search with `glob_repo` / `grep_repo` before reading whole files.
3. **Patch ladder (`src/cloud/patcher.ts`)**:
   - Step 1: exact match (rejects ambiguous matches).
   - Step 2: whitespace-tolerant match (collapses runs of spaces/tabs, ignores trailing whitespace; rejects ambiguous matches).
   - Step 3: fails with the 3 nearest lines by Dice-bigram similarity so the model can retry.
   - Preserves CRLF normalization/restoration and mixed line-ending rejection.
4. **Model trust (`src/providers/models.ts`, `src/components/ModelPickerSheet.tsx`, `app/control.tsx`, `app/workspace.tsx`, `app/index.tsx`)**:
   - Free OpenRouter models display `"Prompts may be used for training"` in `ModelPickerSheet` unless explicitly marked `allowsTraining: false`.
   - Connecting a private repo persists `repoIsPrivate` and re-displays the training warning across Control, Workspace, Command Canvas, and the model picker banner.
   - Starting an agent turn on a model whose `supportsTools` is `false` is blocked with a clear plain-language error banner.
5. **Polish (`assets/`, `app.json`, `src/components/FlowSphereCanvas.tsx`, `src/components/WaveMeshCanvas.tsx`, `src/components/WelcomeConnectView.tsx`, `app/index.tsx`)**:
   - Generated obsidian (`#060608`) placeholder PNGs for `assets/icon.png`, `assets/adaptive-icon.png`, and `assets/splash.png`, referenced in `app.json`, with `assets/TODO_ART.md` noting final art specs.
   - `FlowSphereCanvas` and `WaveMeshCanvas` accept `paused` (wired to screen focus via `useFocusEffect`) and listen to `AppState` / `document.visibilityState` to cancel and resume `requestAnimationFrame` cleanly.
6. **Tests & verification (`tests/patcher.test.ts`, `tests/prCore.test.ts`)**:
   - Added unit tests for the whitespace-tolerant patch ladder, ambiguous tolerant matches, 3 nearest-line diagnostics, CRLF preservation, `buildCallistoBranchName`, `buildPrBody`, `matchGlob`, `grepOverCachedFiles`, and `capOutputUtf8`.
   - `tsc --noEmit` passed with 0 errors and `npm test` passed **30/30 tests**.

---

## 15. Phase 3.5 changes

Fixes to Phase 3 (no UI theme changes):

1. **Lazy blob prefetch for `grep_repo` (`src/cloud/searchCore.ts`, `src/cloud/tools.ts`)**:
   - Added `isBinaryLikePath` and `prefetchMissingBlobs` (concurrency `6`, max `150` blobs per call, abortable via `AbortSignal`, skips files `> 200 KB` and binary-looking paths, saves each fetched text blob to `blobCacheRepo`).
   - `grep_repo` prefetches missing blobs before scanning on a fresh repo and reports `"scanned N of M files; narrow with glob"` whenever more files remain unfetched.
2. **One PR per turn & follow-up reuse (`src/cloud/prFlow.ts`, `src/cloud/github.ts`, `src/cloud/tools.ts`, `app/index.tsx`, `app/preview.tsx`)**:
   - Added in-memory per-thread `activeBranch` state (`getThreadActiveBranch`, `setThreadActiveBranch`, `clearThreadActiveBranch`, `clearActiveBranchByName`).
   - First commit in a turn creates `callisto/<slug>-<id>` and opens a PR; subsequent commits in the same turn reuse that branch and do **not** open another PR.
   - `list_repo_files`, `glob_repo`, `grep_repo`, `read_repo_file`, `propose_file_patch`, `check_ci_status`, and create/patch validation read from `activeBranch` when set, else the default branch (`wait_for_ci` polls the commit `sha`).
   - At the start of a new turn, `getPullRequestState` verifies whether the project's active PR is still open; if open, its branch is reused, otherwise the active PR and thread branch are cleared.
   - Merge/Close in the Preview tab calls `clearActiveBranchByName` to clear the thread's `activeBranch`.
3. **Cleanup on failure (`src/cloud/prFlow.ts`, `src/cloud/tools.ts`)**:
   - If `commitFilesAtomic` throws after creating a new branch, `deleteBranch` runs (best effort) and returns a clear error.
   - If the commit succeeds but `createPullRequest` throws, the branch is kept and its name is returned so the model can retry only the PR step.
4. **One-tap repo suggestion chip (`app/index.tsx`)**:
   - Removed automatic repo connection when a GitHub URL appears in chat text; replaced with a one-tap `"Connect owner/repo?"` chip above the composer.
5. **Tests & verification (`tests/phase35.test.ts`)**:
   - Added tests for `prefetchMissingBlobs` (concurrency cap, binary/oversized skip, `maxBlobs` remaining count, abort), single-PR branch reuse within a turn, branch deletion on commit failure, keeping branch on PR-creation failure, and `clearActiveBranchByName`.
   - `tsc --noEmit` passed with 0 errors and `npm test` passed **37/37 tests**.

---

## 16. Phase 4a changes

Added the standalone pure-Node "deep mode" runner (`runner/`) and closed Phase 3.5 leftovers (no app UI changes):

0. **Phase 3.5 leftovers (`src/cloud/prFlow.ts`, `src/cloud/tools.ts`)**:
   - Added `open_pull_request` tool: opens a PR for the thread's `activeBranch` when `prNumber` is missing (title = last commit message, body via `buildPrBody`) and stores `prNumber` / `prUrl`.
   - Updated `commitWithPrFlow`'s reused-branch path to open the PR when `existingActiveBranch` has no `prNumber`.
   - `grep_repo` caps blob prefetch at `20` blobs per call when no GitHub PAT is saved and notes that cap in the result summary.
1. **Standalone runner (`runner/src/`)**:
   - Own `runner/package.json` and `runner/tsconfig.json` (zero Expo/RN imports; excluded from root `tsconfig.json`).
   - `config.ts`: reads `task`, `mode` (`plan|build`), `provider`, `model`, optional `base_url`, `max_steps` (default 25), and secret `CALLISTO_MODEL_KEY`.
   - `llm.ts`: non-streaming OpenAI-compatible chat completions with tool calling (`openrouter`, `groq`, `openai`, `gemini`, `custom`). Returns a clear error for `anthropic` (out of scope for 4a).
   - `patcher.ts`: pure Node copy of `src/cloud/patcher.ts` kept in strict sync by parity tests.
   - `safety.ts`: secret masking (`maskSecrets`), subprocess env sanitization (`sanitizeEnv` strips `CALLISTO_MODEL_KEY`, `GITHUB_TOKEN`, `GH_TOKEN`, and matching values), and defense-in-depth `bash` deny-list (`rm -rf /`, `curl|sh`, `env`/`printenv`/`set`, `~/.ssh`, `/proc/*/environ`, secret references).
   - `checks.ts` & `tools.ts`: `glob`, `grep` (skips `.git`/`node_modules`), `read_file`, `edit_file` (runs fast `tsc --noEmit` if `tsconfig.json` exists), `write_file`, `bash` (sanitized env, 120s timeout, 16 KB output cap), and `run_checks` (`tsc`, `lint`, `test`, `build` from `package.json`).
   - `status.ts`, `git.ts`, `agent.ts`, `index.ts`: plan mode (read-only, writes `.callisto/plan.md`), build mode (reads `plan.md` if present, works on `callisto/<slug>-<id>`, max 3 repair loops per failing check, writes masked `.callisto/status.json` every step, pushes every 3 steps and at end, opens PR with `GITHUB_TOKEN` and prints the exact `"Allow GitHub Actions to create and approve pull requests"` guidance on 403).
2. **Action, workflow template & README (`runner/action.yml`, `runner/dist/index.cjs`, `templates/callisto-agent.yml`, `runner/README.md`)**:
   - `runner/action.yml` targets **`node24`** (current standard GitHub Actions JS runtime; runner v2.327.1+) pointing to bundled `dist/index.cjs` (40.6 KB built via `esbuild`).
   - `templates/callisto-agent.yml` exposes `workflow_dispatch` inputs with minimal permissions (`contents: write`, `pull-requests: write`).
   - `runner/README.md` documents the 3 manual setup steps, notes that the `bash` deny-list is defense in depth (not a sandbox), and notes that PRs opened with `GITHUB_TOKEN` do not trigger other workflows.
3. **Tests & verification (`runner/tests/runner.test.ts`, `tests/phase35.test.ts`)**:
   - App: `tsc --noEmit` passed with 0 errors; `npm test` passed **38/38 tests**.
   - Runner: `tsc --noEmit` passed with 0 errors; `npm test` passed **8/8 tests** (allow/deny list, env sanitization in real child process, secret masking & `status.json`, anthropic guard, patch ladder parity, step limit, and mock LLM HTTP server 3-step end-to-end edit in a temp git repo); `npm run build` bundled `runner/dist/index.cjs` cleanly.
