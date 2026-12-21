"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/git.ts
var import_node_child_process = require("node:child_process");

// src/safety.ts
var SENSITIVE_ENV_KEYS = /* @__PURE__ */ new Set([
  "CALLISTO_MODEL_KEY",
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "OPENAI_API_KEY",
  "OPENROUTER_API_KEY",
  "GROQ_API_KEY",
  "GEMINI_API_KEY",
  "ANTHROPIC_API_KEY"
]);
var SENSITIVE_ENV_PREFIXES = [
  "ACTIONS_",
  "INPUT_CALLISTO_",
  "GITHUB_TOKEN"
];
function maskSecrets(text, secrets) {
  let out = text;
  for (const secret of secrets) {
    const trimmed = secret?.trim();
    if (!trimmed || trimmed.length < 4) {
      continue;
    }
    out = out.split(trimmed).join("***");
  }
  return out;
}
function sanitizeEnv(env, secretValues = []) {
  const cleanSecrets = secretValues.map((s) => s?.trim()).filter((s) => Boolean(s && s.length >= 4));
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === void 0) continue;
    const upper = key.toUpperCase();
    if (SENSITIVE_ENV_KEYS.has(upper)) continue;
    if (SENSITIVE_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix))) continue;
    if (cleanSecrets.some((sec) => value.includes(sec))) continue;
    out[key] = value;
  }
  return out;
}
var DENY_PATTERNS = [
  {
    pattern: /\brm\s+(?:-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)\s+\/(?:\s|$|\*)/i,
    reason: "Destructive root filesystem deletion is blocked."
  },
  {
    pattern: /\b(?:curl|wget)\b[^|;\n]*\|\s*(?:sh|bash|zsh)\b/i,
    reason: "Piping remote scripts directly into a shell is blocked."
  },
  {
    pattern: /(?:^|[;&|\n]\s*)(?:env|printenv|export\s+-p|set)\s*(?:$|[;&|\n>])/i,
    reason: "Environment dump commands are blocked."
  },
  {
    pattern: /(?:~|\$HOME|\/root|\/home\/[^/\s]+)\/\.ssh\b/i,
    reason: "Access to ~/.ssh is blocked."
  },
  {
    pattern: /\/proc\/[^/\s]+\/environ\b/i,
    reason: "Reading /proc/*/environ is blocked."
  },
  {
    pattern: /\b(?:CALLISTO_MODEL_KEY|GITHUB_TOKEN|GH_TOKEN)\b/,
    reason: "Referencing runner secrets in bash commands is blocked."
  }
];
function checkBashCommandAllowed(command) {
  const trimmed = command.trim();
  if (!trimmed) {
    return { allowed: false, reason: "Command cannot be empty." };
  }
  for (const rule of DENY_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
      return { allowed: false, reason: rule.reason };
    }
  }
  return { allowed: true };
}

// src/git.ts
function randomFourCharId() {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 4; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)] ?? "0";
  }
  return out;
}
function buildRunnerBranchName(task, idOverride) {
  const slug = task.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/g, "") || "task";
  const id = (idOverride || randomFourCharId()).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 4);
  return `callisto/${slug}-${id || "0000"}`;
}
function runGit(cwd, args, secrets) {
  try {
    return (0, import_node_child_process.execFileSync)("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    }).trim();
  } catch (error) {
    const err = error;
    throw new Error(maskSecrets(err.stderr || err.message || "git failed", secrets));
  }
}
function getCurrentBranch(cwd, secrets) {
  return runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"], secrets) || "main";
}
function createAndCheckoutBranch(cwd, branch, secrets) {
  runGit(cwd, ["checkout", "-B", branch], secrets);
}
function hasWorkingTreeChanges(cwd, secrets) {
  return runGit(cwd, ["status", "--porcelain"], secrets).length > 0;
}
function stageAndCommitAll(cwd, message, secrets) {
  if (!hasWorkingTreeChanges(cwd, secrets)) {
    return false;
  }
  runGit(cwd, ["config", "user.name", "callisto-agent[bot]"], secrets);
  runGit(cwd, ["config", "user.email", "callisto-agent[bot]@users.noreply.github.com"], secrets);
  runGit(cwd, ["add", "-A"], secrets);
  runGit(cwd, ["commit", "-m", maskSecrets(message, secrets)], secrets);
  return true;
}
function pushBranch(cwd, branch, secrets) {
  try {
    runGit(cwd, ["remote", "get-url", "origin"], secrets);
  } catch {
    return false;
  }
  runGit(cwd, ["push", "-u", "origin", branch], secrets);
  return true;
}
async function openPullRequestOnGitHub(input) {
  if (!input.repository || !input.githubToken) {
    return {
      ok: false,
      error: "Missing GITHUB_REPOSITORY or GITHUB_TOKEN; skipping PR creation."
    };
  }
  const url = `https://api.github.com/repos/${input.repository}/pulls`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${input.githubToken}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      title: maskSecrets(input.title, input.secrets),
      body: maskSecrets(input.body, input.secrets),
      head: input.head,
      base: input.base
    })
  });
  if (!res.ok) {
    const text = maskSecrets(await res.text().catch(() => ""), input.secrets);
    if (res.status === 403 && /not permitted to create or approve pull requests/i.test(text)) {
      return {
        ok: false,
        error: 'GitHub denied PR creation (403). Enable repository setting: Settings \u2192 Actions \u2192 General \u2192 Workflow permissions \u2192 "Allow GitHub Actions to create and approve pull requests".'
      };
    }
    return {
      ok: false,
      error: `GitHub PR creation failed (HTTP ${res.status}): ${text.slice(0, 300)}`
    };
  }
  const data = await res.json();
  return {
    ok: true,
    prNumber: data.number,
    prUrl: data.html_url
  };
}

