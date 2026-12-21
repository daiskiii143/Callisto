# Callisto Deep Mode Runner

Pure Node/TypeScript GitHub Actions runner (`node24`) for Callisto Deep Mode. Zero Expo or React Native dependencies.

## 3 Manual Setup Steps

1. **Add the workflow file**: Copy `templates/callisto-agent.yml` into your target repository at `.github/workflows/callisto-agent.yml` and replace `your-org/callisto/runner@v0.4.0` with the published action tag.
2. **Add `CALLISTO_MODEL_KEY` secret**: Go to **Settings → Secrets and variables → Actions → New repository secret**, name it `CALLISTO_MODEL_KEY`, and paste your OpenRouter / Groq / OpenAI / Gemini / custom API key.
3. **Enable PR creation for GitHub Actions**: Go to **Settings → Actions → General → Workflow permissions**, select **Read and write permissions**, and check **"Allow GitHub Actions to create and approve pull requests"**.

## Important Notes

- **Security / `bash` tool**: The `bash` tool runs with a sanitized environment (`CALLISTO_MODEL_KEY`, `GITHUB_TOKEN`, and matching secret values are stripped from the child env), a 120s timeout, a 16 KB output cap, and a command deny-list (`rm -rf /`, `curl|sh`, `env`/`printenv`/`set`, `~/.ssh`, `/proc/*/environ`). **The deny-list is defense in depth, not a sandbox.** Subprocesses still execute inside the ephemeral GitHub Actions runner VM.
- **No recursive CI triggers on `GITHUB_TOKEN` PRs**: Pull requests opened with `GITHUB_TOKEN` do **not** trigger other GitHub Actions workflows. Because of this, the runner runs the repository's detected checks (`tsc`, `lint`, `test`, `build` from `package.json`) itself before opening the PR.
- **Provider support (Phase 4a)**: Supports OpenAI-compatible chat completions with tool calling (`openrouter`, `groq`, `openai`, `gemini`, `custom`). `anthropic` is out of scope for Phase 4a and returns a clear error.
- **Status tracking**: After each step, the runner writes `.callisto/status.json` (`{ state, step, message, checks, updatedAt }`) with secrets masked, and commits/pushes progress every 3 steps and at the end of build mode.
- **Rebuilding the bundle**: Run `npm run build` inside `runner/` to regenerate `runner/dist/index.cjs` (commit `dist/` so the JS action runs without installing deps).
