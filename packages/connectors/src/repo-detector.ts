import type { ConnectorCredentials } from "./types";

const GITHUB_API = "https://api.github.com";

export type DetectedPackageManager =
  | "pnpm"
  | "yarn"
  | "bun"
  | "npm"
  | "python"
  | "go"
  | "rust"
  | "docker";

export type DetectedWorkspaceTool =
  | "turborepo"
  | "pnpm-workspaces"
  | "npm-workspaces"
  | "yarn-workspaces"
  | "nx"
  | null;

export interface DetectedRepoApp {
  id: string;
  repoFullName: string;
  branch: string;
  name: string;
  packageName: string | null;
  rootDirectory: string;
  framework: string;
  frameworkLabel: string;
  vercelFramework: string | null;
  kind: "frontend" | "api" | "worker";
  isInternal: boolean;
  suggestedRoute: string | null;
  recommendedProviders: Array<"vercel" | "render" | "railway">;
  packageManager: DetectedPackageManager;
  installCommand: string | null;
  buildCommand: string | null;
  startCommand: string | null;
  outputDirectory: string | null;
  envHints: string[];
  signals: string[];
}

export interface RepoAppsDetectionResult {
  repoFullName: string;
  branch: string;
  isMonorepo: boolean;
  workspaceTool: DetectedWorkspaceTool;
  packageManager: DetectedPackageManager;
  apps: DetectedRepoApp[];
  internalPackages: DetectedRepoApp[];
  rootEnvHints: string[];
}

const IGNORED_PATH_SEGMENTS = new Set([
  "node_modules",
  ".git",
  ".next",
  ".turbo",
  ".output",
  ".vercel",
  ".nuxt",
  ".svelte-kit",
  "dist",
  "build",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  "target",
  "vendor",
]);

const INTERNAL_PARENT_DIRS = new Set([
  "packages",
  "libs",
  "lib",
  "shared",
  "internal",
  "tooling",
  "tools",
  "config",
  "configs",
]);

const IGNORED_ENV_VARS = new Set([
  "NODE_ENV",
  "PORT",
  "HOST",
  "HOSTNAME",
  "PWD",
  "HOME",
  "PATH",
  "CI",
  "DEBUG",
  "TZ",
  "LANG",
  "TERM",
  "SHELL",
  "USER",
  "VERCEL",
  "VERCEL_ENV",
  "VERCEL_URL",
  "VERCEL_REGION",
  "RAILWAY_ENVIRONMENT",
  "RAILWAY_STATIC_URL",
  "RAILWAY_PUBLIC_DOMAIN",
  "RAILWAY_PROJECT_ID",
  "RAILWAY_SERVICE_ID",
  "RENDER",
  "RENDER_EXTERNAL_URL",
  "NEXT_RUNTIME",
  "TURBO_TEAM",
  "TURBO_TOKEN",
  "PYTHONUNBUFFERED",
  "MODE",
  "DEV",
  "PROD",
  "SSR",
  "BASE_URL",
]);

const ENV_EXAMPLE_NAMES = new Set([
  ".env.example",
  ".env.local.example",
  ".env.sample",
  ".env.template",
  ".env.dist",
  ".env.production.example",
  ".env.development.example",
]);

/**
 * Extracts user-configurable environment variable names referenced in JS/TS, Python,
 * Go, or compose/YAML files while excluding noisy platform/OS runtime defaults.
 */