// src/llm.ts
var DEFAULT_BASE_URLS = {
  openrouter: "https://openrouter.ai/api/v1",
  groq: "https://api.groq.com/openai/v1",
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai"
};
function resolveChatCompletionsUrl(provider, baseUrlOverride) {
  if (provider === "anthropic") {
    throw new Error(
      'Provider "anthropic" is out of scope for Phase 4a (OpenAI-compatible providers only). Use openrouter, openai, groq, gemini, or custom.'
    );
  }
  const base = (baseUrlOverride?.trim() || DEFAULT_BASE_URLS[provider] || "").replace(
    /\/+$/,
    ""
  );
  if (!base) {
    throw new Error(
      `No base URL configured for provider "${provider}". Provide base_url for custom endpoints.`
    );
  }
  return base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
}
async function callOpenAiCompatibleChat(req) {
  const url = resolveChatCompletionsUrl(req.provider, req.baseUrl);
  const body = {
    model: req.model,
    messages: req.messages,
    stream: false
  };
  if (req.tools && req.tools.length > 0) {
    body.tools = req.tools;
  }
  if (typeof req.temperature === "number") {
    body.temperature = req.temperature;
  }
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${req.apiKey}`
  };
  if (req.provider === "openrouter") {
    headers["HTTP-Referer"] = "https://callisto.local";
    headers["X-Title"] = "Callisto Runner";
  }
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: req.signal
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `LLM request failed (HTTP ${res.status}): ${text.slice(0, 400)}`
    );
  }
  const json = await res.json();
  const choice = json.choices?.[0];
  const message = choice?.message;
  const toolCalls = (message?.tool_calls ?? []).filter((tc) => Boolean(tc.function?.name)).map((tc, idx) => ({
    id: tc.id || `call_${Date.now()}_${idx}`,
    type: "function",
    function: {
      name: tc.function?.name ?? "",
      arguments: tc.function?.arguments ?? "{}"
    }
  }));
  return {
    content: typeof message?.content === "string" ? message.content : "",
    toolCalls,
    finishReason: choice?.finish_reason ?? null
  };
}

// src/status.ts
var import_node_fs = __toESM(require("node:fs"), 1);
var import_node_path = __toESM(require("node:path"), 1);
function writeStatusJson(workspaceDir, status, secrets) {
  const dir = import_node_path.default.join(workspaceDir, ".callisto");
  import_node_fs.default.mkdirSync(dir, { recursive: true });
  const filePath = import_node_path.default.join(dir, "status.json");
  const payload = {
    state: status.state,
    step: status.step,
    message: maskSecrets(status.message, secrets),
    checks: status.checks,
    updatedAt: status.updatedAt ?? (/* @__PURE__ */ new Date()).toISOString(),
    ...status.branch ? { branch: status.branch } : {},
    ...status.prUrl ? { prUrl: status.prUrl } : {}
  };
  import_node_fs.default.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}
`, "utf8");
  return filePath;
}
function writePlanMarkdown(workspaceDir, content, secrets) {
  const dir = import_node_path.default.join(workspaceDir, ".callisto");
  import_node_fs.default.mkdirSync(dir, { recursive: true });
  const filePath = import_node_path.default.join(dir, "plan.md");
  import_node_fs.default.writeFileSync(filePath, `${maskSecrets(content.trim(), secrets)}
`, "utf8");
  return filePath;
}
function readPlanMarkdown(workspaceDir) {
  const filePath = import_node_path.default.join(workspaceDir, ".callisto", "plan.md");
  if (!import_node_fs.default.existsSync(filePath)) return null;
  return import_node_fs.default.readFileSync(filePath, "utf8");
}

// src/tools.ts
var import_node_child_process3 = require("node:child_process");
var import_node_fs3 = __toESM(require("node:fs"), 1);
var import_node_path3 = __toESM(require("node:path"), 1);

