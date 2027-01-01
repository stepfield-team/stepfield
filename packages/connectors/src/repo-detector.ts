import { frameworks } from "@vercel/frameworks";
import {
  DetectorFilesystem,
  detectFrameworkRecord,
} from "@vercel/fs-detectors";
import type {
  DetectedAppKind,
  DetectedInfraNeedKind,
  ProviderId,
} from "@stepfield/contracts";
import type { ConnectorCredentials } from "./types";

const GITHUB_FETCH_TIMEOUT_MS = 8_000;

interface TreeFsStat {
  name: string;
  path: string;
  type: "file" | "dir";
}

const VERCEL_FRAMEWORKS = frameworks as unknown as Parameters<
  typeof detectFrameworkRecord
>[0]["frameworkList"];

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
  frameworkVersion: string | null;
  kind: DetectedAppKind;
  isInternal: boolean;
  packageManager: DetectedPackageManager;
  dockerfile: string | null;
  signals: string[];
}

export interface DetectedRepoInfraNeed {
  id: string;
  kind: DetectedInfraNeedKind;
  label: string;
  suggestedProviders: ProviderId[];
  evidence: string[];
  detectedIn: string[];
}

export interface RepoAppsDetectionResult {
  repoFullName: string;
  branch: string;
  isMonorepo: boolean;
  workspaceTool: DetectedWorkspaceTool;
  packageManager: DetectedPackageManager;
  apps: DetectedRepoApp[];
  internalPackages: DetectedRepoApp[];
  infraNeeds: DetectedRepoInfraNeed[];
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

const FULLSTACK_CAPABLE_SLUGS = new Set([
  "nextjs",
  "nuxtjs",
  "sveltekit",
  "sveltekit-1",
  "remix",
  "react-router",
  "tanstack-start",
  "nitro",
  "astro",
  "solidstart",
  "solidstart-1",
  "redwoodjs",
  "blitzjs",
]);

const API_ONLY_SLUGS = new Set([
  "hono",
  "express",
  "fastify",
  "nestjs",
  "elysia",
  "fastapi",
  "flask",
  "django",
  "python",
  "go",
  "rust",
  "node",
  "bun",
]);

const FRONTEND_STATIC_SLUGS = new Set([
  "vite",
  "create-react-app",
  "gatsby",
  "docusaurus",
  "docusaurus-2",
  "hugo",
  "eleventy",
  "vue",
  "angular",
  "preact",
  "svelte",
  "vitepress",
  "storybook",
  "parcel",
]);

const BACKEND_NPM_DEPS = new Set([
  // Databases & ORMs
  "prisma",
  "@prisma/client",
  "drizzle-orm",
  "mongoose",
  "pg",
  "postgres",
  "@neondatabase/serverless",
  "@supabase/supabase-js",
  "@supabase/ssr",
  "@upstash/redis",
  "ioredis",
  "redis",
  "kysely",
  "typeorm",
  "sequelize",
  "better-sqlite3",
  "@libsql/client",
  "convex",
  "mongodb",
  "mysql2",
  "@planetscale/database",
  "@vercel/postgres",
  "@vercel/kv",
  "@vercel/blob",
  "@upstash/ratelimit",
  "firebase-admin",
  // Auth, APIs, Jobs, Payments & Mail
  "next-auth",
  "@auth/core",
  "better-auth",
  "@clerk/nextjs",
  "@clerk/backend",
  "lucia",
  "jose",
  "jsonwebtoken",
  "bcryptjs",
  "@trpc/server",
  "hono",
  "express",
  "fastify",
  "inngest",
  "@trigger.dev/sdk",
  "bullmq",
  "stripe",
  "svix",
  "resend",
  "nodemailer",
  "uploadthing",
  "@apollo/server",
  "graphql-yoga",
  "socket.io",
]);

const NON_API_NEXT_METADATA_FILES = new Set([
  "robots.ts",
  "robots.js",
  "sitemap.ts",
  "sitemap.js",
  "manifest.ts",
  "manifest.js",
  "opengraph-image.tsx",
  "opengraph-image.ts",
  "opengraph-image.js",
  "twitter-image.tsx",
  "twitter-image.ts",
  "icon.tsx",
  "apple-icon.tsx",
]);

function ghHeaders(token: string): Record<string, string> {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "stepfield-control-plane/1.0",
  };
}

function isIgnoredPath(filePath: string): boolean {
  return filePath.split("/").some((seg) => IGNORED_PATH_SEGMENTS.has(seg));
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

function normalizeRelPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\/+/, "").replace(/^\.\//, "").replace(/\/+$/, "");
}