export function extractEnvVarReferences(source: string): string[] {
  const found = new Set<string>();
  const record = (raw: string | undefined) => {
    if (!raw) return;
    const key = raw.trim().toUpperCase();
    if (key.length < 3 || key.length > 64) return;
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) return;
    if (IGNORED_ENV_VARS.has(key)) return;
    found.add(key);
  };

  const patterns = [
    /\bprocess\.env\.([A-Z][A-Z0-9_]{2,63})\b/g,
    /\bprocess\.env\[["']([A-Z][A-Z0-9_]{2,63})["']\]/g,
    /\bimport\.meta\.env\.([A-Z][A-Z0-9_]{2,63})\b/g,
    /\bBun\.env\.([A-Z][A-Z0-9_]{2,63})\b/g,
    /\bDeno\.env\.get\(\s*["']([A-Z][A-Z0-9_]{2,63})["']\s*\)/g,
    /\bos\.environ\.get\(\s*["']([A-Z][A-Z0-9_]{2,63})["']/g,
    /\bos\.environ\[["']([A-Z][A-Z0-9_]{2,63})["']\]/g,
    /\bos\.getenv\(\s*["']([A-Z][A-Z0-9_]{2,63})["']/g,
    /\bos\.(?:Getenv|LookupEnv)\(\s*["']([A-Z][A-Z0-9_]{2,63})["']\s*\)/g,
    /\$\{([A-Z][A-Z0-9_]{2,63})(?::?-[^}]*)?\}/g,
  ];

  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      record(m[1]);
    }
  }

  return Array.from(found);
}

function isHighSignalEnvSourceFile(relPath: string): number {
  const lower = relPath.toLowerCase();
  const base = baseNameOf(lower);
  if (
    base === "env.ts" ||
    base === "env.js" ||
    base === "env.mjs" ||
    base === "config.ts" ||
    base === "config.js" ||
    base === "config.py" ||
    base === "settings.py"
  ) {
    return 1;
  }
  if (
    base === "app.py" ||
    base === "main.py" ||
    base === "wsgi.py" ||
    base === "asgi.py" ||
    base === "server.ts" ||
    base === "server.js" ||
    base === "index.ts" ||
    base === "index.js" ||
    base === "main.go" ||
    base === "db.ts" ||
    base === "database.py" ||
    base === "auth.ts"
  ) {
    return 2;
  }
  if (
    base === "docker-compose.yml" ||
    base === "docker-compose.yaml" ||
    base === "compose.yml" ||
    base === "render.yaml" ||
    base === "render.yml"
  ) {
    return 3;
  }
  return 0;
}

const APP_PARENT_DIRS = new Set([
  "apps",
  "services",
  "sites",
  "web",
  "frontend",
  "backend",
  "api",
  "workers",
]);

function ghHeaders(token: string): Record<string, string> {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "stepfield-control-plane/1.0",
  };
}

/**
 * Parses `.env` / `.env.example` text into sanitized key/value pairs.
 * Supports `export KEY=VALUE`, single/double quotes, inline comments on unquoted values,
 * and skips comments / invalid keys.
 */
export function parseDotEnv(raw: string): Array<{ key: string; value: string }> {
  const seen = new Map<string, string>();
  const lines = raw.replace(/\r\n/g, "\n").split("\n");

  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("export ")) {
      line = line.slice(7).trim();
    }
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;

    const rawKey = line.slice(0, eqIdx).trim().toUpperCase();
    if (!/^[A-Z_][A-Z0-9_]*$/.test(rawKey)) continue;

    let rawVal = line.slice(eqIdx + 1).trim();
    if (
      (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'") && rawVal.length >= 2)
    ) {
      rawVal = rawVal.slice(1, -1);
    } else {
      const commentIdx = rawVal.indexOf(" #");
      if (commentIdx >= 0) {
        rawVal = rawVal.slice(0, commentIdx).trim();
      }
    }

    seen.set(rawKey, rawVal);
  }

  return Array.from(seen.entries()).map(([key, value]) => ({ key, value }));
}

function isIgnoredPath(filePath: string): boolean {
  const parts = filePath.split("/");
  return parts.some((p) => IGNORED_PATH_SEGMENTS.has(p));
}

function parentDirOf(filePath: string): string {
  const idx = filePath.lastIndexOf("/");
  return idx === -1 ? "." : filePath.slice(0, idx);
}

function baseNameOf(filePath: string): string {
  const idx = filePath.lastIndexOf("/");
  return idx === -1 ? filePath : filePath.slice(idx + 1);
}

function pathDepth(dir: string): number {
  if (dir === ".") return 0;
  return dir.split("/").filter(Boolean).length;
}

function runScriptCmd(pm: DetectedPackageManager, scriptName: string): string {
  switch (pm) {
    case "pnpm":
      return `pnpm ${scriptName}`;
    case "yarn":
      return `yarn ${scriptName}`;
    case "bun":
      return `bun run ${scriptName}`;
    default:
      return scriptName === "start" ? "npm start" : `npm run ${scriptName}`;
  }
}

function installCmdForPm(pm: DetectedPackageManager): string | null {
  switch (pm) {
    case "pnpm":
      return "pnpm install";
    case "yarn":
      return "yarn install";
    case "bun":
      return "bun install";
    case "npm":
      return "npm install";
    default:
      return null;
  }
}

async function fetchGitHubFileText(
  creds: ConnectorCredentials,
  owner: string,
  repo: string,
  branch: string,
  filePath: string,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const cleanPath = filePath.replace(/^\/+/, "");
  const encodedPath = cleanPath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  try {
    const res = await fetchImpl(
      `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
      { headers: ghHeaders(creds.token) },
    );
    if (!res.ok) return null;
    const payload = (await res.json()) as {
      content?: string;
      encoding?: string;
    };
    if (!payload.content || payload.encoding !== "base64") return null;
    return Buffer.from(payload.content, "base64").toString("utf8");
  } catch {
    return null;
  }
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx]!);
    }
  });
  await Promise.all(workers);
  return results;
}

type PackageJsonShape = {
  name?: string;
  private?: boolean;
  workspaces?: string[] | { packages?: string[] };
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

function inferSuggestedRoute(
  dir: string,
  dirName: string,
  kind: "frontend" | "api" | "worker",
  isInternal: boolean,
): string | null {
  if (isInternal || kind === "worker") return null;
  if (kind === "api") return "/api";
  const lower = dirName.toLowerCase();
  if (
    lower === "app" ||
    lower === "console" ||
    lower === "dashboard" ||
    lower === "admin" ||
    lower === "studio"
  ) {
    return "/dashboard";
  }
  if (lower === "docs" || lower === "documentation") return "/docs";
  if (dir === "." || lower === "web" || lower === "site" || lower === "marketing" || lower === "frontend") {
    return "/";
  }
  return "/";
}

function classifyDirectory(args: {
  repoFullName: string;
  repoName: string;
  branch: string;
  dir: string;
  dirFiles: Set<string>;
  pkg: PackageJsonShape | null;
  pyprojectText: string | null;
  requirementsText: string | null;
  packageManager: DetectedPackageManager;
  envHints: string[];
  isMonorepo: boolean;
}): DetectedRepoApp | null {
  const {
    repoFullName,
    repoName,
    branch,
    dir,
    dirFiles,
    pkg,
    pyprojectText,
    requirementsText,
    packageManager,
    envHints,
    isMonorepo,
  } = args;

  const segments = dir === "." ? [] : dir.split("/");
  const topDir = segments[0]?.toLowerCase() ?? "";
  const dirName = segments[segments.length - 1] ?? repoName;
  const underInternalParent = INTERNAL_PARENT_DIRS.has(topDir);

  const deps = new Set([
    ...Object.keys(pkg?.dependencies ?? {}),
    ...Object.keys(pkg?.devDependencies ?? {}),
  ]);
  const scripts = pkg?.scripts ?? {};
  const hasBuildScript = Boolean(scripts.build);
  const hasStartScript = Boolean(scripts.start);
  const hasDevScript = Boolean(scripts.dev);
  const hasFile = (name: string) => dirFiles.has(name.toLowerCase());
  const hasPrefix = (prefix: string) => {
    const p = prefix.toLowerCase();
    for (const f of dirFiles) {
      if (f.startsWith(p)) return true;
    }
    return false;
  };

  let framework = "";
  let frameworkLabel = "";
  let vercelFramework: string | null = null;
  let kind: "frontend" | "api" | "worker" = "api";
  let isInternal = false;
  let outputDirectory: string | null = null;
  let recommendedProviders: Array<"vercel" | "render" | "railway"> = ["render", "railway"];
  let detectedPm: DetectedPackageManager = packageManager;
  let buildCommand: string | null = hasBuildScript ? runScriptCmd(packageManager, "build") : null;
  let startCommand: string | null = hasStartScript ? runScriptCmd(packageManager, "start") : null;
  let installCommand: string | null = installCmdForPm(packageManager);
  const signals: string[] = [];

  // 1. Node / TypeScript framework detection
  if (pkg) {
    if (deps.has("next") || hasPrefix("next.config.")) {
      framework = "nextjs";
      frameworkLabel = "Next.js";
      vercelFramework = "nextjs";
      kind = "frontend";
      outputDirectory = ".next";
      recommendedProviders = ["vercel", "render"];
      signals.push(deps.has("next") ? "next" : "next.config");
    } else if (
      deps.has("nitro") ||
      deps.has("nitropack") ||
      deps.has("@tanstack/react-start") ||
      hasPrefix("nitro.config.")
    ) {
      framework = "nitro";
      frameworkLabel = deps.has("@tanstack/react-start") ? "Nitro · TanStack Start" : "Nitro";
      vercelFramework = "nitro";
      kind = "frontend";
      outputDirectory = ".output";
      recommendedProviders = ["vercel", "render", "railway"];
      if (deps.has("@tanstack/react-start")) signals.push("@tanstack/react-start");
      if (deps.has("nitro") || deps.has("nitropack")) signals.push("nitro");
    } else if (deps.has("nuxt") || hasPrefix("nuxt.config.")) {
      framework = "nuxt";
      frameworkLabel = "Nuxt";
      vercelFramework = "nuxtjs";
      kind = "frontend";
      outputDirectory = ".output";
      recommendedProviders = ["vercel", "render"];
      signals.push("nuxt");
    } else if (deps.has("astro") || hasPrefix("astro.config.")) {
      framework = "astro";
      frameworkLabel = "Astro";
      vercelFramework = "astro";
      kind = "frontend";
      outputDirectory = "dist";
      recommendedProviders = ["vercel", "render"];
      signals.push("astro");
    } else if (deps.has("@sveltejs/kit") || hasPrefix("svelte.config.")) {
      framework = "sveltekit";
      frameworkLabel = "SvelteKit";
      vercelFramework = "sveltekit";
      kind = "frontend";
      recommendedProviders = ["vercel", "render"];
      signals.push("@sveltejs/kit");
    } else if (deps.has("@remix-run/react") || deps.has("@react-router/dev")) {
      framework = "remix";
      frameworkLabel = deps.has("@react-router/dev") ? "React Router" : "Remix";
      vercelFramework = "remix";
      kind = "frontend";
      recommendedProviders = ["vercel", "render"];
      signals.push(deps.has("@react-router/dev") ? "@react-router/dev" : "@remix-run/react");
    } else if (
      (deps.has("vite") || hasPrefix("vite.config.")) &&
      !underInternalParent &&
      (deps.has("react") || deps.has("vue") || deps.has("svelte") || hasFile("index.html"))
    ) {
      framework = "vite";
      frameworkLabel = "Vite";
      vercelFramework = "vite";
      kind = "frontend";
      outputDirectory = "dist";
      recommendedProviders = ["vercel", "render"];
      signals.push("vite");
    } else if (deps.has("hono") && !underInternalParent) {
      framework = "hono";
      frameworkLabel = "Hono";
      vercelFramework = "hono";
      kind = "api";
      recommendedProviders = ["render", "railway", "vercel"];
      signals.push("hono");
    } else if (deps.has("@nestjs/core") && !underInternalParent) {
      framework = "nestjs";
      frameworkLabel = "NestJS";
      kind = "api";
      recommendedProviders = ["render", "railway"];
      signals.push("@nestjs/core");
    } else if (deps.has("fastify") && !underInternalParent) {
      framework = "fastify";
      frameworkLabel = "Fastify";
      kind = "api";
      recommendedProviders = ["render", "railway"];
      signals.push("fastify");
    } else if (deps.has("express") && !underInternalParent) {
      framework = "express";
      frameworkLabel = "Express";
      kind = "api";
      recommendedProviders = ["render", "railway"];
      signals.push("express");
    } else if (deps.has("elysia") && !underInternalParent) {
      framework = "elysia";
      frameworkLabel = "Elysia";
      kind = "api";
      recommendedProviders = ["railway", "render"];
      signals.push("elysia");
    } else if (
      !underInternalParent &&
      (deps.has("bullmq") ||
        deps.has("inngest") ||
        deps.has("@trigger.dev/sdk") ||
        /worker|cron|job|queue/i.test(dirName)) &&
      (hasStartScript || hasBuildScript)
    ) {
      framework = "node";
      frameworkLabel = "Node Worker";
      kind = "worker";
      recommendedProviders = ["render", "railway"];
      signals.push("worker");
    } else if (underInternalParent) {
      // Shared workspace libraries (e.g. packages/auth, packages/ui, packages/db)
      framework = "node";
      frameworkLabel = "Node";
      kind = "api";
      isInternal = true;
      recommendedProviders = ["render", "railway"];
      signals.push("workspace package");
    } else if (dir === "." && isMonorepo) {
      // Monorepo root with only orchestration scripts (turbo/pnpm) is not a standalone deployable app
      return null;
    } else if (hasStartScript || hasDevScript || hasFile("dockerfile")) {
      framework = hasFile("dockerfile") ? "docker" : "node";
      frameworkLabel = hasFile("dockerfile") ? "Docker" : "Node";
      kind = "api";
      recommendedProviders = ["railway", "render"];
      signals.push(hasFile("dockerfile") ? "Dockerfile" : "package.json");
    } else {
      // Non-runnable package (e.g. config or static docs without scripts)
      if (isMonorepo) {
        framework = "node";
        frameworkLabel = "Node";
        kind = "api";
        isInternal = true;
        recommendedProviders = ["render", "railway"];
        signals.push("package.json");
      } else {
        return null;
      }
    }
  } else if (hasFile("pyproject.toml") || hasFile("requirements.txt")) {
    const pyBlob = `${pyprojectText ?? ""}\n${requirementsText ?? ""}`.toLowerCase();
    detectedPm = "python";
    installCommand = hasFile("requirements.txt") ? "pip install -r requirements.txt" : "pip install .";
    buildCommand = null;
    kind = "api";
    recommendedProviders = ["render", "railway"];
    if (pyBlob.includes("fastapi")) {
      framework = "fastapi";
      frameworkLabel = "FastAPI";
      startCommand = "uvicorn main:app --host 0.0.0.0 --port $PORT";
      signals.push("fastapi");
    } else if (pyBlob.includes("django")) {
      framework = "django";
      frameworkLabel = "Django";
      startCommand = "gunicorn config.wsgi:application";
      signals.push("django");
    } else if (pyBlob.includes("flask")) {
      framework = "flask";
      frameworkLabel = "Flask";
      startCommand = "gunicorn app:app";
      signals.push("flask");
    } else {
      framework = "python";
      frameworkLabel = "Python";
      startCommand = "python main.py";
      signals.push(hasFile("pyproject.toml") ? "pyproject.toml" : "requirements.txt");
    }
  } else if (hasFile("go.mod")) {
    detectedPm = "go";
    framework = "go";
    frameworkLabel = "Go";
    kind = "api";
    installCommand = "go mod download";
    buildCommand = "go build -o server .";
    startCommand = "./server";
    recommendedProviders = ["railway", "render"];
    signals.push("go.mod");
  } else if (hasFile("cargo.toml")) {
    detectedPm = "rust";
    framework = "rust";
    frameworkLabel = "Rust";
    kind = "api";
    installCommand = null;
    buildCommand = "cargo build --release";
    startCommand = "./target/release/app";
    recommendedProviders = ["railway", "render"];
    signals.push("Cargo.toml");
  } else if (hasFile("dockerfile")) {
    detectedPm = "docker";
    framework = "docker";
    frameworkLabel = "Docker";
    kind = "api";
    installCommand = null;
    buildCommand = null;
    startCommand = null;
    recommendedProviders = ["railway", "render"];
    signals.push("Dockerfile");
  } else {
    return null;
  }

  return {
    id: `${repoFullName}:${dir}`,
    repoFullName,
    branch,
    name: dirName,
    packageName: pkg?.name ?? null,
    rootDirectory: dir,
    framework,
    frameworkLabel,
    vercelFramework,
    kind,
    isInternal,
    suggestedRoute: inferSuggestedRoute(dir, dirName, kind, isInternal),
    recommendedProviders,
    packageManager: detectedPm,
    installCommand,
    buildCommand,
    startCommand,
    outputDirectory,
    envHints,
    signals,
  };
}

/**
 * Zero-clone monorepo & multi-app service detector backed by GitHub's recursive Git Tree API
 * and bounded parallel `package.json` / config reads.
 */
export async function detectGitHubRepoApps(
  creds: ConnectorCredentials,
  owner: string,
  repo: string,
  branch = "main",
  fetchImpl: typeof fetch = fetch,
): Promise<RepoAppsDetectionResult> {
  const repoFullName = `${owner}/${repo}`;

  const treeRes = await fetchImpl(
    `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    { headers: ghHeaders(creds.token) },
  );

  const dirFilesMap = new Map<string, Set<string>>();
  const allBlobPaths: string[] = [];
  const rootFiles = new Set<string>();

  if (treeRes.ok) {
    const data = (await treeRes.json()) as {
      tree?: Array<{ path?: string; type?: string }>;
    };
    for (const entry of data.tree ?? []) {
      if (!entry.path || entry.type !== "blob") continue;
      if (isIgnoredPath(entry.path)) continue;
      allBlobPaths.push(entry.path);
      const dir = parentDirOf(entry.path);
      if (pathDepth(dir) > 2) continue;
      const base = baseNameOf(entry.path).toLowerCase();
      let set = dirFilesMap.get(dir);
      if (!set) {
        set = new Set<string>();
        dirFilesMap.set(dir, set);
      }
      set.add(base);
      if (dir === ".") rootFiles.add(base);
    }
  }

  // Detect repo-level package manager & workspace orchestration tool
  let packageManager: DetectedPackageManager = "npm";
  if (rootFiles.has("pnpm-lock.yaml") || rootFiles.has("pnpm-workspace.yaml")) {
    packageManager = "pnpm";
  } else if (rootFiles.has("bun.lock") || rootFiles.has("bun.lockb")) {
    packageManager = "bun";
  } else if (rootFiles.has("yarn.lock")) {
    packageManager = "yarn";
  } else if (rootFiles.has("package-lock.json") || rootFiles.has("package.json")) {
    packageManager = "npm";
  } else if (rootFiles.has("pyproject.toml") || rootFiles.has("requirements.txt")) {
    packageManager = "python";
  } else if (rootFiles.has("go.mod")) {
    packageManager = "go";
  } else if (rootFiles.has("cargo.toml")) {
    packageManager = "rust";
  } else if (rootFiles.has("dockerfile")) {
    packageManager = "docker";
  }

  let workspaceTool: DetectedWorkspaceTool = null;
  if (rootFiles.has("turbo.json")) workspaceTool = "turborepo";
  else if (rootFiles.has("nx.json")) workspaceTool = "nx";
  else if (rootFiles.has("pnpm-workspace.yaml")) workspaceTool = "pnpm-workspaces";

  // Find candidate app/package directories (up to depth 2)
  const candidateDirs: string[] = [];
  for (const [dir, files] of dirFilesMap.entries()) {
    const hasManifest =
      files.has("package.json") ||
      files.has("pyproject.toml") ||
      files.has("requirements.txt") ||
      files.has("go.mod") ||
      files.has("cargo.toml") ||
      files.has("dockerfile");
    if (hasManifest) candidateDirs.push(dir);
  }

  // Prioritize deployable app dirs first, then root, then internal packages; cap at 24 dirs
  candidateDirs.sort((a, b) => {
    const score = (d: string) => {
      if (d === ".") return 1;
      const top = d.split("/")[0]?.toLowerCase() ?? "";
      if (APP_PARENT_DIRS.has(top)) return 0;
      if (INTERNAL_PARENT_DIRS.has(top)) return 3;
      return 2;
    };
    const diff = score(a) - score(b);
    return diff !== 0 ? diff : a.localeCompare(b);
  });
  const boundedDirs = candidateDirs.slice(0, 24);

  // Find .env.example / .env.sample / .env.template if present in a dir
  const envExampleFile = (files: Set<string>) => {
    for (const candidate of ENV_EXAMPLE_NAMES) {
      if (files.has(candidate)) return candidate;
    }
    return null;
  };

  const findCodeEnvCandidates = (dir: string): string[] => {
    const prefix = dir === "." ? "" : `${dir}/`;
    const candidates: Array<{ path: string; prio: number }> = [];
    for (const blob of allBlobPaths) {
      if (dir !== "." && !blob.startsWith(prefix)) continue;
      const rel = dir === "." ? blob : blob.slice(prefix.length);
      // Only scan direct files or 1-level subdirs (e.g. src/env.ts, app/config.py)
      if (rel.split("/").length > 2) continue;
      const prio = isHighSignalEnvSourceFile(rel);
      if (prio > 0) candidates.push({ path: blob, prio });
    }
    candidates.sort((a, b) => a.prio - b.prio || a.path.localeCompare(b.path));
    return candidates.slice(0, 4).map((c) => c.path);
  };

  const rootEnvSet = new Set<string>();
  const rootEnvName = envExampleFile(rootFiles);
  if (rootEnvName) {
    const txt = await fetchGitHubFileText(creds, owner, repo, branch, rootEnvName, fetchImpl);
    if (txt) {
      for (const e of parseDotEnv(txt)) {
        if (!IGNORED_ENV_VARS.has(e.key)) rootEnvSet.add(e.key);
      }
    }
  }
  const rootEnvHints = Array.from(rootEnvSet);

  // Fetch manifests, per-dir .env.example, and up to 4 high-signal source files for env var discovery
  const fetchedEntries = await mapWithConcurrency(boundedDirs, 6, async (dir) => {
    const files = dirFilesMap.get(dir) ?? new Set<string>();
    const prefix = dir === "." ? "" : `${dir}/`;
    const codeCandidates = findCodeEnvCandidates(dir);
    const [pkgText, pyProjText, reqText, envText, ...codeTexts] = await Promise.all([
      files.has("package.json")
        ? fetchGitHubFileText(creds, owner, repo, branch, `${prefix}package.json`, fetchImpl)
        : Promise.resolve(null),
      files.has("pyproject.toml")
        ? fetchGitHubFileText(creds, owner, repo, branch, `${prefix}pyproject.toml`, fetchImpl)
        : Promise.resolve(null),
      files.has("requirements.txt")
        ? fetchGitHubFileText(creds, owner, repo, branch, `${prefix}requirements.txt`, fetchImpl)
        : Promise.resolve(null),
      dir !== "." && envExampleFile(files)
        ? fetchGitHubFileText(
            creds,
            owner,
            repo,
            branch,
            `${prefix}${envExampleFile(files)!}`,
            fetchImpl,
          )
        : Promise.resolve(null),
      ...codeCandidates.map((p) =>
        fetchGitHubFileText(creds, owner, repo, branch, p, fetchImpl),
      ),
    ]);

    let pkg: PackageJsonShape | null = null;
    if (pkgText) {
      try {
        pkg = JSON.parse(pkgText) as PackageJsonShape;
      } catch {
        pkg = null;
      }
    }

    const hintSet = new Set<string>();
    if (dir === ".") {
      for (const k of rootEnvHints) hintSet.add(k);
    } else if (envText) {
      for (const e of parseDotEnv(envText)) {
        if (!IGNORED_ENV_VARS.has(e.key)) hintSet.add(e.key);
      }
    }
    for (const src of codeTexts) {
      if (!src) continue;
      for (const k of extractEnvVarReferences(src)) {
        hintSet.add(k);
      }
    }

    return { dir, files, pkg, pyProjText, reqText, envHints: Array.from(hintSet) };
  });

  const rootEntry = fetchedEntries.find((e) => e.dir === ".");
  if (!workspaceTool && rootEntry?.pkg?.workspaces) {
    workspaceTool = packageManager === "yarn" ? "yarn-workspaces" : "npm-workspaces";
  }

  const hasChildDirs = fetchedEntries.some((e) => e.dir !== ".");
  const isMonorepo = Boolean(workspaceTool) || (hasChildDirs && boundedDirs.length > 1);

  const apps: DetectedRepoApp[] = [];
  const internalPackages: DetectedRepoApp[] = [];

  for (const entry of fetchedEntries) {
    const detected = classifyDirectory({
      repoFullName,
      repoName: repo,
      branch,
      dir: entry.dir,
      dirFiles: entry.files,
      pkg: entry.pkg,
      pyprojectText: entry.pyProjText,
      requirementsText: entry.reqText,
      packageManager,
      envHints: entry.envHints,
      isMonorepo,
    });
    if (!detected) continue;
    if (detected.isInternal) {
      internalPackages.push(detected);
    } else {
      apps.push(detected);
    }
  }

  // Stable order: frontends first (sorted by route "/" then name), then APIs, then workers
  const kindOrder: Record<DetectedRepoApp["kind"], number> = {
    frontend: 0,
    api: 1,
    worker: 2,
  };
  apps.sort((a, b) => {
    const kDiff = kindOrder[a.kind] - kindOrder[b.kind];
    if (kDiff !== 0) return kDiff;
    if (a.suggestedRoute === "/" && b.suggestedRoute !== "/") return -1;
    if (b.suggestedRoute === "/" && a.suggestedRoute !== "/") return 1;
    return a.rootDirectory.localeCompare(b.rootDirectory);
  });
  internalPackages.sort((a, b) => a.rootDirectory.localeCompare(b.rootDirectory));

  return {
    repoFullName,
    branch,
    isMonorepo,
    workspaceTool,
    packageManager,
    apps,
    internalPackages,
    rootEnvHints,
  };
}