// src/checks.ts
var import_node_child_process2 = require("node:child_process");
var import_node_fs2 = __toESM(require("node:fs"), 1);
var import_node_path2 = __toESM(require("node:path"), 1);
var CHECK_TIMEOUT_MS = 12e4;
var MAX_CHECK_OUTPUT_CHARS = 4e3;
function trimOutput(raw, secrets) {
  const masked = maskSecrets(raw.trim(), secrets);
  if (masked.length <= MAX_CHECK_OUTPUT_CHARS) {
    return masked;
  }
  return `... (truncated)
${masked.slice(masked.length - MAX_CHECK_OUTPUT_CHARS)}`;
}
function runSingleCheck(cwd, name, command, secrets) {
  try {
    const out = (0, import_node_child_process2.execSync)(command, {
      cwd,
      env: sanitizeEnv(process.env, secrets),
      timeout: CHECK_TIMEOUT_MS,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 2 * 1024 * 1024
    });
    return {
      name,
      command,
      ok: true,
      output: trimOutput(out || "Passed.", secrets)
    };
  } catch (error) {
    const err = error;
    const combined = [err.stdout, err.stderr, err.message].filter(Boolean).join("\n");
    return {
      name,
      command,
      ok: false,
      output: trimOutput(combined || "Check failed.", secrets)
    };
  }
}
function detectChecks(workspaceDir) {
  const checks = [];
  const pkgPath = import_node_path2.default.join(workspaceDir, "package.json");
  const hasTsConfig = import_node_fs2.default.existsSync(import_node_path2.default.join(workspaceDir, "tsconfig.json"));
  let scripts = {};
  if (import_node_fs2.default.existsSync(pkgPath)) {
    try {
      const parsed = JSON.parse(import_node_fs2.default.readFileSync(pkgPath, "utf8"));
      scripts = parsed.scripts ?? {};
    } catch {
      scripts = {};
    }
  }
  if (typeof scripts.typecheck === "string") {
    checks.push({ name: "tsc", command: "npm run typecheck" });
  } else if (typeof scripts.tsc === "string") {
    checks.push({ name: "tsc", command: "npm run tsc" });
  } else if (hasTsConfig) {
    checks.push({ name: "tsc", command: "npx tsc --noEmit" });
  }
  if (typeof scripts.lint === "string") {
    checks.push({ name: "lint", command: "npm run lint" });
  }
  if (typeof scripts.test === "string") {
    checks.push({ name: "test", command: "npm test" });
  }
  if (typeof scripts.build === "string") {
    checks.push({ name: "build", command: "npm run build" });
  }
  return checks;
}
function runFastTypecheck(workspaceDir, secrets) {
  if (!import_node_fs2.default.existsSync(import_node_path2.default.join(workspaceDir, "tsconfig.json"))) {
    return null;
  }
  return runSingleCheck(workspaceDir, "tsc", "npx tsc --noEmit", secrets);
}
function runDetectedChecks(workspaceDir, secrets) {
  const detected = detectChecks(workspaceDir);
  if (detected.length === 0) {
    return {
      ok: true,
      results: [
        {
          name: "checks",
          command: "(none detected)",
          ok: true,
          output: "No tsc/lint/test/build scripts detected in package.json."
        }
      ]
    };
  }
  const results = detected.map(
    (check) => runSingleCheck(workspaceDir, check.name, check.command, secrets)
  );
  return {
    ok: results.every((r) => r.ok),
    results
  };
}

