import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectGitHubRepoApps } from "./repo-detector";

function makeMockGitHubFetch(files: Record<string, string>): typeof fetch {
  const tree = Object.keys(files).map((path) => ({ path, type: "blob" }));
  return async (url) => {
    const target = String(url);
    if (target.includes("/git/trees/")) {
      return new Response(JSON.stringify({ tree }), { status: 200 });
    }
    const match = target.match(/\/contents\/([^?]+)/);
    if (match) {
      const filePath = decodeURIComponent(match[1]!);
      const raw = files[filePath];
      if (raw !== undefined) {
        return new Response(
          JSON.stringify({
            encoding: "base64",
            content: Buffer.from(raw, "utf8").toString("base64"),
          }),
          { status: 200 },
        );
      }
    }
    return new Response("Not Found", { status: 404 });
  };
}

describe("repo-detector (@vercel/fs-detectors + smart fullstack analysis)", () => {
  it("classifies a Next.js app with API routes & database deps as fullstack (not frontend-only)", async () => {
    const mockFetch = makeMockGitHubFetch({
      "package.json": JSON.stringify({
        name: "saas-app",
        scripts: { dev: "next dev", build: "next build", start: "next start" },
        dependencies: {
          next: "16.1.0",
          react: "19.0.0",
          "drizzle-orm": "^0.40.0",
          "better-auth": "^1.4.0",
        },
      }),
      "next.config.ts": "export default {};",
      "src/app/page.tsx": "export default function Home() { return null; }",
      "src/app/api/projects/route.ts": "export async function GET() { return Response.json({}); }",
      "drizzle.config.ts": "export default {};",
    });

    const res = await detectGitHubRepoApps(
      { token: "ghp_test" },
      "acme",
      "saas-app",
      "main",
      mockFetch,
    );

    assert.equal(res.isMonorepo, false);
    assert.equal(res.apps.length, 1);
    assert.equal(res.apps[0]?.framework, "nextjs");
    assert.equal(res.apps[0]?.frameworkLabel, "Next.js");
    assert.equal(res.apps[0]?.kind, "fullstack");
    assert.ok(res.apps[0]?.signals.includes("api routes"));
  });

  it("classifies a static Next.js marketing site without API routes or DB as frontend", async () => {
    const mockFetch = makeMockGitHubFetch({
      "package.json": JSON.stringify({
        name: "marketing-site",
        scripts: { dev: "next dev", build: "next build" },
        dependencies: { next: "16.1.0", react: "19.0.0" },
      }),
      "next.config.ts": 'export default { output: "export" };',
      "src/app/page.tsx": "export default function Home() { return null; }",
      "src/app/robots.ts": "export default function robots() { return {}; }",
    });

    const res = await detectGitHubRepoApps(
      { token: "ghp_test" },
      "acme",
      "marketing-site",
      "main",
      mockFetch,
    );

    assert.equal(res.apps.length, 1);
    assert.equal(res.apps[0]?.framework, "nextjs");
    assert.equal(res.apps[0]?.kind, "frontend");
  });

  it("detects Turborepo monorepo apps cleanly (Next.js frontend, TanStack Start fullstack, Hono API, internal UI pkg)", async () => {
    const mockFetch = makeMockGitHubFetch({
      "package.json": JSON.stringify({ name: "stepfield", private: true }),
      "pnpm-workspace.yaml": "packages:\n  - apps/*\n  - packages/*",
      "turbo.json": JSON.stringify({ tasks: { build: {} } }),
      "dockerfiles/Dockerfile.api": "FROM node:22",
      "apps/web/package.json": JSON.stringify({
        name: "web",
        dependencies: { next: "16.5.3", react: "19.0.0" },
      }),
      "apps/web/src/app/page.tsx": "export default () => null;",
      "apps/app/package.json": JSON.stringify({
        name: "@stepfield/app",
        dependencies: {
          "@tanstack/react-start": "1.170.3",
          "@stepfield/auth": "workspace:*",
          react: "19.0.0",
        },
      }),
      "apps/app/src/routes/index.tsx": "export default () => null;",
      "apps/api/package.json": JSON.stringify({
        name: "@stepfield/api",
        dependencies: {
          hono: "5.0.0",
          "drizzle-orm": "0.40.0",
          ioredis: "5.4.0",
          inngest: "4.0.0",
          resend: "4.0.0",
        },
      }),
      "apps/api/src/index.ts": "export default {};",
      "packages/ui/package.json": JSON.stringify({
        name: "@stepfield/ui",
        dependencies: { clsx: "2.1.0" },
      }),
    });

    const res = await detectGitHubRepoApps(
      { token: "ghp_test" },
      "stepfield-team",
      "stepfield",
      "main",
      mockFetch,
    );

    assert.equal(res.isMonorepo, true);
    assert.equal(res.workspaceTool, "turborepo");
    assert.equal(res.packageManager, "pnpm");
    assert.equal(res.apps.length, 3);
    assert.equal(res.internalPackages.length, 1);
    assert.equal(res.internalPackages[0]?.rootDirectory, "packages/ui");

    const web = res.apps.find((a) => a.rootDirectory === "apps/web");
    const app = res.apps.find((a) => a.rootDirectory === "apps/app");
    const api = res.apps.find((a) => a.rootDirectory === "apps/api");

    assert.equal(web?.framework, "nextjs");
    assert.equal(web?.kind, "frontend");

    assert.equal(app?.framework, "tanstack-start");
    assert.equal(app?.kind, "fullstack");

    assert.equal(api?.framework, "hono");
    assert.equal(api?.kind, "api");
    assert.equal(api?.dockerfile, "dockerfiles/Dockerfile.api");

    // Verifies codebase infrastructure dependency analysis
    const needIds = new Set(res.infraNeeds.map((n) => n.id));
    assert.ok(needIds.has("postgres"));
    assert.ok(needIds.has("redis"));
    assert.ok(needIds.has("inngest"));
    assert.ok(needIds.has("resend"));
  });

  it("excludes self-hosted Docker host agents (apps/agent) from deployable cloud API services", async () => {
    const mockFetch = makeMockGitHubFetch({
      "package.json": JSON.stringify({ name: "stepfield", private: true }),
      "pnpm-workspace.yaml": "packages:\n  - apps/*",
      "dockerfiles/Dockerfile.agent": "FROM node:22",
      "apps/api/package.json": JSON.stringify({
        name: "@stepfield/api",
        scripts: { start: "node dist/index.js" },
        dependencies: { hono: "5.0.0" },
      }),
      "apps/agent/package.json": JSON.stringify({
        name: "@stepfield/agent",
        scripts: { build: "tsc", start: "node dist/agent.js" },
        dependencies: { pg: "^8.16.0", ioredis: "6.2.0" },
      }),
    });

    const res = await detectGitHubRepoApps(
      { token: "ghp_test" },
      "stepfield-team",
      "stepfield",
      "main",
      mockFetch,
    );

    assert.equal(res.apps.length, 1);
    assert.equal(res.apps[0]?.rootDirectory, "apps/api");
    assert.equal(res.internalPackages.length, 1);
    assert.equal(res.internalPackages[0]?.rootDirectory, "apps/agent");
    assert.equal(res.internalPackages[0]?.kind, "worker");
    assert.equal(res.internalPackages[0]?.frameworkLabel, "Docker agent");
    assert.equal(res.internalPackages[0]?.isInternal, true);
  });
});