async function fetchGitHubFileText(
  creds: ConnectorCredentials,
  owner: string,
  repo: string,
  branch: string,
  filePath: string,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const cleanPath = normalizeRelPath(filePath);
  if (!cleanPath) return null;
  const encodedPath = cleanPath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  try {
    const res = await fetchImpl(
      `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
      {
        headers: ghHeaders(creds.token),
        signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS),
      },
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

/**
 * Virtual read-only DetectorFilesystem for `@vercel/fs-detectors` backed by
 * GitHub's recursive Git Tree + bounded cached Contents reads.
 */
class GitHubTreeDetectorFilesystem extends DetectorFilesystem {
  private readonly blobSet: Set<string>;
  private readonly dirChildren: Map<string, Map<string, TreeFsStat>>;
  private readonly contentCache: Map<string, string | null>;
  private readonly cwd: string;
  private readonly reader: (fullPath: string) => Promise<string | null>;

  constructor(args: {
    blobSet: Set<string>;
    dirChildren: Map<string, Map<string, TreeFsStat>>;
    contentCache: Map<string, string | null>;
    cwd?: string;
    reader: (fullPath: string) => Promise<string | null>;
  }) {
    super();
    this.blobSet = args.blobSet;
    this.dirChildren = args.dirChildren;
    this.contentCache = args.contentCache;
    this.cwd = args.cwd ? normalizeRelPath(args.cwd) : "";
    this.reader = args.reader;
  }

  private resolvePath(name: string): string {
    const clean = normalizeRelPath(name);
    if (!this.cwd || this.cwd === ".") return clean;
    if (!clean || clean === ".") return this.cwd;
    return `${this.cwd}/${clean}`;
  }

  protected async _hasPath(name: string): Promise<boolean> {
    const full = this.resolvePath(name);
    if (!full) return true;
    return this.blobSet.has(full) || this.dirChildren.has(full);
  }

  protected async _isFile(name: string): Promise<boolean> {
    const full = this.resolvePath(name);
    return this.blobSet.has(full);
  }

  protected async _readFile(name: string): Promise<Buffer> {
    const full = this.resolvePath(name);
    if (!this.blobSet.has(full)) {
      throw new Error(`ENOENT: ${full}`);
    }
    let text = this.contentCache.get(full);
    if (text === undefined) {
      // Only fetch manifest/config files remotely; skip binary/huge assets.
      const lower = baseNameOf(full).toLowerCase();
      const allowedRemote =
        lower === "package.json" ||
        lower === "pyproject.toml" ||
        lower === "requirements.txt" ||
        lower === "composer.json" ||
        lower === "gemfile" ||
        lower === "cargo.toml" ||
        lower === "go.mod" ||
        lower === "vercel.json" ||
        lower.includes(".config.");
      text = allowedRemote ? await this.reader(full) : null;
      this.contentCache.set(full, text);
    }
    if (text === null) {
      throw new Error(`ENOENT: ${full}`);
    }
    return Buffer.from(text, "utf8");
  }

  protected async _readdir(dirPath: string): Promise<TreeFsStat[]> {
    const full = this.resolvePath(dirPath);
    const key = full || ".";
    const map = this.dirChildren.get(key);
    if (!map) return [];
    const prefix = this.cwd ? `${this.cwd}/` : "";
    return Array.from(map.values()).map((stat) => ({
      ...stat,
      path:
        prefix && stat.path.startsWith(prefix) ? stat.path.slice(prefix.length) : stat.path,
    }));
  }

  protected _chdir(name: string): DetectorFilesystem {
    const nextCwd = this.resolvePath(name);
    return new GitHubTreeDetectorFilesystem({
      blobSet: this.blobSet,
      dirChildren: this.dirChildren,
      contentCache: this.contentCache,
      cwd: nextCwd,
      reader: this.reader,
    });
  }
}

type PackageJsonShape = {
  name?: string;
  private?: boolean;
  workspaces?: string[] | { packages?: string[] };
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

export function normalizeFrameworkSlug(raw: string): string {
  switch (raw.toLowerCase()) {
    case "next":
    case "nextjs":
      return "nextjs";
    case "nuxt":
    case "nuxtjs":
      return "nuxtjs";
    case "sveltekit-1":
    case "sveltekit":
      return "sveltekit";
    case "solidstart-1":
    case "solidstart":
      return "solidstart";
    case "docusaurus-2":
    case "docusaurus":
      return "docusaurus";
    default:
      return raw.toLowerCase();
  }
}

export function defaultFrameworkLabel(slug: string, fallbackName?: string | null): string {
  switch (slug) {
    case "nextjs":
      return "Next.js";
    case "tanstack-start":
      return "TanStack Start";
    case "hono":
      return "Hono";
    case "nitro":
      return "Nitro";
    case "vite":
      return "Vite";
    case "astro":
      return "Astro";
    case "nuxtjs":
      return "Nuxt";
    case "sveltekit":
      return "SvelteKit";
    case "remix":
      return "Remix";
    case "react-router":
      return "React Router";
    case "express":
      return "Express";
    case "fastify":
      return "Fastify";
    case "nestjs":
      return "NestJS";
    case "elysia":
      return "Elysia";
    case "fastapi":
      return "FastAPI";
    case "django":
      return "Django";
    case "flask":
      return "Flask";
    case "python":
      return "Python";
    case "go":
      return "Go";
    case "rust":
      return "Rust";
    case "docker":
      return "Docker";
    case "node":
      return "Node.js";
    default:
      return fallbackName?.trim() || slug;
  }
}

/**
 * Inspects a directory's full recursive file subtree + package.json + next.config
 * to accurately distinguish true Fullstack apps (API routes, server actions, DB/ORM, auth)
 * from pure Frontend static/marketing sites.
 */
function detectFullstackSignals(args: {
  dir: string;
  framework: string;
  allBlobPaths: readonly string[];
  deps: Set<string>;
  nextConfigText: string | null;
}): { isStaticExport: boolean; serverSignals: string[] } {
  const { dir, framework, allBlobPaths, deps, nextConfigText } = args;

  // Explicit Next.js static export (`output: 'export'`) is strictly frontend.
  if (
    framework === "nextjs" &&
    nextConfigText &&
    /output\s*:\s*['"]export['"]/.test(nextConfigText)
  ) {
    return { isStaticExport: true, serverSignals: ["next output: export"] };
  }

  const prefix = dir === "." ? "" : `${dir}/`;
  const signals = new Set<string>();

  for (const blob of allBlobPaths) {
    if (dir !== "." && !blob.startsWith(prefix)) continue;
    const rel = (dir === "." ? blob : blob.slice(prefix.length)).toLowerCase();
    const base = baseNameOf(rel);

    // Next.js / standard API route directories
    if (
      rel.startsWith("app/api/") ||
      rel.startsWith("src/app/api/") ||
      rel.startsWith("pages/api/") ||
      rel.startsWith("src/pages/api/")
    ) {
      signals.add("api routes");
    }

    // Next.js App Router route handlers (app/**/route.ts) excluding metadata endpoints
    if (
      (rel.startsWith("app/") || rel.startsWith("src/app/")) &&
      /^route\.(ts|tsx|js|jsx|mjs)$/.test(base) &&
      !NON_API_NEXT_METADATA_FILES.has(base)
    ) {
      signals.add("route handlers");
    }

    // Middleware / server directories
    if (
      rel === "middleware.ts" ||
      rel === "middleware.js" ||
      rel === "src/middleware.ts" ||
      rel === "src/middleware.js" ||
      rel === "proxy.ts" ||
      rel === "src/proxy.ts"
    ) {
      signals.add("server middleware");
    }

    if (
      rel.startsWith("server/api/") ||
      rel.startsWith("server/routes/") ||
      rel.startsWith("src/server/") ||
      rel.startsWith("src/routes/api/") ||
      rel.startsWith("src/pages/api/") ||
      /^\+server\.(ts|js)$/.test(base) ||
      /^\+page\.server\.(ts|js)$/.test(base)
    ) {
      signals.add("server endpoints");
    }

    // ORM / DB schema files inside this app
    if (
      rel.endsWith("schema.prisma") ||
      base.startsWith("drizzle.config.") ||
      rel.startsWith("drizzle/") ||
      rel.startsWith("prisma/") ||
      rel.startsWith("db/schema") ||
      rel.startsWith("src/db/schema") ||
      rel.startsWith("lib/prisma.") ||
      rel.startsWith("src/lib/prisma.") ||
      rel.startsWith("lib/db.") ||
      rel.startsWith("src/lib/db.")
    ) {
      signals.add("database schema");
    }

    // tRPC / server actions directories
    if (
      rel.includes("/trpc/") ||
      rel.startsWith("trpc/") ||
      rel.startsWith("actions/") ||
      rel.startsWith("src/actions/") ||
      rel.startsWith("app/actions/") ||
      rel.startsWith("src/app/actions/")
    ) {
      signals.add("server actions");
    }
  }

  // Package dependencies indicating database, ORM, auth, API server, or background jobs
  for (const dep of deps) {
    if (BACKEND_NPM_DEPS.has(dep)) {
      signals.add(dep);
      continue;
    }
    // Workspace internal backend packages (e.g. @acme/db, @acme/auth, @acme/api)
    if (dep.startsWith("@") && /\/(db|database|auth|prisma|drizzle|trpc|api)$/.test(dep)) {
      signals.add(dep);
    }
  }

  // Astro SSR adapters
  if (
    framework === "astro" &&
    (deps.has("@astrojs/node") ||
      deps.has("@astrojs/vercel") ||
      deps.has("@astrojs/cloudflare") ||
      deps.has("@astrojs/netlify"))
  ) {
    signals.add("astro ssr adapter");
  }

  return { isStaticExport: false, serverSignals: Array.from(signals).slice(0, 6) };
}

function findMatchingDockerfile(
  dir: string,
  dirName: string,
  dirFiles: Set<string>,
  allBlobPaths: readonly string[],
): string | null {
  if (dirFiles.has("dockerfile")) {
    return dir === "." ? "Dockerfile" : `${dir}/Dockerfile`;
  }
  const lowerTarget = `dockerfile.${dirName.toLowerCase()}`;
  for (const blob of allBlobPaths) {
    const base = baseNameOf(blob).toLowerCase();
    if (base === lowerTarget) return blob;
  }
  return null;
}

async function classifyDirectory(args: {
  repoFullName: string;
  repoName: string;
  branch: string;
  dir: string;
  dirFiles: Set<string>;
  allBlobPaths: readonly string[];
  pkg: PackageJsonShape | null;
  pyprojectText: string | null;
  requirementsText: string | null;
  nextConfigText: string | null;
  packageManager: DetectedPackageManager;
  isMonorepo: boolean;
  rootFs: GitHubTreeDetectorFilesystem;
}): Promise<DetectedRepoApp | null> {
  const {
    repoFullName,
    repoName,
    branch,
    dir,
    dirFiles,
    allBlobPaths,
    pkg,
    pyprojectText,
    requirementsText,
    nextConfigText,
    packageManager,
    isMonorepo,
    rootFs,
  } = args;

  const segments = dir === "." ? [] : dir.split("/").filter(Boolean);
  const dirName = segments[segments.length - 1] ?? repoName;
  const parentSeg = segments[0]?.toLowerCase() ?? "";
  const underInternalParent = INTERNAL_PARENT_DIRS.has(parentSeg);

  const hasFile = (name: string) => dirFiles.has(name.toLowerCase());
  const dockerfile = findMatchingDockerfile(dir, dirName, dirFiles, allBlobPaths);

  const deps = new Set<string>([
    ...Object.keys(pkg?.dependencies ?? {}),
    ...Object.keys(pkg?.devDependencies ?? {}),
  ]);
  const scripts = pkg?.scripts ?? {};
  const hasStartScript = Boolean(scripts.start || scripts.serve);
  const hasBuildScript = Boolean(scripts.build);
  const hasDevScript = Boolean(scripts.dev);

  let detectedPm: DetectedPackageManager = packageManager;
  let framework = "node";
  let frameworkLabel = "Node.js";
  let frameworkVersion: string | null = null;
  let kind: DetectedAppKind = "api";
  let isInternal = false;
  const signals: string[] = [];

  if (pkg) {
    // 1. Run Vercel's official `@vercel/fs-detectors` against this directory's virtual FS
    const dirFs = dir === "." ? rootFs : rootFs.chdir(dir);
    let vercelMatch: Awaited<ReturnType<typeof detectFrameworkRecord>> = null;
    try {
      vercelMatch = await detectFrameworkRecord({
        fs: dirFs,
        frameworkList: VERCEL_FRAMEWORKS,
      });
    } catch {
      vercelMatch = null;
    }

    // 2. Specialized high-precision overrides (TanStack Start, Hono, NestJS, Fastify, Express, Elysia)
    if (deps.has("@tanstack/react-start")) {
      framework = "tanstack-start";
      frameworkLabel = "TanStack Start";
      frameworkVersion =
        pkg.dependencies?.["@tanstack/react-start"] ??
        pkg.devDependencies?.["@tanstack/react-start"] ??
        null;
      signals.push("@tanstack/react-start");
    } else if (deps.has("hono") && !deps.has("next") && !deps.has("vite") && !underInternalParent) {
      framework = "hono";
      frameworkLabel = "Hono";
      frameworkVersion = pkg.dependencies?.hono ?? pkg.devDependencies?.hono ?? null;
      signals.push("hono");
    } else if (deps.has("@nestjs/core") && !underInternalParent) {
      framework = "nestjs";
      frameworkLabel = "NestJS";
      frameworkVersion = pkg.dependencies?.["@nestjs/core"] ?? null;
      signals.push("@nestjs/core");
    } else if (deps.has("fastify") && !deps.has("next") && !deps.has("vite") && !underInternalParent) {
      framework = "fastify";
      frameworkLabel = "Fastify";
      frameworkVersion = pkg.dependencies?.fastify ?? null;
      signals.push("fastify");
    } else if (deps.has("elysia") && !underInternalParent) {
      framework = "elysia";
      frameworkLabel = "Elysia";
      frameworkVersion = pkg.dependencies?.elysia ?? null;
      signals.push("elysia");
    } else if (deps.has("express") && !deps.has("next") && !deps.has("vite") && !underInternalParent) {
      framework = "express";
      frameworkLabel = "Express";
      frameworkVersion = pkg.dependencies?.express ?? null;
      signals.push("express");
    } else if (vercelMatch?.slug) {
      framework = normalizeFrameworkSlug(vercelMatch.slug);
      frameworkLabel = defaultFrameworkLabel(framework, vercelMatch.name);
      frameworkVersion = vercelMatch.detectedVersion ?? null;
      signals.push(`vercel-detector:${framework}`);
    } else if (
      !underInternalParent &&
      (deps.has("bullmq") ||
        deps.has("inngest") ||
        deps.has("@trigger.dev/sdk") ||
        /worker|cron|job|queue|pipeline/i.test(dirName)) &&
      (hasStartScript || hasBuildScript)
    ) {
      framework = "node";
      frameworkLabel = "Node Worker";
      kind = "worker";
      signals.push("worker");
    } else if (underInternalParent) {
      framework = "node";
      frameworkLabel = "Workspace package";
      kind = "api";
      isInternal = true;
      signals.push("workspace package");
    } else if (dir === "." && isMonorepo) {
      return null;
    } else if (
      !underInternalParent &&
      /^(?:agent|host[-_]?agent|collector|exporter|daemon|sidecar|shipper|probe|cli)$|[-_](?:agent|collector|exporter|daemon|sidecar|shipper)$/i.test(
        dirName,
      ) &&
      (hasStartScript || hasBuildScript || Boolean(dockerfile))
    ) {
      // Self-hosted host agents/collectors/CLIs without an HTTP server framework
      // run outside cloud PaaS deploys (e.g. customer Docker hosts), so don't
      // flag them as unmapped API services.
      framework = dockerfile ? "docker" : "node";
      frameworkLabel = dockerfile ? "Docker agent" : "Host utility";
      kind = "worker";
      isInternal = true;
      signals.push("host-agent");
      if (dockerfile) signals.push("Dockerfile");
    } else if (hasStartScript || hasDevScript || Boolean(dockerfile)) {
      framework = dockerfile ? "docker" : "node";
      frameworkLabel = dockerfile ? "Docker" : "Node.js";
      kind = "api";
      signals.push(dockerfile ? "Dockerfile" : "package.json");
    } else {
      if (isMonorepo) {
        framework = "node";
        frameworkLabel = "Workspace package";
        kind = "api";
        isInternal = true;
        signals.push("package.json");
      } else {
        return null;
      }
    }

    // 3. Smart Fullstack vs Frontend vs API vs Worker classification
    if (!isInternal) {
      if (underInternalParent) {
        isInternal = true;
      } else if (FULLSTACK_CAPABLE_SLUGS.has(framework)) {
        const fsCheck = detectFullstackSignals({
          dir,
          framework,
          allBlobPaths,
          deps,
          nextConfigText,
        });
        if (fsCheck.isStaticExport) {
          kind = "frontend";
          signals.push(...fsCheck.serverSignals);
        } else if (fsCheck.serverSignals.length > 0) {
          kind = "fullstack";
          signals.push(...fsCheck.serverSignals);
        } else {
          kind = "frontend";
        }
      } else if (FRONTEND_STATIC_SLUGS.has(framework)) {
        const fsCheck = detectFullstackSignals({
          dir,
          framework,
          allBlobPaths,
          deps,
          nextConfigText,
        });
        // A Vite/React app paired with an API server or DB inside the same directory is fullstack
        const hasEmbeddedServer =
          deps.has("express") || deps.has("hono") || deps.has("fastify") || fsCheck.serverSignals.includes("api routes");
        if (hasEmbeddedServer) {
          kind = "fullstack";
          signals.push(...fsCheck.serverSignals);
        } else {
          kind = "frontend";
        }
      } else if (API_ONLY_SLUGS.has(framework)) {
        if (
          /worker|cron|job|queue|pipeline/i.test(dirName) &&
          !deps.has("hono") &&
          !deps.has("express") &&
          !deps.has("fastify")
        ) {
          kind = "worker";
        } else {
          kind = "api";
        }
      }
    }
  } else if (hasFile("pyproject.toml") || hasFile("requirements.txt")) {
    const pyBlob = `${pyprojectText ?? ""}\n${requirementsText ?? ""}`.toLowerCase();
    detectedPm = "python";
    kind = "api";
    if (pyBlob.includes("fastapi")) {
      framework = "fastapi";
      frameworkLabel = "FastAPI";
      signals.push("fastapi");
    } else if (pyBlob.includes("django")) {
      framework = "django";
      frameworkLabel = "Django";
      kind = "fullstack";
      signals.push("django");
    } else if (pyBlob.includes("flask")) {
      framework = "flask";
      frameworkLabel = "Flask";
      signals.push("flask");
    } else {
      framework = "python";
      frameworkLabel = "Python";
      signals.push(hasFile("pyproject.toml") ? "pyproject.toml" : "requirements.txt");
    }
  } else if (hasFile("go.mod")) {
    detectedPm = "go";
    framework = "go";
    frameworkLabel = "Go";
    kind = "api";
    signals.push("go.mod");
  } else if (hasFile("cargo.toml")) {
    detectedPm = "rust";
    framework = "rust";
    frameworkLabel = "Rust";
    kind = "api";
    signals.push("Cargo.toml");
  } else if (hasFile("dockerfile")) {
    detectedPm = "docker";
    framework = "docker";
    frameworkLabel = "Docker";
    kind = "api";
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
    frameworkVersion,
    kind,
    isInternal,
    packageManager: detectedPm,
    dockerfile,
    signals: Array.from(new Set(signals)),
  };
}

/**
 * Zero-clone monorepo & multi-app detector powered by `@vercel/fs-detectors` +
 * GitHub's recursive Git Tree and read-only Contents API, with smart Fullstack
 * vs Frontend vs API vs Worker classification.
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
    {
      headers: ghHeaders(creds.token),
      signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS),
    },
  );

  if (!treeRes.ok && (treeRes.status === 401 || treeRes.status === 403 || treeRes.status === 404)) {
    throw new Error(
      treeRes.status === 403 || treeRes.status === 404
        ? `GitHub repository contents could not be read (${treeRes.status}). Ensure your GitHub connection grants Contents: Read-only access to ${repoFullName}.`
        : `GitHub tree API returned ${treeRes.status}`,
    );
  }

  const blobSet = new Set<string>();
  const dirChildren = new Map<string, Map<string, TreeFsStat>>();
  const dirFilesMap = new Map<string, Set<string>>();
  const allBlobPaths: string[] = [];
  const rootFiles = new Set<string>();

  const registerStat = (parent: string, stat: TreeFsStat) => {
    let map = dirChildren.get(parent);
    if (!map) {
      map = new Map();
      dirChildren.set(parent, map);
    }
    map.set(stat.name, stat);
  };

  if (treeRes.ok) {
    const data = (await treeRes.json()) as {
      tree?: Array<{ path?: string; type?: string }>;
    };
    for (const entry of data.tree ?? []) {
      if (!entry.path) continue;
      if (isIgnoredPath(entry.path)) continue;
      const clean = normalizeRelPath(entry.path);
      if (!clean) continue;

      const parent = parentDirOf(clean);
      const name = baseNameOf(clean);

      if (entry.type === "tree") {
        registerStat(parent, { name, path: clean, type: "dir" });
        if (!dirChildren.has(clean)) dirChildren.set(clean, new Map());
        continue;
      }

      if (entry.type !== "blob") continue;
      blobSet.add(clean);
      allBlobPaths.push(clean);
      registerStat(parent, { name, path: clean, type: "file" });

      // Ensure ancestor directories exist in dirChildren for `_hasPath`/`_readdir`
      let cur = parent;
      while (cur !== ".") {
        const up = parentDirOf(cur);
        registerStat(up, { name: baseNameOf(cur), path: cur, type: "dir" });
        cur = up;
      }

      if (pathDepth(parent) <= 2) {
        const baseLower = name.toLowerCase();
        let set = dirFilesMap.get(parent);
        if (!set) {
          set = new Set<string>();
          dirFilesMap.set(parent, set);
        }
        set.add(baseLower);
        if (parent === ".") rootFiles.add(baseLower);
      }
    }
  }

  // Detect package manager & workspace tool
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
  if (rootFiles.has("turbo.json")) {
    workspaceTool = "turborepo";
  } else if (rootFiles.has("nx.json")) {
    workspaceTool = "nx";
  } else if (rootFiles.has("pnpm-workspace.yaml")) {
    workspaceTool = "pnpm-workspaces";
  }

  const candidateDirs: string[] = [];
  for (const [dir, files] of dirFilesMap.entries()) {
    if (
      files.has("package.json") ||
      files.has("pyproject.toml") ||
      files.has("requirements.txt") ||
      files.has("go.mod") ||
      files.has("cargo.toml") ||
      files.has("dockerfile")
    ) {
      candidateDirs.push(dir);
    }
  }
  candidateDirs.sort((a, b) => pathDepth(a) - pathDepth(b) || a.localeCompare(b));
  const boundedDirs = candidateDirs.slice(0, 24);

  const contentCache = new Map<string, string | null>();
  const reader = (fullPath: string) =>
    fetchGitHubFileText(creds, owner, repo, branch, fullPath, fetchImpl);

  const rootFs = new GitHubTreeDetectorFilesystem({
    blobSet,
    dirChildren,
    contentCache,
    reader,
  });

  // Pre-fetch package manifests + next.config.* in bounded parallel batches
  const fetchedEntries = await mapWithConcurrency(boundedDirs, 6, async (dir) => {
    const files = dirFilesMap.get(dir) ?? new Set<string>();
    const prefix = dir === "." ? "" : `${dir}/`;
    const nextCfgName = [
      "next.config.ts",
      "next.config.mjs",
      "next.config.js",
      "next.config.cjs",
    ].find((f) => files.has(f));

    const fetchCached = async (rel: string | undefined): Promise<string | null> => {
      if (!rel) return null;
      const full = `${prefix}${rel}`;
      if (contentCache.has(full)) return contentCache.get(full) ?? null;
      const text = await reader(full);
      contentCache.set(full, text);
      return text;
    };

    const [pkgText, pyProjText, reqText, nextConfigText] = await Promise.all([
      files.has("package.json") ? fetchCached("package.json") : Promise.resolve(null),
      files.has("pyproject.toml") ? fetchCached("pyproject.toml") : Promise.resolve(null),
      files.has("requirements.txt") ? fetchCached("requirements.txt") : Promise.resolve(null),
      fetchCached(nextCfgName),
    ]);

    let pkg: PackageJsonShape | null = null;
    if (pkgText) {
      try {
        pkg = JSON.parse(pkgText) as PackageJsonShape;
      } catch {
        pkg = null;
      }
    }

    return { dir, files, pkg, pyProjText, reqText, nextConfigText };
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
    const detected = await classifyDirectory({
      repoFullName,
      repoName: repo,
      branch,
      dir: entry.dir,
      dirFiles: entry.files,
      allBlobPaths,
      pkg: entry.pkg,
      pyprojectText: entry.pyProjText,
      requirementsText: entry.reqText,
      nextConfigText: entry.nextConfigText,
      packageManager,
      isMonorepo,
      rootFs,
    });
    if (!detected) continue;
    if (detected.isInternal) {
      internalPackages.push(detected);
    } else {
      apps.push(detected);
    }
  }

  const kindOrder: Record<DetectedAppKind, number> = {
    fullstack: 0,
    frontend: 1,
    api: 2,
    worker: 3,
  };
  apps.sort(
    (a, b) =>
      kindOrder[a.kind] - kindOrder[b.kind] ||
      a.rootDirectory.localeCompare(b.rootDirectory),
  );
  internalPackages.sort((a, b) => a.rootDirectory.localeCompare(b.rootDirectory));

  // Optional compose file check at repo root (1 bounded read if present)
  const composeFile = [
    "docker-compose.yml",
    "docker-compose.yaml",
    "compose.yml",
    "compose.yaml",
  ].find((f) => rootFiles.has(f));
  const composeText = composeFile ? await reader(composeFile) : null;

  const infraNeeds = detectRepoInfraNeeds({
    fetchedEntries,
    allBlobPaths,
    composeText,
  });

  return {
    repoFullName,
    branch,
    isMonorepo,
    workspaceTool,
    packageManager,
    apps,
    internalPackages,
    infraNeeds,
  };
}

function detectRepoInfraNeeds(args: {
  fetchedEntries: ReadonlyArray<{
    dir: string;
    files: Set<string>;
    pkg: PackageJsonShape | null;
    pyProjText: string | null;
    reqText: string | null;
  }>;
  allBlobPaths: readonly string[];
  composeText: string | null;
}): DetectedRepoInfraNeed[] {
  const { fetchedEntries, allBlobPaths, composeText } = args;

  type NeedAcc = {
    id: string;
    kind: DetectedInfraNeedKind;
    label: string;
    suggestedProviders: Set<ProviderId>;
    evidence: Set<string>;
    detectedIn: Set<string>;
  };

  const acc = new Map<string, NeedAcc>();
  const record = (
    id: string,
    kind: DetectedInfraNeedKind,
    label: string,
    providers: readonly ProviderId[],
    evidenceItem: string,
    location: string,
  ) => {
    let cur = acc.get(id);
    if (!cur) {
      cur = {
        id,
        kind,
        label,
        suggestedProviders: new Set(),
        evidence: new Set(),
        detectedIn: new Set(),
      };
      acc.set(id, cur);
    }
    for (const p of providers) cur.suggestedProviders.add(p);
    cur.evidence.add(evidenceItem);
    cur.detectedIn.add(location);
  };

  for (const entry of fetchedEntries) {
    const loc = entry.dir === "." ? "root" : entry.dir;
    const depNames = [
      ...Object.keys(entry.pkg?.dependencies ?? {}),
      ...Object.keys(entry.pkg?.devDependencies ?? {}),
    ];

    for (const dep of depNames) {
      // PostgreSQL / Neon / Supabase
      if (dep === "@neondatabase/serverless") {
        record("postgres", "database", "PostgreSQL (Neon)", ["neon", "supabase", "coolify"], dep, loc);
      } else if (dep === "@supabase/supabase-js" || dep === "@supabase/ssr") {
        record("postgres", "database", "PostgreSQL (Supabase)", ["supabase", "neon", "coolify"], dep, loc);
      } else if (
        dep === "pg" ||
        dep === "postgres" ||
        dep === "@vercel/postgres" ||
        dep === "drizzle-orm" ||
        dep === "prisma" ||
        dep === "@prisma/client" ||
        dep === "kysely" ||
        dep === "typeorm" ||
        dep === "sequelize"
      ) {
        record(
          "postgres",
          "database",
          "PostgreSQL database",
          ["neon", "supabase", "coolify", "render", "railway"],
          dep,
          loc,
        );
      } else if (dep === "mysql2" || dep === "@planetscale/database") {
        record("mysql", "database", "MySQL database", ["coolify", "railway"], dep, loc);
      } else if (dep === "mongoose" || dep === "mongodb") {
        record("mongodb", "database", "MongoDB database", ["coolify", "railway"], dep, loc);
      } else if (dep === "@libsql/client" || dep === "better-sqlite3") {
        record("sqlite", "database", "SQLite / LibSQL database", ["coolify", "fly"], dep, loc);
      } else if (dep === "@upstash/redis" || dep === "@upstash/ratelimit") {
        record("redis", "cache", "Redis (Upstash)", ["upstash", "coolify", "render", "railway"], dep, loc);
      } else if (dep === "ioredis" || dep === "redis" || dep === "@vercel/kv" || dep === "bullmq") {
        record("redis", "cache", "Redis cache", ["upstash", "coolify", "render", "railway"], dep, loc);
      } else if (dep === "inngest") {
        record("inngest", "queue", "Inngest background jobs", ["inngest"], dep, loc);
      } else if (dep === "@trigger.dev/sdk") {
        record("trigger_dev", "worker", "Trigger.dev jobs", ["trigger_dev"], dep, loc);
      } else if (
        dep === "@sentry/nextjs" ||
        dep === "@sentry/node" ||
        dep === "@sentry/react" ||
        dep === "@sentry/browser" ||
        dep === "@sentry/sveltekit" ||
        dep === "@sentry/astro"
      ) {
        record("sentry", "observability", "Sentry error tracking", ["sentry"], dep, loc);
      } else if (dep === "posthog-js" || dep === "posthog-node") {
        record("posthog", "observability", "PostHog analytics", ["posthog"], dep, loc);
      } else if (dep === "@next/third-parties" || dep === "react-ga4") {
        record("google_analytics", "observability", "Google Analytics", ["google_analytics"], dep, loc);
      } else if (dep === "@logtail/node" || dep === "@logtail/js" || dep.startsWith("@betterstack/")) {
        record("better_stack", "observability", "Better Stack monitoring", ["better_stack"], dep, loc);
      } else if (dep === "resend") {
        record("resend", "observability", "Resend email", ["resend"], dep, loc);
      }
    }

    const pyBlob = `${entry.pyProjText ?? ""}\n${entry.reqText ?? ""}`.toLowerCase();
    if (pyBlob.trim()) {
      if (/\b(psycopg2|psycopg|asyncpg|sqlalchemy|alembic)\b/.test(pyBlob)) {
        record("postgres", "database", "PostgreSQL database", ["neon", "supabase", "coolify", "render"], "python db driver", loc);
      }
      if (/\b(redis|celery|rq)\b/.test(pyBlob)) {
        record("redis", "cache", "Redis cache", ["upstash", "coolify", "render"], "redis", loc);
      }
      if (/\bsentry-sdk\b/.test(pyBlob)) {
        record("sentry", "observability", "Sentry error tracking", ["sentry"], "sentry-sdk", loc);
      }
      if (/\bposthog\b/.test(pyBlob)) {
        record("posthog", "observability", "PostHog analytics", ["posthog"], "posthog", loc);
      }
      if (/\bresend\b/.test(pyBlob)) {
        record("resend", "observability", "Resend email", ["resend"], "resend", loc);
      }
    }
  }

  // File-tree signals (Prisma, Drizzle, Sentry configs, Cloudflare Wrangler)
  for (const blob of allBlobPaths) {
    const lower = blob.toLowerCase();
    const base = baseNameOf(lower);
    const parent = parentDirOf(blob);
    const loc = parent === "." ? "root" : parent;
    if (base === "schema.prisma" || base.startsWith("drizzle.config.")) {
      record(
        "postgres",
        "database",
        "PostgreSQL database",
        ["neon", "supabase", "coolify", "render", "railway"],
        base,
        loc,
      );
    } else if (/^sentry\.(client|server|edge)\.config\./.test(base)) {
      record("sentry", "observability", "Sentry error tracking", ["sentry"], base, loc);
    } else if (base === "wrangler.toml" || base === "wrangler.jsonc") {
      record("cloudflare_dns", "dns", "Cloudflare DNS / Edge", ["cloudflare_dns"], base, loc);
    }
  }

  // Optional docker-compose signals (postgres, redis, mysql, mongo)
  if (composeText) {
    const lower = composeText.toLowerCase();
    if (/\bimage:\s*['"]?(postgres|pgvector|postgis)/.test(lower)) {
      record(
        "postgres",
        "database",
        "PostgreSQL database",
        ["neon", "supabase", "coolify", "render", "railway"],
        "docker-compose",
        "root",
      );
    }
    if (/\bimage:\s*['"]?(redis|valkey|dragonfly)/.test(lower)) {
      record("redis", "cache", "Redis cache", ["upstash", "coolify", "render", "railway"], "docker-compose", "root");
    }
    if (/\bimage:\s*['"]?(mysql|mariadb)/.test(lower)) {
      record("mysql", "database", "MySQL database", ["coolify", "railway"], "docker-compose", "root");
    }
    if (/\bimage:\s*['"]?mongo/.test(lower)) {
      record("mongodb", "database", "MongoDB database", ["coolify", "railway"], "docker-compose", "root");
    }
  }

  // Upgrade PostgreSQL label if specific managed provider SDK was found
  const pgAcc = acc.get("postgres");
  if (pgAcc) {
    if (pgAcc.evidence.has("@neondatabase/serverless")) {
      pgAcc.label = "PostgreSQL (Neon)";
    } else if (pgAcc.evidence.has("@supabase/supabase-js") || pgAcc.evidence.has("@supabase/ssr")) {
      pgAcc.label = "PostgreSQL (Supabase)";
    }
  }
  const redisAcc = acc.get("redis");
  if (redisAcc && (redisAcc.evidence.has("@upstash/redis") || redisAcc.evidence.has("@upstash/ratelimit"))) {
    redisAcc.label = "Redis (Upstash)";
  }

  const order: Record<DetectedInfraNeedKind, number> = {
    database: 0,
    cache: 1,
    queue: 2,
    worker: 3,
    dns: 4,
    observability: 5,
  };

  return Array.from(acc.values())
    .map((item) => ({
      id: item.id,
      kind: item.kind,
      label: item.label,
      suggestedProviders: Array.from(item.suggestedProviders),
      evidence: Array.from(item.evidence).slice(0, 4),
      detectedIn: Array.from(item.detectedIn).slice(0, 4),
    }))
    .sort((a, b) => order[a.kind] - order[b.kind] || a.label.localeCompare(b.label));
}