// src/patcher.ts
function countExactOccurrences(haystack, needle) {
  let count = 0;
  let offset = 0;
  while (true) {
    const idx = haystack.indexOf(needle, offset);
    if (idx === -1) {
      break;
    }
    count += 1;
    offset = idx + needle.length;
  }
  return count;
}
function clipSnippet(value, maxLen = 96) {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length > maxLen ? `${flat.slice(0, maxLen)}...` : flat;
}
function normalizeToLf(text) {
  return text.replace(/\r\n/g, "\n");
}
function restoreLineEndings(text, useCrlf) {
  return useCrlf ? text.replace(/\n/g, "\r\n") : text;
}
function hasMixedLineEndings(text) {
  const hasCrlf = text.includes("\r\n");
  if (!hasCrlf) {
    return false;
  }
  const withoutCrlf = text.replace(/\r\n/g, "");
  return withoutCrlf.includes("\n");
}
function normalizeLineWhitespace(line) {
  return line.replace(/[ \t]+$/g, "").replace(/[ \t]+/g, " ");
}
function splitLineSpans(text) {
  const spans = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") {
      spans.push({ start, end: i, text: text.slice(start, i) });
      start = i + 1;
    }
  }
  spans.push({ start, end: text.length, text: text.slice(start) });
  return spans;
}
function findWhitespaceTolerantMatches(haystack, needle) {
  const needleHasTrailingNewline = needle.endsWith("\n");
  const rawNeedleLines = needleHasTrailingNewline ? needle.slice(0, -1).split("\n") : needle.split("\n");
  const normNeedleLines = rawNeedleLines.map(normalizeLineWhitespace);
  const windowSize = normNeedleLines.length;
  if (windowSize === 0) {
    return [];
  }
  const spans = splitLineSpans(haystack);
  if (spans.length < windowSize) {
    return [];
  }
  const normHaystackLines = spans.map((span) => normalizeLineWhitespace(span.text));
  const matches = [];
  for (let i = 0; i <= normHaystackLines.length - windowSize; i += 1) {
    let matched = true;
    for (let j = 0; j < windowSize; j += 1) {
      if (normHaystackLines[i + j] !== normNeedleLines[j]) {
        matched = false;
        break;
      }
    }
    if (!matched) {
      continue;
    }
    const first = spans[i];
    const last = spans[i + windowSize - 1];
    if (!first || !last) {
      continue;
    }
    const end = needleHasTrailingNewline && last.end < haystack.length ? last.end + 1 : last.end;
    matches.push({ start: first.start, end });
  }
  return matches;
}
function lineSimilarity(a, b) {
  const left = normalizeLineWhitespace(a).trim().toLowerCase();
  const right = normalizeLineWhitespace(b).trim().toLowerCase();
  if (!left && !right) return 1;
  if (!left || !right) return 0;
  if (left === right) return 1;
  if (left.length < 2 || right.length < 2) {
    return left.includes(right) || right.includes(left) ? 0.5 : 0;
  }
  const bigrams = /* @__PURE__ */ new Map();
  for (let i = 0; i < left.length - 1; i += 1) {
    const bg = left.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) ?? 0) + 1);
  }
  let intersection = 0;
  for (let i = 0; i < right.length - 1; i += 1) {
    const bg = right.slice(i, i + 2);
    const count = bigrams.get(bg) ?? 0;
    if (count > 0) {
      bigrams.set(bg, count - 1);
      intersection += 1;
    }
  }
  const base = 2 * intersection / (left.length - 1 + (right.length - 1));
  const substringBoost = left.includes(right) || right.includes(left) ? 0.12 : 0;
  return Math.min(1, base + substringBoost);
}
function findNearestLines(content, search, limit = 3) {
  const queryLine = search.replace(/\r\n/g, "\n").split("\n").find((line) => line.trim().length > 0) ?? search;
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const scored = [];
  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i] ?? "";
    if (!text.trim()) {
      continue;
    }
    scored.push({
      line: i + 1,
      text,
      score: lineSimilarity(text, queryLine)
    });
  }
  scored.sort((a, b) => b.score - a.score || a.line - b.line);
  return scored.slice(0, limit);
}
function applySearchReplacePatch(originalContent, patches) {
  if (patches.length === 0) {
    return {
      ok: false,
      error: "No patches provided.",
      failedPatchIndex: -1,
      matchCount: 0
    };
  }
  if (hasMixedLineEndings(originalContent)) {
    return {
      ok: false,
      error: "File has mixed line endings; edit manually.",
      failedPatchIndex: -1,
      matchCount: 0
    };
  }
  const useCrlf = originalContent.includes("\r\n");
  let current = normalizeToLf(originalContent);
  for (let i = 0; i < patches.length; i += 1) {
    const patch = patches[i];
    if (!patch || !patch.search) {
      return {
        ok: false,
        error: `Patch #${i + 1} has an empty search block.`,
        failedPatchIndex: i,
        matchCount: 0
      };
    }
    const search = normalizeToLf(patch.search);
    const replace = normalizeToLf(patch.replace);
    const matchCount = countExactOccurrences(current, search);
    if (matchCount > 1) {
      return {
        ok: false,
        error: `Patch #${i + 1} search block is ambiguous (matched ${matchCount} locations): "${clipSnippet(search)}"`,
        failedPatchIndex: i,
        matchCount
      };
    }
    if (matchCount === 1) {
      const idx = current.indexOf(search);
      current = current.slice(0, idx) + replace + current.slice(idx + search.length);
      continue;
    }
    const tolerantMatches = findWhitespaceTolerantMatches(current, search);
    if (tolerantMatches.length > 1) {
      return {
        ok: false,
        error: `Patch #${i + 1} whitespace-tolerant match is ambiguous (matched ${tolerantMatches.length} locations): "${clipSnippet(search)}"`,
        failedPatchIndex: i,
        matchCount: tolerantMatches.length
      };
    }
    if (tolerantMatches.length === 1) {
      const span = tolerantMatches[0];
      if (span) {
        current = current.slice(0, span.start) + replace + current.slice(span.end);
        continue;
      }
    }
    const nearest = findNearestLines(current, search, 3);
    const nearestBlock = nearest.length > 0 ? `
Nearest lines:
${nearest.map((entry) => `  L${entry.line}: ${entry.text}`).join("\n")}` : "";
    return {
      ok: false,
      error: `Patch #${i + 1} search block not found: "${clipSnippet(search)}"${nearestBlock}`,
      failedPatchIndex: i,
      matchCount: 0
    };
  }
  return {
    ok: true,
    content: restoreLineEndings(current, useCrlf),
    appliedCount: patches.length
  };
}

