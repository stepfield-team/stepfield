import assert from "node:assert/strict";
import test from "node:test";
import { detectGitHubRepoApps, extractEnvVarReferences, parseDotEnv } from "./repo-detector";

test("extractEnvVarReferences extracts JS/TS, Python, Go, and compose env vars while skipping platform defaults", () => {
  const sample = `
    const db = process.env.DATABASE_URL;
    const key = process.env["STRIPE_SECRET_KEY"];
    const pub = import.meta.env.VITE_API_BASE;
    const flaskSecret = os.environ.get("SECRET_KEY", "dev");
    const redis = os.getenv('REDIS_URL');
    const port = process.env.PORT;
    const env = process.env.NODE_ENV;
  `;
  assert.deepEqual(extractEnvVarReferences(sample), [
    "DATABASE_URL",
    "STRIPE_SECRET_KEY",
    "VITE_API_BASE",
    "SECRET_KEY",
    "REDIS_URL",
  ]);
});

function b64(obj: unknown): string {
  const text = typeof obj === "string" ? obj : JSON.stringify(obj);
  return Buffer.from(text, "utf8").toString("base64");
}

test("parseDotEnv extracts KEY=VALUE pairs, handles quotes, export prefix, and comments", () => {
  const sample = `
    # Database config
    DATABASE_URL="postgres://user:pass@host:5432/db"
    export REDIS_URL='redis://localhost:6379'
    API_KEY=sk_live_12345 # inline comment
    invalid-key=ignored
    EMPTY_VAR=
  `;
  const parsed = parseDotEnv(sample);
  assert.deepEqual(parsed, [
    { key: "DATABASE_URL", value: "postgres://user:pass@host:5432/db" },
    { key: "REDIS_URL", value: "redis://localhost:6379" },
    { key: "API_KEY", value: "sk_live_12345" },
    { key: "EMPTY_VAR", value: "" },
  ]);
});

test("detectGitHubRepoApps classifies a Turborepo monorepo like Stepfield accurately", async () => {
  const treePaths = [
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "turbo.json",
    ".env.example",
    "apps/api/package.json",
    "apps/api/src/index.ts",
    "apps/app/package.json",
    "apps/app/vite.config.ts",
    "apps/web/package.json",
    "apps/web/next.config.ts",
    "packages/auth/package.json",
    "packages/ui/package.json",
  ];

  const files: Record<string, string> = {
    "package.json": JSON.stringify({
      name: "stepfield",
      private: true,
      scripts: { build: "turbo build", dev: "turbo dev" },
    }),
    ".env.example": "DATABASE_URL=\nBETTER_AUTH_SECRET=\n",
    "apps/api/package.json": JSON.stringify({
      name: "@stepfield/api",
      scripts: { dev: "tsx watch src/index.ts", build: "tsdown", start: "node dist/index.js" },
      dependencies: { hono: "^5.0.0" },
    }),
    "apps/app/package.json": JSON.stringify({
      name: "@stepfield/app",
      scripts: { dev: "vite dev", build: "vite build", start: "node .output/server/index.mjs" },
      dependencies: { "@tanstack/react-start": "^1.0.0", nitro: "^3.0.0" },
    }),
    "apps/web/package.json": JSON.stringify({
      name: "web",
      scripts: { dev: "next dev", build: "next build", start: "next start" },
      dependencies: { next: "^16.0.0", react: "^19.0.0" },
    }),
    "packages/auth/package.json": JSON.stringify({
      name: "@stepfield/auth",
      dependencies: { "better-auth": "^1.7.0", hono: "^5.0.0" },
    }),
    "packages/ui/package.json": JSON.stringify({
      name: "@stepfield/ui",
      dependencies: { "radix-ui": "^1.9.1" },
    }),
  };

  const mockFetch = (async (input: string | URL) => {
    const url = String(input);
    if (url.includes("/git/trees/")) {
      return new Response(
        JSON.stringify({
          tree: treePaths.map((path) => ({ path, type: "blob" })),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    const match = url.match(/\/contents\/([^?]+)/);
    if (match) {
      const filePath = decodeURIComponent(match[1]!);
      if (filePath in files) {
        return new Response(
          JSON.stringify({ content: b64(files[filePath]!), encoding: "base64" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  const result = await detectGitHubRepoApps(
    { token: "gho_test" },
    "abhas-kumar-sinha",
    "stepfield",
    "main",
    mockFetch,
  );

  assert.equal(result.isMonorepo, true);
  assert.equal(result.workspaceTool, "turborepo");
  assert.equal(result.packageManager, "pnpm");
  assert.deepEqual(result.rootEnvHints, ["DATABASE_URL", "BETTER_AUTH_SECRET"]);

  assert.equal(result.apps.length, 3);
  const byDir = new Map(result.apps.map((a) => [a.rootDirectory, a]));

  const web = byDir.get("apps/web");
  assert.ok(web);
  assert.equal(web.framework, "nextjs");
  assert.equal(web.frameworkLabel, "Next.js");
  assert.equal(web.kind, "frontend");
  assert.equal(web.suggestedRoute, "/");
  assert.equal(web.outputDirectory, ".next");
  assert.equal(web.buildCommand, "pnpm build");

  const app = byDir.get("apps/app");
  assert.ok(app);
  assert.equal(app.framework, "nitro");
  assert.equal(app.kind, "frontend");
  assert.equal(app.suggestedRoute, "/dashboard");
  assert.equal(app.outputDirectory, ".output");

  const api = byDir.get("apps/api");
  assert.ok(api);
  assert.equal(api.framework, "hono");
  assert.equal(api.frameworkLabel, "Hono");
  assert.equal(api.kind, "api");
  assert.equal(api.suggestedRoute, "/api");
  assert.equal(api.startCommand, "pnpm start");

  assert.equal(result.internalPackages.length, 2);
  assert.deepEqual(
    result.internalPackages.map((p) => p.rootDirectory),
    ["packages/auth", "packages/ui"],
  );
  assert.equal(result.internalPackages[0]!.isInternal, true);
  assert.equal(result.internalPackages[0]!.frameworkLabel, "Node");
});

test("detectGitHubRepoApps detects a standalone FastAPI repo at root", async () => {
  const mockFetch = (async (input: string | URL) => {
    const url = String(input);
    if (url.includes("/git/trees/")) {
      return new Response(
        JSON.stringify({
          tree: [
            { path: "requirements.txt", type: "blob" },
            { path: "main.py", type: "blob" },
            { path: ".env.example", type: "blob" },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes("/contents/requirements.txt")) {
      return new Response(
        JSON.stringify({ content: b64("fastapi==0.115.0\nuvicorn==0.30.0\n"), encoding: "base64" }),
        { status: 200 },
      );
    }
    if (url.includes("/contents/.env.example")) {
      return new Response(
        JSON.stringify({ content: b64("OPENAI_API_KEY=\n"), encoding: "base64" }),
        { status: 200 },
      );
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  const result = await detectGitHubRepoApps(
    { token: "gho_test" },
    "acme",
    "ml-api",
    "main",
    mockFetch,
  );

  assert.equal(result.isMonorepo, false);
  assert.equal(result.apps.length, 1);
  assert.equal(result.apps[0]!.rootDirectory, ".");
  assert.equal(result.apps[0]!.framework, "fastapi");
  assert.equal(result.apps[0]!.frameworkLabel, "FastAPI");
  assert.equal(result.apps[0]!.kind, "api");
  assert.deepEqual(result.apps[0]!.envHints, ["OPENAI_API_KEY"]);
});
