# Callisto

Open-source, mobile-first AI coding and website-building agent built with **Expo 58**, **React Native 0.88**, and **TypeScript**.

Callisto is a thin, zero-server shell: you bring your own API keys (BYOK), store them encrypted on-device, stream directly from AI providers, patch real GitHub repositories atomically, and preview deployed sites live on your phone — with zero subscription or backend hosting costs.

## Architecture

Callisto splits work cleanly between the phone and free cloud infrastructure:

- **Mobile App (Expo + Reanimated 4 + SQLite)**: obsidian UI, calibrated spring physics, safe haptics, durable conversation/checkpoint storage, unified diff viewer, and live `WebView` preview.
- **Provider Engine (`src/providers/`)**: streaming SSE client preferring `expo/fetch` with progressive `XMLHttpRequest` fallback across OpenRouter, Gemini, Groq, OpenAI, Anthropic, and custom OpenAI-compatible endpoints — with jittered retries and automatic fallback model switching.
- **Agent Harness (`src/agent/`)**: structured `AGENT.md` rules + anti-slop **Design Spec Gate**, non-mutating sliding context compression, tool-call JSON repair, durable SQLite checkpoints, bounded `maxSteps` loop, and explicit approval gating.
- **Cloud Website Engine (`src/cloud/`)**: lightweight GitHub REST client (zero Octokit bloat) using the Git Data API for **single atomic multi-file commits**, strict search-and-replace patching, bounded GitHub Actions CI log polling, and Hermes-safe UTF-8 base64 handling.
- **Remote MCP (`src/mcp/`)**: Streamable HTTP / SSE JSON-RPC 2.0 client with conservative risk classification, namespaced tools (`mcp_<serverId>_<toolName>`), and a swipe-dismissible **Approve / Reject** bottom sheet.

```text
app/
  _layout.tsx      # GestureHandlerRootView, SafeAreaProvider, SQLite init, floating tabs
  index.tsx        # Command Canvas (threads, streaming, Spec Gate, ApprovalSheet)
  workspace.tsx    # GitHub repo picker, searchable tree, file viewer, unified diff, CI status
  preview.tsx      # Live WebView preview with Mobile/Desktop spring toggle
  control.tsx      # BYOK vault, routing, AGENT.md rules, MCP servers, Doctor, Traces & Cost
src/
  theme/           # Obsidian tokens, spacing, radii, typography, monospace helpers
  motion/          # Calibrated springs, safe haptics, LivingIndicator
  components/      # SurfaceCard, SpringButton, ExpandablePill, BottomNavBar, ApprovalSheet, TraceInspector
  storage/         # expo-secure-store vault + WAL-mode expo-sqlite schema & repos
  providers/       # SSE transport, OpenAI-compat / Gemini / Anthropic adapters, retry/fallback router
  agent/           # Rules, context compressor, JSON repair, Spec Gate, ToolRegistry & ReAct runner
  cloud/           # GitHub REST client, UTF-8 base64, strict patcher, CI poller, cloud tools
  mcp/             # Remote JSON-RPC 2.0 client, SecureStore tokens, risk classifier, harness bridge
```

## Free Cloud Workflow ($0 Backend)

1. Push website edits to a GitHub repository via Callisto's atomic commit API.
2. Let **GitHub Pages**, **Vercel Hobby**, or **Netlify Free** build and deploy automatically on push.
3. Inspect CI status inside **Files** and open the deployed URL live inside **Preview** (Mobile or Desktop mode).

## Download & Install (Android APK)

No Play Store or paid Expo EAS plan required:

1. Open the repository's **Releases** page on GitHub.
2. Download the latest `callisto-vX.Y.Z.apk` asset onto your Android device.
3. Open the file and allow **Install unknown apps** when prompted.

> Builds run automatically via [`.github/workflows/release.yml`](.github/workflows/release.yml) on every `v*` tag push (and manually via `workflow_dispatch`). If `ANDROID_KEYSTORE_BASE64` / password / alias secrets are not configured, the workflow falls back to debug signing so sideloaded APKs still install cleanly.

## Quick Setup

Open the **Control** tab in Callisto:

1. **AI Provider Key (Free Tiers Supported)**
   - **OpenRouter**: create a key at `https://openrouter.ai/keys` and pick a free-tier model (default: `deepseek/deepseek-chat:free`).
   - **Gemini**: create a key in Google AI Studio (`https://aistudio.google.com/apikey`) and use `gemini-2.5-flash`.
   - **Groq**: fast inference keys at `https://console.groq.com/keys`.
   - Optionally configure a **Fallback Provider & Model** for automatic rate-limit failover.
2. **GitHub Personal Access Token (Fine-Grained)**
   - Create a token in GitHub **Settings → Developer settings → Fine-grained tokens**.
   - Grant repository access with:
     - **Contents**: Read and write (trees, file reads, atomic commits)
     - **Actions**: Read (CI run status and failure snippets)
     - **Metadata**: Read (mandatory default)
3. **Optional Remote MCP Servers**
   - Add any HTTP or SSE MCP endpoint URL under **MCP servers**.
   - Optional bearer/API tokens are stored strictly in `expo-secure-store`, never in SQLite.
   - Tap **Discover Tools** to verify connectivity and inspect tool counts.
4. **Verify Health**
   - Run **Test Active AI Provider** and **Test GitHub Token** inside **Diagnostics**.

## Local Development

```bash
npm install
npx expo start
```

Verify types and production JS bundles:

```bash
npx tsc --noEmit
npx expo export --platform ios --platform android --output-dir .expo-verify-dist
```

To trigger a free Android `.apk` release on GitHub Actions:

```bash
git tag v0.1.0
git push origin v0.1.0
```

## Security Model

- **On-device encryption**: API keys, GitHub PATs, and MCP auth tokens are stored via `expo-secure-store` (`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`). Raw secrets are never written to SQLite, logs, or URL query strings.
- **No central backend**: requests go directly from your device to your chosen AI provider, GitHub API, and configured MCP endpoints.
- **Explicit permission gate**: tools marked `write` or `destructive` (including `propose_file_patch`, `commit_repo_changes`, and ambiguous MCP tools) persist as `pending` in SQLite and pause behind the swipe-dismissible **ApprovalSheet** until you explicitly tap **Approve**.
- **Path & input safety**: GitHub commits reject path traversal (`..` / leading `/`), preview URLs allow only `http://` / `https://`, and tool-call loops are capped by `maxSteps`.

## License

MIT