// src/tools.ts
var BASH_TIMEOUT_MS = 12e4;
var BASH_MAX_OUTPUT_BYTES = 16 * 1024;
var SKIP_DIRS = /* @__PURE__ */ new Set([".git", "node_modules", ".next", "dist", ".expo"]);
function resolveSafePath(workspaceDir, relPath) {
  const cleaned = relPath.replace(/\\/g, "/").trim().replace(/^\/+/, "");
  const full = import_node_path3.default.resolve(workspaceDir, cleaned);
  const root = import_node_path3.default.resolve(workspaceDir);
  if (full !== root && !full.startsWith(root + import_node_path3.default.sep)) {
    throw new Error(`Path "${relPath}" escapes the workspace root.`);
  }
  return full;
}
function walkFiles(rootDir, currentDir = rootDir, out = []) {
  const entries = import_node_fs3.default.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) {
      continue;
    }
    const full = import_node_path3.default.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(rootDir, full, out);
    } else if (entry.isFile()) {
      out.push(import_node_path3.default.relative(rootDir, full).replace(/\\/g, "/"));
    }
  }
  return out;
}
function globToRegExp(pattern) {
  const normalized = pattern.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  if (!normalized || normalized === "*" || normalized === "**") return /^.*$/;
  let re = "^";
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i] ?? "";
    const next = normalized[i + 1] ?? "";
    if (ch === "*" && next === "*") {
      if (normalized[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (ch === "*") {
      re += "[^/]*";
    } else if (ch === "?") {
      re += "[^/]";
    } else {
      re += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`${re}$`, "i");
}
function capUtf8(text, maxBytes) {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return text;
  const suffix = "\n... (output truncated at 16 KB)";
  return `${buf.subarray(0, Math.max(0, maxBytes - suffix.length)).toString("utf8")}${suffix}`;
}
var READ_ONLY_TOOL_DEFS = [
  {
    type: "function",
    function: {
      name: "glob",
      description: "List repository files matching a glob pattern (skips .git and node_modules).",
      parameters: {
        type: "object",
        required: ["pattern"],
        properties: { pattern: { type: "string" } }
      }
    }
  },
  {
    type: "function",
    function: {
      name: "grep",
      description: "Search text files in the working tree (skips .git and node_modules).",
      parameters: {
        type: "object",
        required: ["pattern"],
        properties: {
          pattern: { type: "string" },
          glob: { type: "string" },
          maxResults: { type: "integer" }
        }
      }
    }
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a UTF-8 file from the workspace.",
      parameters: {
        type: "object",
        required: ["path"],
        properties: { path: { type: "string" } }
      }
    }
  }
];
var BUILD_TOOL_DEFS = [
  ...READ_ONLY_TOOL_DEFS,
  {
    type: "function",
    function: {
      name: "edit_file",
      description: "Apply search-and-replace patches using Callisto patch ladder. Runs fast tsc --noEmit if tsconfig.json exists.",
      parameters: {
        type: "object",
        required: ["path", "patches"],
        properties: {
          path: { type: "string" },
          patches: {
            type: "array",
            items: {
              type: "object",
              required: ["search", "replace"],
              properties: {
                search: { type: "string" },
                replace: { type: "string" }
              }
            }
          }
        }
      }
    }
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Create or overwrite a UTF-8 file in the workspace.",
      parameters: {
        type: "object",
        required: ["path", "content"],
        properties: {
          path: { type: "string" },
          content: { type: "string" }
        }
      }
    }
  },
  {
    type: "function",
    function: {
      name: "bash",
      description: "Run a shell command with sanitized environment, 120s timeout, and 16 KB output cap.",
      parameters: {
        type: "object",
        required: ["command"],
        properties: { command: { type: "string" } }
      }
    }
  },
  {
    type: "function",
    function: {
      name: "run_checks",
      description: "Detect and run package.json checks (tsc, lint, test, build).",
      parameters: { type: "object", properties: {} }
    }
  }
];
function getToolDefsForMode(mode) {
  return mode === "plan" ? [...READ_ONLY_TOOL_DEFS] : [...BUILD_TOOL_DEFS];
}
async function executeRunnerTool(name, rawArgs, ctx) {
  let args;
  try {
    const parsed = JSON.parse(rawArgs || "{}");
    args = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    return {
      ok: false,
      output: `Invalid JSON arguments for ${name}: ${error instanceof Error ? error.message : "parse error"}`
    };
  }
  if (ctx.mode === "plan" && name !== "glob" && name !== "grep" && name !== "read_file") {
    return {
      ok: false,
      output: `Tool "${name}" is disabled in plan mode (read-only).`
    };
  }
  try {
    if (name === "glob") {
      const pattern = String(args.pattern ?? "*");
      const re = globToRegExp(pattern);
      const files = walkFiles(ctx.workspaceDir).filter((file) => re.test(file));
      return {
        ok: true,
        output: files.length > 0 ? capUtf8(files.join("\n"), BASH_MAX_OUTPUT_BYTES) : "No matches."
      };
    }
    if (name === "grep") {
      const pattern = String(args.pattern ?? "");
      if (!pattern) return { ok: false, output: "pattern is required." };
      const globPat = typeof args.glob === "string" ? args.glob : "";
      const maxResults = typeof args.maxResults === "number" ? Math.max(1, Math.min(Math.floor(args.maxResults), 200)) : 50;
      let matcher;
      try {
        const re = new RegExp(pattern, "i");
        matcher = (line) => re.test(line);
      } catch {
        const lower = pattern.toLowerCase();
        matcher = (line) => line.toLowerCase().includes(lower);
      }
      const fileRe = globPat ? globToRegExp(globPat) : null;
      const files = walkFiles(ctx.workspaceDir).filter((f) => !fileRe || fileRe.test(f));
      const matches = [];
      for (const rel of files) {
        if (matches.length >= maxResults) break;
        const full = import_node_path3.default.join(ctx.workspaceDir, rel);
        const stat = import_node_fs3.default.statSync(full);
        if (stat.size > 200 * 1024) continue;
        const content = import_node_fs3.default.readFileSync(full, "utf8");
        if (content.slice(0, 1024).includes("\0")) continue;
        const lines = content.replace(/\r\n/g, "\n").split("\n");
        for (let i = 0; i < lines.length; i += 1) {
          const line = lines[i] ?? "";
          if (matcher(line)) {
            matches.push(`${rel}:${i + 1}: ${line.trim().slice(0, 180)}`);
            if (matches.length >= maxResults) break;
          }
        }
      }
      return {
        ok: true,
        output: maskSecrets(
          matches.length > 0 ? capUtf8(matches.join("\n"), BASH_MAX_OUTPUT_BYTES) : "No matches.",
          ctx.secrets
        )
      };
    }
    if (name === "read_file") {
      const rel = String(args.path ?? "");
      const full = resolveSafePath(ctx.workspaceDir, rel);
      const content = import_node_fs3.default.readFileSync(full, "utf8");
      return { ok: true, output: maskSecrets(capUtf8(content, 32 * 1024), ctx.secrets) };
    }
    if (name === "edit_file") {
      const rel = String(args.path ?? "");
      const patches = Array.isArray(args.patches) ? args.patches : [];
      const full = resolveSafePath(ctx.workspaceDir, rel);
      const before = import_node_fs3.default.readFileSync(full, "utf8");
      const result = applySearchReplacePatch(before, patches);
      if (!result.ok) {
        return { ok: false, output: result.error };
      }
      import_node_fs3.default.writeFileSync(full, result.content, "utf8");
      const fastTsc = runFastTypecheck(ctx.workspaceDir, ctx.secrets);
      if (fastTsc) {
        return {
          ok: true,
          output: `Patched ${rel} (${result.appliedCount} patch(es)).
tsc --noEmit: ${fastTsc.ok ? "PASS" : `FAIL
${fastTsc.output}`}`
        };
      }
      return { ok: true, output: `Patched ${rel} (${result.appliedCount} patch(es)).` };
    }
    if (name === "write_file") {
      const rel = String(args.path ?? "");
      const content = String(args.content ?? "");
      const full = resolveSafePath(ctx.workspaceDir, rel);
      import_node_fs3.default.mkdirSync(import_node_path3.default.dirname(full), { recursive: true });
      import_node_fs3.default.writeFileSync(full, content, "utf8");
      return { ok: true, output: `Wrote ${rel} (${content.length} chars).` };
    }
    if (name === "bash") {
      const command = String(args.command ?? "");
      const check = checkBashCommandAllowed(command);
      if (!check.allowed) {
        return { ok: false, output: `Command denied: ${check.reason}` };
      }
      try {
        const out = (0, import_node_child_process3.execSync)(command, {
          cwd: ctx.workspaceDir,
          env: sanitizeEnv(process.env, ctx.secrets),
          timeout: BASH_TIMEOUT_MS,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          maxBuffer: 2 * 1024 * 1024
        });
        return {
          ok: true,
          output: capUtf8(maskSecrets(out || "(no output)", ctx.secrets), BASH_MAX_OUTPUT_BYTES)
        };
      } catch (error) {
        const err = error;
        const combined = [err.stdout, err.stderr, err.message].filter(Boolean).join("\n");
        return {
          ok: false,
          output: capUtf8(maskSecrets(combined || "Command failed.", ctx.secrets), BASH_MAX_OUTPUT_BYTES)
        };
      }
    }
    if (name === "run_checks") {
      const summary = runDetectedChecks(ctx.workspaceDir, ctx.secrets);
      ctx.onChecksResult?.(summary);
      const report = summary.results.map((r) => `[${r.ok ? "PASS" : "FAIL"}] ${r.name} (${r.command})
${r.output}`).join("\n\n");
      return {
        ok: summary.ok,
        output: capUtf8(maskSecrets(report, ctx.secrets), BASH_MAX_OUTPUT_BYTES)
      };
    }
    return { ok: false, output: `Unknown tool "${name}".` };
  } catch (error) {
    return {
      ok: false,
      output: maskSecrets(
        error instanceof Error ? error.message : "Tool execution error.",
        ctx.secrets
      )
    };
  }
}

// src/agent.ts
var MAX_REPAIR_LOOPS_PER_CHECK = 3;
function buildSystemPrompt(config, existingPlan) {
  const base = [
    "You are Callisto Deep Mode, an autonomous coding agent running inside a repository workspace.",
    "Always search with glob/grep before reading whole files. Make minimal, focused edits.",
    "Never fabricate tool outputs, file contents, or check results."
  ];
  if (config.mode === "plan") {
    base.push(
      "MODE: PLAN (read-only). You may only call glob, grep, and read_file.",
      "Produce a clear, concrete implementation plan in Markdown describing affected files, steps, and verification."
    );
  } else {
    base.push(
      "MODE: BUILD. Apply changes with edit_file or write_file, then run run_checks.",
      `If a check fails, fix it and re-run run_checks (up to ${MAX_REPAIR_LOOPS_PER_CHECK} repair loops per failing check).`
    );
    if (existingPlan) {
      base.push(`## Existing .callisto/plan.md
${existingPlan}`);
    }
  }
  return base.join("\n\n");
}
async function runDeepAgent(config, deps = {}) {
  const secrets = [config.modelKey, config.githubToken].filter(Boolean);
  const log = (line) => {
    const safe = maskSecrets(line, secrets);
    (deps.log ?? ((l) => console.log(l)))(safe);
  };
  const callLlm = deps.callLlm ?? callOpenAiCompatibleChat;
  let baseBranch = "main";
  let workBranch;
  let lastChecks = [];
  const repairCounts = /* @__PURE__ */ new Map();
  const persistStatus = (state, step, message, prUrl) => {
    writeStatusJson(
      config.workspaceDir,
      { state, step, message, checks: lastChecks, branch: workBranch, prUrl },
      secrets
    );
  };
  const commitAndPushProgress = (step, label) => {
    if (config.mode !== "build" || !workBranch) return;
    try {
      const committed = stageAndCommitAll(
        config.workspaceDir,
        `chore(callisto): ${label} (step ${step})`,
        secrets
      );
      if (committed) {
        pushBranch(config.workspaceDir, workBranch, secrets);
      }
    } catch (error) {
      log(`Progress push skipped: ${error instanceof Error ? error.message : "unknown"}`);
    }
  };
  try {
    const existingPlan = config.mode === "build" ? readPlanMarkdown(config.workspaceDir) : null;
    if (config.mode === "build") {
      baseBranch = getCurrentBranch(config.workspaceDir, secrets);
      workBranch = buildRunnerBranchName(config.task, deps.branchIdOverride);
      createAndCheckoutBranch(config.workspaceDir, workBranch, secrets);
      log(`Working on branch ${workBranch} (base: ${baseBranch})`);
    }
    persistStatus("starting", 0, `Starting ${config.mode} mode: ${config.task}`);
    const tools = getToolDefsForMode(config.mode);
    const messages = [
      { role: "system", content: buildSystemPrompt(config, existingPlan) },
      { role: "user", content: config.task }
    ];
    let stepsUsed = 0;
    let finalMessage = "";
    for (let step = 1; step <= config.maxSteps; step += 1) {
      stepsUsed = step;
      persistStatus("running", step, `Step ${step}/${config.maxSteps}: calling ${config.model}`);
      log(`[step ${step}/${config.maxSteps}] calling ${config.provider}/${config.model}`);
      const response = await callLlm({
        provider: config.provider,
        model: config.model,
        apiKey: config.modelKey,
        baseUrl: config.baseUrl,
        messages,
        tools
      });
      finalMessage = maskSecrets(response.content || "", secrets);
      messages.push({
        role: "assistant",
        content: response.content || null,
        ...response.toolCalls.length > 0 ? { tool_calls: response.toolCalls } : {}
      });
      if (response.toolCalls.length === 0) {
        break;
      }
      for (const tc of response.toolCalls) {
        log(`  \u2192 tool ${tc.function.name}`);
        const toolRes = await executeRunnerTool(tc.function.name, tc.function.arguments, {
          workspaceDir: config.workspaceDir,
          mode: config.mode,
          secrets,
          onChecksResult(summary) {
            lastChecks = summary.results.map((r) => ({ name: r.name, ok: r.ok }));
            for (const r of summary.results) {
              if (!r.ok) {
                repairCounts.set(r.name, (repairCounts.get(r.name) ?? 0) + 1);
              }
            }
          }
        });
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          name: tc.function.name,
          content: maskSecrets(toolRes.output, secrets)
        });
      }
      if (config.mode === "build") {
        const exceeded = Array.from(repairCounts.entries()).find(
          ([, count]) => count > MAX_REPAIR_LOOPS_PER_CHECK
        );
        if (exceeded) {
          finalMessage = `Stopped: check "${exceeded[0]}" exceeded ${MAX_REPAIR_LOOPS_PER_CHECK} repair loops.`;
          log(finalMessage);
          break;
        }
      }
      if (step % 3 === 0) {
        persistStatus("running", step, `Checkpoint at step ${step}`);
        commitAndPushProgress(step, "checkpoint");
      }
    }
    const stoppedByLimit = stepsUsed >= config.maxSteps && messages[messages.length - 1]?.role === "tool";
    if (stoppedByLimit) {
      finalMessage = finalMessage || `Stopped after reaching max_steps (${config.maxSteps}).`;
      log(finalMessage);
    }
    if (config.mode === "plan") {
      writePlanMarkdown(config.workspaceDir, finalMessage || "# Plan\n(empty)", secrets);
      persistStatus("done", stepsUsed, "Plan written to .callisto/plan.md");
      return {
        ok: true,
        mode: "plan",
        stepsUsed,
        finalMessage,
        stoppedByLimit
      };
    }
    persistStatus("done", stepsUsed, finalMessage || "Build run completed.");
    if (workBranch) {
      stageAndCommitAll(
        config.workspaceDir,
        `feat(callisto): ${config.task.slice(0, 60)}`,
        secrets
      );
      const pushed = pushBranch(config.workspaceDir, workBranch, secrets);
      if (pushed && config.githubToken && config.repository) {
        const prBody = [
          "## Task",
          maskSecrets(config.task, secrets),
          "",
          "## Summary",
          finalMessage || "Automated changes produced by Callisto Deep Mode.",
          "",
          "## Checks",
          lastChecks.length > 0 ? lastChecks.map((c) => `- ${c.ok ? "PASS" : "FAIL"}: \`${c.name}\``).join("\n") : "- (no checks executed)",
          "",
          "_Note: PRs opened with GITHUB_TOKEN do not trigger other workflows, so Callisto ran repo checks directly._"
        ].join("\n");
        const prRes = await openPullRequestOnGitHub({
          repository: config.repository,
          githubToken: config.githubToken,
          title: config.task.slice(0, 72),
          body: prBody,
          head: workBranch,
          base: baseBranch,
          secrets
        });
        if (prRes.ok && prRes.prUrl) {
          log(`Opened PR: ${prRes.prUrl}`);
          persistStatus("done", stepsUsed, finalMessage || "PR opened.", prRes.prUrl);
          return {
            ok: true,
            mode: "build",
            stepsUsed,
            branch: workBranch,
            prUrl: prRes.prUrl,
            finalMessage,
            stoppedByLimit
          };
        }
        if (prRes.error) {
          log(prRes.error);
        }
      }
    }
    return {
      ok: !stoppedByLimit,
      mode: "build",
      stepsUsed,
      branch: workBranch,
      finalMessage,
      stoppedByLimit
    };
  } catch (error) {
    const errMsg = maskSecrets(
      error instanceof Error ? error.message : "Runner failed unexpectedly.",
      secrets
    );
    log(`ERROR: ${errMsg}`);
    persistStatus("failed", 0, errMsg);
    commitAndPushProgress(0, "failed");
    return {
      ok: false,
      mode: config.mode,
      stepsUsed: 0,
      branch: workBranch,
      finalMessage: errMsg
    };
  }
}

// src/config.ts
function readInput(env, ...names) {
  for (const name of names) {
    const val = env[name];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return "";
}
function loadConfig(env = process.env) {
  const task = readInput(env, "INPUT_TASK", "CALLISTO_TASK");
  if (!task) {
    throw new Error("Missing required input: task");
  }
  const rawMode = readInput(env, "INPUT_MODE", "CALLISTO_MODE").toLowerCase() || "build";
  if (rawMode !== "plan" && rawMode !== "build") {
    throw new Error(`Invalid mode "${rawMode}". Expected "plan" or "build".`);
  }
  const rawProvider = (readInput(env, "INPUT_PROVIDER", "CALLISTO_PROVIDER") || "openrouter").toLowerCase();
  const allowedProviders = [
    "openrouter",
    "groq",
    "openai",
    "gemini",
    "anthropic",
    "custom"
  ];
  if (!allowedProviders.includes(rawProvider)) {
    throw new Error(`Unsupported provider "${rawProvider}".`);
  }
  const provider = rawProvider;
  const model = readInput(env, "INPUT_MODEL", "CALLISTO_MODEL");
  if (!model) {
    throw new Error("Missing required input: model");
  }
  const baseUrl = readInput(env, "INPUT_BASE_URL", "CALLISTO_BASE_URL") || void 0;
  const rawMaxSteps = readInput(env, "INPUT_MAX_STEPS", "CALLISTO_MAX_STEPS");
  const parsedMaxSteps = rawMaxSteps ? Number.parseInt(rawMaxSteps, 10) : 25;
  const maxSteps = Number.isFinite(parsedMaxSteps) && parsedMaxSteps > 0 ? Math.min(parsedMaxSteps, 100) : 25;
  const modelKey = readInput(env, "CALLISTO_MODEL_KEY");
  if (!modelKey) {
    throw new Error("Missing required secret env var: CALLISTO_MODEL_KEY");
  }
  const githubToken = readInput(env, "GITHUB_TOKEN", "GH_TOKEN");
  const repository = readInput(env, "GITHUB_REPOSITORY");
  const workspaceDir = readInput(env, "GITHUB_WORKSPACE") || process.cwd();
  return {
    task,
    mode: rawMode,
    provider,
    model,
    baseUrl,
    maxSteps,
    modelKey,
    githubToken,
    repository,
    workspaceDir
  };
}

// src/index.ts
async function main() {
  const config = loadConfig(process.env);
  const result = await runDeepAgent(config);
  if (!result.ok) {
    process.exitCode = 1;
  }
}
main().catch((error) => {
  const msg = error instanceof Error ? error.message : String(error);
  console.error(msg);
  process.exit(1);
});
