import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { PROVIDER_IDS } from "@stepfield/contracts";
import { PROVIDER_CATALOG, getProviderCatalogEntry } from "./catalog";
import { createCloudflareDnsConnector } from "./cloudflare-dns";
import { createGitHubConnector, getGitHubCommitChanges } from "./github";
import { getConnector } from "./index";
import { normalizeRoutePattern, parseLogEndpointMetrics } from "./log-apm";
import {
  buildAuthorizeUrl,
  exchangeGitHubUserToken,
  generatePkcePair,
  getOAuthConfiguredMap,
  listGitHubUserInstallations,
} from "./oauth";
import { createVercelConnector } from "./vercel";

describe("provider catalog", () => {
  it("lists all 18 Stepfield read-only providers with Cloudflare strictly DNS-only", () => {
    assert.equal(PROVIDER_CATALOG.length, 18);
    const cf = getProviderCatalogEntry("cloudflare_dns");
    assert.equal(cf.category, "dns");
    assert.ok(cf.leastPrivilegeScopes.every((s) => !/worker|r2|billing|write/i.test(s)));
  });
});

describe("GitHub connector", () => {
  it("verifies HMAC-SHA256 webhook signatures in constant time", () => {
    const gh = createGitHubConnector();
    const body = JSON.stringify({ action: "completed" });
    const sig = `sha256=${createHmac("sha256", "whsec_test").update(body).digest("hex")}`;
    assert.equal(gh.verifyWebhook(body, sig, "whsec_test"), true);
    assert.equal(gh.verifyWebhook(body, "sha256=bad", "whsec_test"), false);
  });

  it("maps repositories and real GitHub Deployments API (never importing arbitrary repos)", async () => {
    const gh = createGitHubConnector(async (url) => {
      const target = String(url);
      if (target.includes("/user/repos")) {
        return new Response(
          JSON.stringify([
            {
              id: 1,
              full_name: "stepfield/web",
              html_url: "https://github.com/stepfield/web",
              default_branch: "main",
              private: true,
              pushed_at: "2026-12-23T10:00:00Z",
            },
          ]),
          { status: 200 },
        );
      }
      if (target.includes("/deployments/501/statuses")) {
        return new Response(
          JSON.stringify([
            {
              state: "success",
              environment_url: "https://stepfield.dev",
              updated_at: "2026-12-23T10:02:00Z",
            },
          ]),
          { status: 200 },
        );
      }
      if (target.includes("/repos/stepfield/web/deployments")) {
        return new Response(
          JSON.stringify([
            {
              id: 501,
              sha: "abcdef1234567890",
              ref: "main",
              environment: "production",
              description: "feat: release board",
              created_at: "2026-12-23T10:00:00Z",
            },
          ]),
          { status: 200 },
        );
      }
      return new Response("[]", { status: 200 });
    });

    const resources = await gh.listResources({ token: "ghp_test" });
    assert.equal(resources[0]?.name, "stepfield/web");
    // Without an explicit project repo resourceId, returns [] so random repos are never tracked
    const unscoped = await gh.listDeployments({ token: "ghp_test" });
    assert.equal(unscoped.length, 0);

    const deps = await gh.listDeployments({ token: "ghp_test" }, { resourceId: "stepfield/web" });
    assert.equal(deps.length, 1);
    assert.equal(deps[0]?.commitSha, "abcdef1234567890");
    assert.equal(deps[0]?.commitMessage, "feat: release board");
    assert.equal(deps[0]?.status, "ready");
    assert.equal(deps[0]?.url, "https://stepfield.dev");
  });

  it("supplements deployments with active GitHub Actions runs missing a Deployment object", async () => {
    const gh = createGitHubConnector(async (url) => {
      const target = String(url);
      if (target.includes("/repos/stepfield/web/deployments")) {
        return new Response(
          JSON.stringify([
            {
              id: 501,
              sha: "d9c2354000000000",
              ref: "main",
              environment: "production",
              description: "old deploy",
              created_at: "2026-12-20T10:00:00Z",
            },
          ]),
          { status: 200 },
        );
      }
      if (target.includes("/deployments/501/statuses")) {
        return new Response(
          JSON.stringify([{ state: "success", updated_at: "2026-12-20T10:01:00Z" }]),
          { status: 200 },
        );
      }
      if (target.includes("/repos/stepfield/web/actions/runs")) {
        return new Response(
          JSON.stringify({
            workflow_runs: [
              {
                id: 999,
                name: "CI",
                head_sha: "5767309abcdef000",
                head_branch: "main",
                head_commit: { message: "fix: live builds\n\ndetails" },
                status: "in_progress",
                conclusion: null,
                html_url: "https://github.com/stepfield/web/actions/runs/999",
                created_at: "2027-01-01T17:00:00Z",
              },
              {
                id: 998,
                name: "CI",
                head_sha: "d9c2354000000000",
                head_branch: "main",
                status: "completed",
                conclusion: "success",
                created_at: "2026-12-20T10:00:00Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("[]", { status: 200 });
    });

    const deps = await gh.listDeployments({ token: "ghp_test" }, { resourceId: "stepfield/web" });
    assert.equal(deps.length, 2);
    assert.equal(deps[0]?.externalDeploymentId, "gh-run:999");
    assert.equal(deps[0]?.commitSha, "5767309abcdef000");
    assert.equal(deps[0]?.status, "building");
    assert.equal(deps[0]?.commitMessage, "fix: live builds");
    assert.equal(deps[1]?.externalDeploymentId, "gh-dep-501");
  });

  it("inspects commit changed files read-only while redacting .env and key file patches", async () => {
    const result = await getGitHubCommitChanges(
      { token: "ghp_test" },
      "stepfield/api",
      "abc1234567890",
      async (url) => {
        const target = String(url);
        if (target.includes("/pulls")) {
          return new Response(
            JSON.stringify([
              {
                number: 42,
                title: "Tune connection pool",
                state: "closed",
                html_url: "https://github.com/stepfield/api/pull/42",
                merged_at: "2026-12-20T10:00:00Z",
              },
            ]),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            sha: "abc1234567890deadbeef",
            html_url: "https://github.com/stepfield/api/commit/abc1234",
            commit: {
              message: "fix: pool limit",
              author: { name: "Abhas", date: "2026-12-20T09:55:00Z" },
            },
            author: { login: "abhas" },
            stats: { total: 10, additions: 7, deletions: 3 },
            files: [
              {
                filename: "src/db.ts",
                status: "modified",
                additions: 5,
                deletions: 2,
                changes: 7,
                patch: "@@ -1,2 +1,5 @@\n+const max = 20;",
              },
              {
                filename: ".env.production",
                status: "modified",
                additions: 2,
                deletions: 1,
                changes: 3,
                patch: "+DATABASE_URL=postgres://secret@host/db",
              },
            ],
          }),
          { status: 200 },
        );
      },
    );

    assert.ok(result);
    assert.equal(result.shortSha, "abc1234");
    assert.equal(result.pullRequests[0]?.number, 42);
    assert.equal(result.files.length, 2);
    assert.equal(result.files[0]?.patchRedacted, false);
    assert.ok(result.files[0]?.patchPreview?.includes("max = 20"));
    assert.equal(result.files[1]?.filename, ".env.production");
    assert.equal(result.files[1]?.patchRedacted, true);
    assert.equal(result.files[1]?.patchPreview, null);
  });
});

describe("Vercel connector", () => {
  it("verifies HMAC-SHA1 webhook signatures and lists read-only projects & deployments", async () => {
    const vercel = createVercelConnector(async (url) => {
      const target = String(url);
      if (target.includes("/v9/projects")) {
        return new Response(
          JSON.stringify({
            projects: [
              {
                id: "prj_web",
                name: "stepfield-web",
                framework: "nextjs",
                link: { org: "acme", repo: "stepfield" },
                targets: {
                  production: {
                    id: "dpl_1",
                    readyState: "READY",
                    url: "stepfield.dev",
                  },
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          deployments: [
            {
              uid: "dpl_1",
              name: "stepfield-web",
              url: "stepfield-web-abc.vercel.app",
              state: "READY",
              target: "production",
              created: 1766500000000,
              ready: 1766500045000,
              meta: { githubCommitSha: "abcdef1234", githubCommitMessage: "ship analytics" },
            },
          ],
        }),
        { status: 200 },
      );
    });
    const body = JSON.stringify({ type: "deployment.succeeded" });
    const sig = createHmac("sha1", "vsec_1").update(body).digest("hex");
    assert.equal(vercel.verifyWebhook(body, sig, "vsec_1"), true);
    assert.equal(vercel.verifyWebhook(body, "wrong", "vsec_1"), false);

    const resources = await vercel.listResources({ token: "vcp_read" });
    assert.equal(resources.length, 1);
    assert.equal(resources[0]?.externalId, "prj_web");
    assert.equal(resources[0]?.status, "healthy");

    const deps = await vercel.listDeployments({ token: "vcp_read" }, { resourceId: "prj_web" });
    assert.equal(deps.length, 1);
    assert.equal(deps[0]?.externalDeploymentId, "dpl_1");
    assert.equal(deps[0]?.status, "ready");
  });
});

describe("all 17 read-only connectors and OAuth helpers", () => {
  it("instantiates a read-only connector for every provider ID", () => {
    for (const id of PROVIDER_IDS) {
      const connector = getConnector(id);
      assert.equal(connector.provider, id);
    }
  });

  it("builds strictly read-only Cloudflare DNS, Railway viewer, GA4, PostHog, and GitHub App authorize URLs with PKCE", () => {
    const pkce = generatePkcePair();
    assert.ok(pkce.codeVerifier.length >= 32);
    assert.ok(pkce.codeChallenge.length >= 32);

    const env = {
      githubAppId: "12345",
      githubAppSlug: "stepfield-app",
      githubAppPrivateKey: "key",
      cloudflareOauthClientId: "cf_id",
      cloudflareOauthClientSecret: "cf_sec",
      googleAnalyticsOauthClientId: "ga_id",
      googleAnalyticsOauthClientSecret: "ga_sec",
    };
    const configured = getOAuthConfiguredMap(env);
    assert.equal(configured.github, true);
    assert.equal(configured.cloudflare_dns, true);
    assert.equal(configured.google_analytics, true);
    assert.equal(configured.vercel, false);

    const ghUrl = new URL(
      buildAuthorizeUrl({
        provider: "github",
        env,
        redirectUri: "http://localhost:4200/api/v1/connections/oauth/github/callback",
        state: "state1234567890123",
        codeChallenge: pkce.codeChallenge,
      }),
    );
    assert.equal(ghUrl.pathname, "/apps/stepfield-app/installations/new");

    const ghUserAuthUrl = new URL(
      buildAuthorizeUrl({
        provider: "github",
        env: {
          ...env,
          githubAppClientId: "Iv1.test",
          githubAppClientSecret: "gh_sec_test",
        },
        redirectUri: "http://localhost:4200/api/v1/connections/oauth/github/callback",
        state: "state1234567890123",
        codeChallenge: pkce.codeChallenge,
      }),
    );
    assert.equal(ghUserAuthUrl.origin, "https://github.com");
    assert.equal(ghUserAuthUrl.pathname, "/login/oauth/authorize");
    assert.equal(ghUserAuthUrl.searchParams.get("client_id"), "Iv1.test");

    const ghForcedInstallUrl = new URL(
      buildAuthorizeUrl({
        provider: "github",
        env: {
          ...env,
          githubAppClientId: "Iv1.test",
          githubAppClientSecret: "gh_sec_test",
        },
        redirectUri: "http://localhost:4200/api/v1/connections/oauth/github/callback",
        state: "state1234567890123",
        codeChallenge: pkce.codeChallenge,
        intent: "install",
      }),
    );
    assert.equal(ghForcedInstallUrl.pathname, "/apps/stepfield-app/installations/new");

    const cfUrl = new URL(
      buildAuthorizeUrl({
        provider: "cloudflare_dns",
        env,
        redirectUri: "http://localhost:4200/api/v1/connections/oauth/cloudflare_dns/callback",
        state: "state1234567890123",
        codeChallenge: pkce.codeChallenge,
      }),
    );
    assert.equal(cfUrl.searchParams.get("code_challenge_method"), "S256");
    assert.equal(cfUrl.searchParams.get("scope"), "zone.read dns.read");

    const gaUrl = new URL(
      buildAuthorizeUrl({
        provider: "google_analytics",
        env,
        redirectUri: "http://localhost:4200/api/v1/connections/oauth/google_analytics/callback",
        state: "state1234567890123",
        codeChallenge: pkce.codeChallenge,
      }),
    );
    assert.equal(gaUrl.searchParams.get("access_type"), "offline");
    assert.equal(gaUrl.searchParams.get("prompt"), "consent");

    const rwUrl = new URL(
      buildAuthorizeUrl({
        provider: "railway",
        env: { ...env, railwayOauthClientId: "rw_id", railwayOauthClientSecret: "rw_sec" },
        redirectUri: "http://localhost:4200/api/v1/connections/oauth/railway/callback",
        state: "state1234567890123",
        codeChallenge: pkce.codeChallenge,
      }),
    );
    assert.equal(
      rwUrl.searchParams.get("scope"),
      "openid email profile offline_access workspace:viewer project:viewer",
    );

    const phUrl = new URL(
      buildAuthorizeUrl({
        provider: "posthog",
        env: { ...env, posthogOauthClientId: "ph_id" },
        redirectUri: "http://localhost:4200/api/v1/connections/oauth/posthog/callback",
        state: "state1234567890123",
        codeChallenge: pkce.codeChallenge,
      }),
    );
    assert.ok(phUrl.searchParams.get("scope")?.includes("organization:read"));
  });

  it("verifies Vercel integration team tokens even when /v2/user returns 404", async () => {
    const vercel = createVercelConnector(async (url) => {
      const target = String(url);
      if (target.includes("/v2/user")) {
        return new Response(
          JSON.stringify({ error: { code: "not_found", message: "User not found" } }),
          { status: 404 },
        );
      }
      if (target.includes("/v2/teams/team_abc")) {
        return new Response(
          JSON.stringify({ id: "team_abc", name: "Acme Team", slug: "acme" }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ projects: [] }), { status: 200 });
    });
    const teamRes = await vercel.verify({
      token: "vcp_team_oauth",
      teamId: "team_abc",
      authMethod: "oauth",
    });
    assert.equal(teamRes.ok, true);
    assert.equal(teamRes.externalAccountId, "team_abc");
    assert.equal(teamRes.accountLabel, "Acme Team");

    const personalScoped = createVercelConnector(async (url) => {
      const target = String(url);
      if (target.includes("/v2/user")) {
        return new Response(JSON.stringify({ error: { code: "not_found" } }), { status: 404 });
      }
      return new Response(
        JSON.stringify({ projects: [{ accountId: "usr_123", name: "web" }] }),
        { status: 200 },
      );
    });
    const scopedRes = await personalScoped.verify({ token: "vcp_scoped", authMethod: "oauth" });
    assert.equal(scopedRes.ok, true);
    assert.equal(scopedRes.externalAccountId, "usr_123");

    const listFallback = createVercelConnector(async (url) => {
      const target = String(url);
      if (target.includes("/v2/teams/team_xyz")) {
        return new Response(JSON.stringify({ error: { code: "forbidden" } }), { status: 403 });
      }
      if (target.includes("/v2/teams?limit=50")) {
        return new Response(
          JSON.stringify({
            teams: [{ id: "team_xyz", name: "Stepfield Prod", slug: "stepfield-prod" }],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ projects: [] }), { status: 200 });
    });
    const listRes = await listFallback.verify({
      token: "vcp_team_oauth",
      teamId: "team_xyz",
      authMethod: "oauth",
    });
    assert.equal(listRes.ok, true);
    assert.equal(listRes.accountLabel, "Stepfield Prod");
  });

  it("discovers Railway services, Postgres, and Redis, tails build + runtime logs, and explains missing scopes", async () => {
    const rwOk = getConnector("railway", async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
      if (body.query?.includes("me { workspaces")) {
        return new Response(
          JSON.stringify({ data: { me: { workspaces: [{ id: "ws_1", name: "Prod" }] } } }),
          { status: 200 },
        );
      }
      if (body.query?.includes("workspace(workspaceId:")) {
        return new Response(
          JSON.stringify({
            data: {
              workspace: {
                projects: {
                  edges: [
                    {
                      node: {
                        id: "prj_1",
                        name: "stepfield",
                        services: {
                          edges: [
                            { node: { id: "svc_api", name: "api-server" } },
                            { node: { id: "svc_pg", name: "Postgres" } },
                            { node: { id: "svc_redis", name: "Redis Cache" } },
                          ],
                        },
                      },
                    },
                  ],
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (body.query?.includes("deployments(input:")) {
        return new Response(
          JSON.stringify({
            data: {
              deployments: { edges: [{ node: { id: "dep-uuid-999", status: "FAILED" } }] },
            },
          }),
          { status: 200 },
        );
      }
      if (body.query?.includes("buildLogs")) {
        return new Response(
          JSON.stringify({
            data: {
              buildLogs: [
                {
                  timestamp: "2026-12-25T12:00:00Z",
                  message: "ModuleNotFoundError: No module named flask",
                  severity: "ERROR",
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (body.query?.includes("deploymentLogs")) {
        return new Response(
          JSON.stringify({
            data: {
              deploymentLogs: [
                {
                  timestamp: "2026-12-25T12:00:05Z",
                  message: "Container exited with code 1",
                  severity: "WARN",
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ errors: [{ message: "Not Authorized" }] }), {
        status: 200,
      });
    });

    const services = await rwOk.listResources({ token: "rw_oauth" });
    assert.equal(services.length, 3);
    assert.equal(services[0]?.name, "stepfield / api-server");
    assert.equal(services[0]?.kind, "api");
    assert.equal(services[1]?.kind, "database");
    assert.equal(services[2]?.kind, "cache");

    const logs = await rwOk.tailLogs(
      { token: "rw_oauth" },
      { resourceId: "svc_api", limit: 20 },
    );
    assert.equal(logs.length, 2);
    assert.equal(logs[0]?.level, "error");
    assert.match(logs[0]?.message ?? "", /\[build\].*ModuleNotFoundError/);
    assert.equal(logs[1]?.level, "warn");
    assert.match(logs[1]?.message ?? "", /\[runtime\].*exited with code 1/);

    const rwMissingScope = getConnector("railway", async () =>
      new Response(JSON.stringify({ errors: [{ message: "Not Authorized" }] }), { status: 200 }),
    );
    await assert.rejects(
      () => rwMissingScope.listResources({ token: "rw_identity_only" }),
      /missing workspace\/project read scopes/i,
    );
  });

  it("discovers Render services, Postgres, and Key Value strictly read-only", async () => {
    const render = getConnector("render", async (url) => {
      const target = String(url);
      if (target.includes("/v1/services")) {
        return new Response(
          JSON.stringify([
            {
              service: {
                id: "srv_1",
                name: "stepfield-api",
                type: "web_service",
                serviceDetails: { url: "https://api.stepfield.dev", region: "oregon" },
              },
            },
          ]),
          { status: 200 },
        );
      }
      if (target.includes("/v1/postgres")) {
        return new Response(
          JSON.stringify([{ postgres: { id: "dpg_1", name: "sf-pg", region: "oregon", status: "available" } }]),
          { status: 200 },
        );
      }
      if (target.includes("/v1/key-value")) {
        return new Response(
          JSON.stringify([{ keyValue: { id: "red_1", name: "sf-redis", region: "oregon", status: "available" } }]),
          { status: 200 },
        );
      }
      return new Response("[]", { status: 200 });
    });

    const resources = await render.listResources({ token: "rnd_read" });
    assert.equal(resources.length, 3);
    assert.equal(resources.find((r) => r.externalId === "srv_1")?.kind, "api");
    assert.equal(resources.find((r) => r.externalId === "dpg_1")?.kind, "database");
    assert.equal(resources.find((r) => r.externalId === "red_1")?.kind, "cache");
  });

  it("uses /installation/repositories for GitHub App installation tokens", async () => {
    const requestedUrls: string[] = [];
    const gh = createGitHubConnector(async (url) => {
      requestedUrls.push(String(url));
      return new Response(
        JSON.stringify({
          total_count: 1,
          repositories: [
            {
              id: 7,
              full_name: "acme/app",
              owner: { login: "acme" },
              html_url: "https://github.com/acme/app",
              default_branch: "main",
              private: true,
              pushed_at: "2026-12-23T10:00:00Z",
            },
          ],
        }),
        { status: 200 },
      );
    });
    const res = await gh.verify({
      token: "ghs_install_token_123",
      authMethod: "github_app",
      installationId: "99",
    });
    assert.equal(res.ok, true);
    assert.ok(requestedUrls[0]?.includes("/installation/repositories"));
  });

  it("requires email and sends HTTP Basic auth for Upstash", async () => {
    const upstash = getConnector("upstash", async (_url, init) => {
      const auth = (init?.headers as Record<string, string>)?.Authorization ?? "";
      assert.ok(auth.startsWith("Basic "));
      return new Response(
        JSON.stringify([{ database_id: "db_1", database_name: "cache", state: "active" }]),
        { status: 200 },
      );
    });
    const missing = await upstash.verify({ token: "upstash_key_123" });
    assert.equal(missing.ok, false);
    const ok = await upstash.verify({ token: "upstash_key_123", email: "dev@acme.com" });
    assert.equal(ok.ok, true);
  });

  it("exchanges GitHub App user OAuth code and lists accessible installations", async () => {
    const tokenRes = await exchangeGitHubUserToken(
      "Iv1.abc",
      "sec",
      "code_123",
      "http://localhost:4200/api/v1/connections/oauth/github/callback",
      async () =>
        new Response(JSON.stringify({ access_token: "ghu_user_token" }), { status: 200 }),
    );
    assert.equal(tokenRes.accessToken, "ghu_user_token");

    const installs = await listGitHubUserInstallations("ghu_user_token", async () =>
      new Response(
        JSON.stringify({
          installations: [
            { id: 101, account: { id: 1001, login: "alice", type: "User" } },
            { id: 202, account: { id: 2002, login: "acme-org", type: "Organization" } },
          ],
        }),
        { status: 200 },
      ),
    );
    assert.equal(installs.length, 2);
    assert.equal(installs[0]?.accountLogin, "alice");
    assert.equal(installs[1]?.accountType, "Organization");
  });
});

describe("Cloudflare DNS-only connector", () => {
  it("lists zones strictly as read-only DNS services and extracts canonical account id", async () => {
    const cf = createCloudflareDnsConnector(async (url) => {
      if (String(url).includes("/zones")) {
        return new Response(
          JSON.stringify({
            success: true,
            result: [
              {
                id: "zone_1",
                name: "stepfield.dev",
                status: "active",
                account: { id: "acct_cf_42", name: "Stepfield CF" },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ success: true, result: [] }), { status: 200 });
    });
    const verified = await cf.verify({ token: "cf_dns_test" });
    assert.equal(verified.ok, true);
    assert.equal(verified.externalAccountId, "cf:acct:acct_cf_42");
    const services = await cf.listResources({ token: "cf_dns_test" });
    assert.equal(services[0]?.kind, "dns");
    assert.equal(services[0]?.name, "stepfield.dev");
  });

  it("never returns placeholder dns-verified id for zone-less tokens without account access", async () => {
    const cf = createCloudflareDnsConnector(async () =>
      new Response(JSON.stringify({ success: true, result: [] }), { status: 200 }),
    );
    const verified = await cf.verify({ token: "cf_dns_empty" });
    assert.equal(verified.ok, true);
    assert.equal(verified.externalAccountId, undefined);
  });
});

describe("canonical externalAccountId uniqueness hygiene", () => {
  it("normalizes GitHub PATs to gh:acct:<id>", async () => {
    const gh = createGitHubConnector(async () =>
      new Response(JSON.stringify({ id: 98765, login: "ada" }), { status: 200 }),
    );
    const res = await gh.verify({ token: "ghp_pat_test" });
    assert.equal(res.ok, true);
    assert.equal(res.externalAccountId, "gh:acct:98765");
  });

  it("never emits shared fly:personal id when Fly GraphQL is unavailable", async () => {
    const fly = getConnector("fly", async (url) => {
      if (String(url).includes("/graphql")) {
        return new Response("Forbidden", { status: 403 });
      }
      return new Response(JSON.stringify({ total_apps: 1, apps: [{ name: "web" }] }), {
        status: 200,
      });
    });
    const res = await fly.verify({ token: "fo1_test" });
    assert.equal(res.ok, true);
    assert.equal(res.externalAccountId, undefined);
  });

  it("resolves Inngest v2 environment via /v2/envs and passes X-Inngest-Env to /v2/apps and /v2/runs", async () => {
    const seenHeaders: Array<{ url: string; envHeader: string | null }> = [];
    const inngest = getConnector("inngest", async (url, init) => {
      const target = String(url);
      const headers = new Headers(init?.headers);
      const envHeader = headers.get("X-Inngest-Env");
      seenHeaders.push({ url: target, envHeader });

      if (target.endsWith("/v2/envs")) {
        return new Response(
          JSON.stringify({
            data: [
              { id: "branch-1", name: "branch", type: "BRANCH" },
              { id: "prod-1", name: "production" },
            ],
          }),
          { status: 200 },
        );
      }
      if (target.endsWith("/v2/account")) {
        return new Response(
          JSON.stringify({
            data: { id: "acct_123", name: "Acme", email: "ops@acme.dev" },
          }),
          { status: 200 },
        );
      }
      if (target.includes("/v2/apps")) {
        if (!envHeader) {
          return new Response(
            JSON.stringify({
              errors: [
                {
                  code: "missing_field",
                  message: "Environment required: use the X-Inngest-Env header.",
                },
              ],
            }),
            { status: 400 },
          );
        }
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "my-app",
                name: "my-app",
                functionCount: 4,
                method: "SERVE",
                latestSync: {
                  url: "https://example.com/api/inngest",
                  sdkLanguage: "js",
                  sdkVersion: "3.48.0",
                  framework: "nextjs",
                  status: "success",
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (target.includes("/v2/runs")) {
        if (!envHeader) return new Response("missing env", { status: 400 });
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "run_01",
                app: { id: "my-app" },
                function: { id: "fn_1", name: "sync-billing", slug: "sync-billing" },
                status: "COMPLETED",
                startedAt: "2026-12-25T10:00:00Z",
                endedAt: "2026-12-25T10:00:05Z",
                durationMs: "5000",
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const verify = await inngest.verify({ token: "inngest_api_test" });
    assert.equal(verify.ok, true);
    assert.equal(verify.externalAccountId, "acct_123");
    assert.equal(verify.accountLabel, "Acme");

    const resources = await inngest.listResources({ token: "inngest_api_test" });
    assert.equal(resources.length, 1);
    assert.equal(resources[0]?.externalId, "my-app");
    assert.equal(resources[0]?.url, "https://example.com/api/inngest");
    assert.equal(resources[0]?.status, "healthy");
    assert.equal(resources[0]?.metadata.sdkLanguage, "js");

    const runs = await inngest.listDeployments({ token: "inngest_api_test" }, { resourceId: "my-app" });
    assert.equal(runs.length, 1);
    assert.equal(runs[0]?.externalDeploymentId, "run_01");
    assert.equal(runs[0]?.serviceExternalId, "my-app");
    assert.equal(runs[0]?.status, "ready");
    assert.equal(runs[0]?.commitMessage, "Run sync-billing");

    assert.ok(
      seenHeaders.some((h) => h.url.includes("/v2/apps") && h.envHeader === "production"),
    );
    assert.ok(
      seenHeaders.some((h) => h.url.includes("/v2/runs") && h.envHeader === "production"),
    );
  });

  it("verifies Coolify read-only API, discovers apps/services/databases, lists deployments, and tails logs", async () => {
    const coolify = getConnector("coolify", async (url) => {
      const target = String(url);
      if (target.endsWith("/api/v1/teams/current")) {
        return new Response(JSON.stringify({ id: 0, name: "Root Team" }), { status: 200 });
      }
      if (target.endsWith("/api/v1/applications")) {
        return new Response(
          JSON.stringify([
            {
              uuid: "app_api",
              name: "stepfield-api",
              fqdn: "https://api.stepfield.dev,https://auth.stepfield.dev",
              status: "running:healthy",
              git_repository: "stepfield-team/stepfield.git",
              git_branch: "main",
              build_pack: "dockerfile",
              dockerfile_location: "/dockerfiles/Dockerfile.api",
            },
          ]),
          { status: 200 },
        );
      }
      if (target.endsWith("/api/v1/services")) {
        return new Response(
          JSON.stringify([
            {
              uuid: "svc_infra",
              name: "Shared-Infra",
              status: "running:healthy",
              applications: [
                {
                  uuid: "sub_umami",
                  name: "umami",
                  fqdn: "https://analytics.anilight.live",
                  status: "running:unknown",
                  image: "ghcr.io/umami-software/umami:postgresql-latest",
                },
              ],
              databases: [
                {
                  uuid: "db_pg",
                  name: "postgres",
                  status: "running:healthy",
                  image: "postgres:17-bookworm",
                },
                {
                  uuid: "db_redis",
                  name: "redis",
                  status: "running:healthy",
                  image: "redis:7-alpine",
                },
              ],
            },
          ]),
          { status: 200 },
        );
      }
      if (target.endsWith("/api/v1/databases")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (target.includes("/api/v1/deployments/applications/app_api")) {
        return new Response(
          JSON.stringify({
            count: 1,
            deployments: [
              {
                deployment_uuid: "dep_1",
                status: "finished",
                commit: "80bac03727",
                commit_message: "feat: coolify connector",
                created_at: "2026-12-26T06:56:39Z",
                updated_at: "2026-12-26T06:58:23Z",
                is_api: true,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (target.includes("/api/v1/applications/app_api/logs")) {
        return new Response(
          JSON.stringify({
            logs: "\u001B[32mServer listening on :4200\u001B[0m\nWARN slow query detected\nERROR upstream timeout\n",
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const missingUrl = await coolify.verify({ token: "1|coolify_token" });
    assert.equal(missingUrl.ok, false);

    const ok = await coolify.verify({
      token: "1|coolify_token",
      regionUrl: "https://ops.anilight.live/",
    });
    assert.equal(ok.ok, true);
    assert.equal(ok.externalAccountId, "coolify:ops.anilight.live:team:0");
    assert.equal(ok.accountLabel, "ops.anilight.live · Root Team");

    const resources = await coolify.listResources({
      token: "1|coolify_token",
      regionUrl: "https://ops.anilight.live",
    });
    assert.equal(resources.length, 4);
    assert.equal(resources[0]?.externalId, "app_api");
    assert.equal(resources[0]?.kind, "api");
    assert.equal(resources[0]?.url, "https://api.stepfield.dev");
    assert.equal(resources[0]?.metadata.repo, "stepfield-team/stepfield");
    assert.equal(resources.find((r) => r.externalId === "db_pg")?.kind, "database");
    assert.equal(resources.find((r) => r.externalId === "db_redis")?.kind, "cache");
    assert.equal(resources.find((r) => r.externalId === "sub_umami")?.kind, "observability");

    const deps = await coolify.listDeployments(
      { token: "1|coolify_token", regionUrl: "https://ops.anilight.live" },
      { resourceId: "app_api" },
    );
    assert.equal(deps.length, 1);
    assert.equal(deps[0]?.externalDeploymentId, "dep_1");
    assert.equal(deps[0]?.status, "ready");
    assert.equal(deps[0]?.commitSha, "80bac03727");

    const logs = await coolify.tailLogs(
      { token: "1|coolify_token", regionUrl: "https://ops.anilight.live" },
      { resourceId: "app_api", limit: 10 },
    );
    assert.equal(logs.length, 3);
    assert.equal(logs[0]?.message, "Server listening on :4200");
    assert.equal(logs[1]?.level, "warn");
    assert.equal(logs[2]?.level, "error");
  });

  it("never emits generic placeholder IDs when providers return empty resource lists", async () => {
    const emptyFetch = async () =>
      new Response(JSON.stringify({ data: [], projects: [], results: [], accountSummaries: [] }), {
        status: 200,
      });
    for (const id of [
      "inngest",
      "trigger_dev",
      "better_stack",
      "resend",
      "neon",
      "posthog",
      "google_analytics",
    ] as const) {
      const connector = getConnector(id, emptyFetch);
      const res = await connector.verify({ token: "test_token_123" });
      assert.equal(res.ok, true, `${id} should verify ok`);
      assert.equal(res.externalAccountId, undefined, `${id} must not emit placeholder id`);
    }
  });
});

describe("read-only analytics adapters", () => {
  it("fetches PostHog traffic and Sentry error analytics buckets", async () => {
    const posthog = getConnector("posthog", async () =>
      new Response(
        JSON.stringify({ results: [["2026-12-20 00:00:00", 1420, 380]] }),
        { status: 200 },
      ),
    );
    const phSamples = await posthog.fetchAnalytics!(
      { token: "phx_test" },
      {
        resourceIds: ["123"],
        since: new Date("2026-12-18T00:00:00Z"),
        until: new Date("2026-12-25T00:00:00Z"),
      },
    );
    assert.equal(phSamples.length, 1);
    assert.equal(phSamples[0]?.metrics.pageviews, 1420);
    assert.equal(phSamples[0]?.metrics.visitors, 380);

    const sentry = getConnector("sentry", async () =>
      new Response(
        JSON.stringify({
          intervals: ["2026-12-20T00:00:00Z"],
          groups: [{ series: { "sum(quantity)": [19] } }],
        }),
        { status: 200 },
      ),
    );
    const seSamples = await sentry.fetchAnalytics!(
      { token: "sntrys_test", orgSlug: "acme" },
      {
        resourceIds: ["42"],
        since: new Date("2026-12-18T00:00:00Z"),
        until: new Date("2026-12-25T00:00:00Z"),
      },
    );
    assert.equal(seSamples.length, 1);
    assert.equal(seSamples[0]?.metrics.errorCount, 19);
  });
});

describe("advanced quota, paused, suspended & failure health detection", () => {
  it("detects Neon DB stopped due to free-tier quota exhaustion or disabled endpoints", async () => {
    const neon = getConnector("neon", async (url) => {
      const u = String(url);
      if (u.includes("/projects?limit=50")) {
        return new Response(
          JSON.stringify({
            projects: [
              { id: "proj_quota", name: "prod-db", region_id: "aws-us-east-2" },
              { id: "proj_disabled", name: "staging-db", region_id: "aws-us-east-2" },
              { id: "proj_ok", name: "healthy-db", region_id: "aws-us-east-2" },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/projects/proj_quota")) {
        return new Response(
          JSON.stringify({
            project: {
              id: "proj_quota",
              name: "prod-db",
              compute_time_seconds: 360000,
              settings: { quota: { compute_time_seconds: 360000 } },
            },
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/projects/proj_disabled/endpoints")) {
        return new Response(
          JSON.stringify({
            endpoints: [{ id: "ep_1", type: "read_write", disabled: true, current_state: "idle" }],
          }),
          { status: 200 },
        );
      }
      if (u.endsWith("/projects/proj_ok/endpoints")) {
        return new Response(
          JSON.stringify({
            endpoints: [{ id: "ep_2", type: "read_write", disabled: false, current_state: "idle" }],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ endpoints: [] }), { status: 200 });
    });

    const resources = await neon.listResources({ token: "napi_test" });
    const quotaDb = resources.find((r) => r.externalId === "proj_quota");
    const disabledDb = resources.find((r) => r.externalId === "proj_disabled");
    const healthyDb = resources.find((r) => r.externalId === "proj_ok");

    assert.equal(quotaDb?.status, "down");
    assert.equal(quotaDb?.metadata.healthCode, "quota_exceeded");
    assert.match(String(quotaDb?.metadata.healthReason), /quota exceeded/i);

    assert.equal(disabledDb?.status, "down");
    assert.equal(disabledDb?.metadata.healthCode, "disabled");

    assert.equal(healthyDb?.status, "healthy");
    assert.equal(healthyDb?.metadata.healthReason, null);
  });

  it("detects Vercel projects paused by Fluid CPU / Fair Use via paused flag, softBlock, or edge x-vercel-error", async () => {
    const vercel = getConnector("vercel", async (url, init) => {
      const u = String(url);
      if (u.includes("/v9/projects")) {
        return new Response(
          JSON.stringify({
            projects: [
              {
                id: "prj_paused_flag",
                name: "paused-by-flag",
                paused: true,
                targets: { production: { url: "paused.vercel.app", readyState: "READY" } },
              },
              {
                id: "prj_edge_paused",
                name: "fluid-cpu-paused",
                targets: { production: { url: "fluid-cpu.vercel.app", readyState: "READY" } },
              },
              {
                id: "prj_healthy",
                name: "healthy-app",
                targets: { production: { url: "healthy-app.vercel.app", readyState: "READY" } },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.includes("/v2/user")) {
        return new Response(JSON.stringify({ user: { id: "u_1", softBlock: null } }), {
          status: 200,
        });
      }
      if (u === "https://fluid-cpu.vercel.app" && init?.method === "HEAD") {
        return new Response(null, {
          status: 503,
          headers: { "x-vercel-error": "DEPLOYMENT_PAUSED" },
        });
      }
      if (u === "https://healthy-app.vercel.app" && init?.method === "HEAD") {
        return new Response(null, { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const resources = await vercel.listResources({ token: "v_tok" });
    const byFlag = resources.find((r) => r.externalId === "prj_paused_flag");
    const byEdge = resources.find((r) => r.externalId === "prj_edge_paused");
    const ok = resources.find((r) => r.externalId === "prj_healthy");

    assert.equal(byFlag?.status, "down");
    assert.equal(byFlag?.metadata.healthCode, "paused");

    assert.equal(byEdge?.status, "down");
    assert.equal(byEdge?.metadata.healthCode, "paused");
    assert.match(String(byEdge?.metadata.healthReason), /Fluid CPU|paused/i);

    assert.equal(ok?.status, "healthy");
  });

  it("keeps READY Vercel projects healthy even when /v9/projects returns live: false (e.g. *.vercel.app / SSO)", async () => {
    const vercel = getConnector("vercel", async (url, init) => {
      const u = String(url);
      if (u.includes("/v9/projects")) {
        return new Response(
          JSON.stringify({
            projects: [
              {
                id: "prj_sso_ready",
                name: "stepfield-web-test",
                framework: "nextjs",
                live: false,
                targets: { production: { url: "stepfield-web-test.vercel.app", readyState: "READY" } },
              },
              {
                id: "prj_live_false_edge_paused",
                name: "actually-paused",
                live: false,
                targets: { production: { url: "actually-paused.vercel.app", readyState: "READY" } },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.includes("/v2/user")) {
        return new Response(JSON.stringify({ user: { id: "u_1", softBlock: null } }), {
          status: 200,
        });
      }
      if (u === "https://stepfield-web-test.vercel.app" && init?.method === "HEAD") {
        // Vercel SSO Protection returns 401 without x-vercel-error pause headers
        return new Response(null, { status: 401 });
      }
      if (u === "https://actually-paused.vercel.app" && init?.method === "HEAD") {
        return new Response(null, {
          status: 503,
          headers: { "x-vercel-error": "DEPLOYMENT_PAUSED" },
        });
      }
      return new Response("{}", { status: 200 });
    });

    const resources = await vercel.listResources({ token: "v_tok" });
    const ssoReady = resources.find((r) => r.externalId === "prj_sso_ready");
    const realPaused = resources.find((r) => r.externalId === "prj_live_false_edge_paused");

    assert.equal(ssoReady?.status, "healthy");
    assert.equal(ssoReady?.metadata.healthCode, null);
    assert.equal(realPaused?.status, "down");
    assert.equal(realPaused?.metadata.healthCode, "paused");
  });

  it("keeps Vercel projects healthy when latest production deploy was canceled but live URL serves 200 OK", async () => {
    const vercel = getConnector("vercel", async (url, init) => {
      const u = String(url);
      if (u.includes("/v9/projects")) {
        return new Response(
          JSON.stringify({
            projects: [
              {
                id: "prj_canceled_but_up",
                name: "stepfield-web-test",
                framework: "nextjs",
                targets: {
                  production: {
                    url: "stepfield-web-test.vercel.app",
                    readyState: "CANCELED",
                  },
                },
              },
              {
                id: "prj_canceled_and_paused",
                name: "paused-canceled",
                framework: "nextjs",
                targets: {
                  production: {
                    url: "paused-canceled.vercel.app",
                    readyState: "CANCELED",
                  },
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.includes("/v2/user")) {
        return new Response(JSON.stringify({ user: { id: "u_1", softBlock: null } }), {
          status: 200,
        });
      }
      if (u === "https://stepfield-web-test.vercel.app" && init?.method === "HEAD") {
        return new Response(null, { status: 200 });
      }
      if (u === "https://paused-canceled.vercel.app" && init?.method === "HEAD") {
        return new Response(null, {
          status: 503,
          headers: { "x-vercel-error": "DEPLOYMENT_PAUSED" },
        });
      }
      return new Response("{}", { status: 200 });
    });

    const resources = await vercel.listResources({ token: "v_tok" });
    const up = resources.find((r) => r.externalId === "prj_canceled_but_up");
    const paused = resources.find((r) => r.externalId === "prj_canceled_and_paused");

    assert.equal(up?.status, "healthy");
    assert.equal(up?.metadata.healthCode, null);
    assert.equal(up?.metadata.latestProdState, "CANCELED");
    assert.equal(paused?.status, "down");
    assert.equal(paused?.metadata.healthCode, "paused");
  });

  it("detects paused Supabase, budget-capped Upstash, billing-suspended Render, and crashed Railway services", async () => {
    const supabase = getConnector("supabase", async () =>
      new Response(
        JSON.stringify([
          { id: "sb_1", name: "paused-db", status: "INACTIVE" },
          { id: "sb_2", name: "live-db", status: "ACTIVE_HEALTHY" },
        ]),
        { status: 200 },
      ),
    );
    const sbRes = await supabase.listResources({ token: "sbp_test" });
    assert.equal(sbRes.find((r) => r.externalId === "sb_1")?.status, "down");
    assert.equal(sbRes.find((r) => r.externalId === "sb_1")?.metadata.healthCode, "paused");
    assert.equal(sbRes.find((r) => r.externalId === "sb_2")?.status, "healthy");

    const upstash = getConnector("upstash", async () =>
      new Response(
        JSON.stringify([
          {
            database_id: "up_1",
            database_name: "capped-redis",
            state: "active",
            budget: 10,
            monthly_billing: 10,
          },
          {
            database_id: "up_2",
            database_name: "suspended-redis",
            state: "suspended",
          },
        ]),
        { status: 200 },
      ),
    );
    const upRes = await upstash.listResources({ token: "up_key", email: "ops@acme.com" });
    assert.equal(upRes.find((r) => r.externalId === "up_1")?.status, "down");
    assert.equal(upRes.find((r) => r.externalId === "up_1")?.metadata.healthCode, "budget_exceeded");
    assert.equal(upRes.find((r) => r.externalId === "up_2")?.status, "down");
    assert.equal(upRes.find((r) => r.externalId === "up_2")?.metadata.healthCode, "suspended");

    const render = getConnector("render", async (url) => {
      if (String(url).includes("/services")) {
        return new Response(
          JSON.stringify([
            {
              service: {
                id: "srv_1",
                name: "billing-stopped",
                type: "web_service",
                suspended: "suspended",
                suspenders: ["billing"],
              },
            },
          ]),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    const rndRes = await render.listResources({ token: "rnd_test" });
    assert.equal(rndRes[0]?.status, "down");
    assert.equal(rndRes[0]?.metadata.healthCode, "quota_exceeded");
    assert.match(String(rndRes[0]?.metadata.healthReason), /billing/i);
  });
});

describe("Phase 1 zero-extra-analytics telemetry & log-derived endpoint APM", () => {
  it("normalizes dynamic HTTP route patterns and filters static assets", () => {
    assert.equal(
      normalizeRoutePattern("/api/v1/projects/550e8400-e29b-41d4-a716-446655440000/board?range=7d"),
      "/api/v1/projects/:uuid/board",
    );
    assert.equal(normalizeRoutePattern("/users/42/invoices/991"), "/users/:id/invoices/:id");
    assert.equal(normalizeRoutePattern("/_next/static/chunks/main.js"), null);
    assert.equal(normalizeRoutePattern("/assets/logo.svg"), null);
  });

  it("extracts per-endpoint status splits and p50/p95/p99 latency from JSON and access logs", () => {
    const parsed = parseLogEndpointMetrics([
      {
        id: "1",
        timestamp: "2026-12-26T10:05:00Z",
        level: "info",
        serviceName: "stepfield-api",
        deploymentId: null,
        message: JSON.stringify({
          ts: "2026-12-26T10:05:00Z",
          msg: "http_request",
          method: "GET",
          path: "/api/v1/projects/550e8400-e29b-41d4-a716-446655440000/board",
          status: 200,
          durationMs: 42.5,
        }),
      },
      {
        id: "2",
        timestamp: "2026-12-26T10:08:00Z",
        level: "error",
        serviceName: "stepfield-api",
        deploymentId: null,
        message: JSON.stringify({
          ts: "2026-12-26T10:08:00Z",
          msg: "http_request",
          method: "GET",
          path: "/api/v1/projects/11111111-2222-4333-8444-555555555555/board",
          status: 500,
          durationMs: 910,
        }),
      },
      {
        id: "3",
        timestamp: "2026-12-26T10:10:00Z",
        level: "info",
        serviceName: "stepfield-api",
        deploymentId: null,
        message: '10.0.0.1 - "POST /api/v1/connections HTTP/1.1" 400 182 145ms',
      },
      {
        id: "4",
        timestamp: "2026-12-26T10:12:00Z",
        level: "info",
        serviceName: "stepfield-web",
        deploymentId: null,
        message: '"GET /_next/static/app.css HTTP/1.1" 200 12ms',
      },
    ]);

    assert.equal(parsed.samples.length, 3);
    assert.equal(parsed.endpointBuckets.length, 2);

    const boardEp = parsed.endpointBuckets.find(
      (e) => e.routePattern === "/api/v1/projects/:uuid/board",
    );
    assert.ok(boardEp);
    assert.equal(boardEp.requestCount, 2);
    assert.equal(boardEp.count2xx, 1);
    assert.equal(boardEp.count5xx, 1);
    assert.equal(boardEp.p95Ms, 910);

    const connEp = parsed.endpointBuckets.find((e) => e.routePattern === "/api/v1/connections");
    assert.ok(connEp);
    assert.equal(connEp.method, "POST");
    assert.equal(connEp.count4xx, 1);
    assert.equal(connEp.p50Ms, 145);

    assert.equal(parsed.httpBuckets.length, 1);
    assert.equal(parsed.httpBuckets[0]?.requests, 3);
    assert.equal(parsed.httpBuckets[0]?.count5xx, 1);
  });

  it("pulls native HTTP, Prometheus DB, and Redis stats from Cloudflare, Supabase, and Upstash", async () => {
    const cf = getConnector("cloudflare_dns", async () =>
      new Response(
        JSON.stringify({
          data: {
            viewer: {
              zones: [
                {
                  httpRequests1hGroups: [
                    {
                      dimensions: { datetime: "2026-12-26T10:00:00Z" },
                      sum: {
                        requests: 500,
                        cachedRequests: 350,
                        bytes: 1200000,
                        threats: 2,
                        responseStatusMap: [
                          { edgeResponseStatus: 200, requests: 480 },
                          { edgeResponseStatus: 404, requests: 15 },
                          { edgeResponseStatus: 502, requests: 5 },
                        ],
                      },
                    },
                  ],
                },
              ],
            },
          },
        }),
        { status: 200 },
      ),
    );
    const cfSamples = await cf.fetchAnalytics!(
      { token: "cf_tok" },
      {
        resourceIds: ["zone_1"],
        since: new Date("2026-12-25T12:00:00Z"),
        until: new Date("2026-12-26T12:00:00Z"),
      },
    );
    assert.equal(cfSamples.length, 1);
    assert.equal(cfSamples[0]?.category, "http");
    assert.equal(cfSamples[0]?.metrics.requests, 500);
    assert.equal(cfSamples[0]?.metrics.count5xx, 5);
    assert.equal(cfSamples[0]?.metrics.cachedRequests, 350);

    const supabase = getConnector("supabase", async () =>
      new Response(
        [
          "# TYPE pg_stat_database_numbackends gauge",
          'pg_stat_database_numbackends{datname="postgres"} 18',
          "pg_settings_max_connections 60",
          'pg_stat_database_blks_hit{datname="postgres"} 980',
          'pg_stat_database_blks_read{datname="postgres"} 20',
          'pg_database_size_bytes{datname="postgres"} 268435456',
        ].join("\n"),
        { status: 200 },
      ),
    );
    const sbSamples = await supabase.fetchAnalytics!(
      { token: "sbp_tok" },
      {
        resourceIds: ["proj_ref"],
        since: new Date("2026-12-25T00:00:00Z"),
        until: new Date("2026-12-26T00:00:00Z"),
      },
    );
    assert.equal(sbSamples.length, 1);
    assert.equal(sbSamples[0]?.metrics.activeConnections, 18);
    assert.equal(sbSamples[0]?.metrics.maxConnections, 60);
    assert.equal(sbSamples[0]?.metrics.cacheHitRatioPct, 98);
    assert.equal(sbSamples[0]?.metrics.storageMb, 256);

    const upstash = getConnector("upstash", async () =>
      new Response(
        JSON.stringify({
          total_monthly_requests: 120000,
          throughput: [{ x: "2026-12-26 10:00:00.000 +0000 UTC", y: 420 }],
          hits: [{ x: "2026-12-26 10:00:00.000 +0000 UTC", y: 380 }],
          misses: [{ x: "2026-12-26 10:00:00.000 +0000 UTC", y: 20 }],
          latency_p50: [{ x: "2026-12-26 10:00:00.000 +0000 UTC", y: 1.4 }],
          latency_99: [{ x: "2026-12-26 10:00:00.000 +0000 UTC", y: 6.2 }],
          diskusage: [{ x: "2026-12-26 10:00:00.000 +0000 UTC", y: 2097152 }],
        }),
        { status: 200 },
      ),
    );
    const upSamples = await upstash.fetchAnalytics!(
      { token: "up_key", email: "ops@acme.com" },
      {
        resourceIds: ["db_1"],
        since: new Date("2026-12-25T12:00:00Z"),
        until: new Date("2026-12-26T12:00:00Z"),
      },
    );
    assert.equal(upSamples.length, 1);
    assert.equal(upSamples[0]?.metrics.commands, 420);
    assert.equal(upSamples[0]?.metrics.hitRatePct, 95);
    assert.equal(upSamples[0]?.metrics.latencyP50Ms, 1.4);
    assert.equal(upSamples[0]?.metrics.latencyP99Ms, 6.2);
  });

  it("pulls container CPU/RAM/disk/HTTP metrics from Coolify Sentinel, Fly.io Prometheus, Railway, and Vercel Observability", async () => {
    const coolify = getConnector("coolify", async (url) => {
      const target = String(url);
      if (target.includes("/applications/app_1/metrics")) {
        return new Response(
          JSON.stringify({
            cpu: [{ timestamp_ms: 1766700000000, value: 64.5 }],
            memory: [{ timestamp_ms: 1766700000000, value: 71.2 }],
            disk: [{ timestamp_ms: 1766700000000, value: 44.0 }],
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    });
    const coolSamples = await coolify.fetchAnalytics!(
      { token: "1|tok", regionUrl: "https://coolify.example.com" },
      {
        resourceIds: ["app_1"],
        since: new Date("2026-12-25T20:00:00Z"),
        until: new Date("2026-12-25T21:00:00Z"),
      },
    );
    assert.equal(coolSamples.length, 1);
    assert.equal(coolSamples[0]?.category, "compute");
    assert.equal(coolSamples[0]?.metrics.cpuPct, 64.5);
    assert.equal(coolSamples[0]?.metrics.memoryPct, 71.2);
    assert.equal(coolSamples[0]?.metrics.diskPct, 44);

    const fly = getConnector("fly", async (url) => {
      const target = String(url);
      if (target.includes("cpu_seconds")) {
        return new Response(
          JSON.stringify({
            status: "success",
            data: { result: [{ metric: { app: "api-prod" }, values: [[1766700000, "48.2"]] }] },
          }),
          { status: 200 },
        );
      }
      if (target.includes("memory_rss")) {
        return new Response(
          JSON.stringify({
            status: "success",
            data: { result: [{ metric: { app: "api-prod" }, values: [[1766700000, "536870912"]] }] },
          }),
          { status: 200 },
        );
      }
      if (target.includes("memory_mem_total")) {
        return new Response(
          JSON.stringify({
            status: "success",
            data: { result: [{ metric: { app: "api-prod" }, values: [[1766700000, "1073741824"]] }] },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ status: "success", data: { result: [] } }), {
        status: 200,
      });
    });
    const flySamples = await fly.fetchAnalytics!(
      { token: "FlyV1 test", orgSlug: "acme" },
      {
        resourceIds: ["api-prod"],
        since: new Date("2026-12-25T20:00:00Z"),
        until: new Date("2026-12-25T21:00:00Z"),
      },
    );
    assert.equal(flySamples.length, 1);
    assert.equal(flySamples[0]?.metrics.cpuPct, 48.2);
    assert.equal(flySamples[0]?.metrics.memoryPct, 50);

    const vercel = getConnector("vercel", async (url) => {
      if (String(url).includes("/v1/observability/metrics")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                timestamp: "2026-12-25T20:05:00Z",
                dimensions: { requestPath: "/filter", requestMethod: "GET" },
                requests: 85,
                p95_ms: 1420,
                active_cpu_ms: 910,
                peak_mem_mb: 768,
                prov_mem_mb: 1024,
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    });
    const vSamples = await vercel.fetchAnalytics!(
      { token: "vcp_tok", teamId: "team_1" },
      {
        resourceIds: ["prj_1"],
        since: new Date("2026-12-25T20:00:00Z"),
        until: new Date("2026-12-25T21:00:00Z"),
      },
    );
    assert.equal(vSamples.length, 2);
    const httpSample = vSamples.find((s) => s.category === "http");
    const compSample = vSamples.find((s) => s.category === "compute");
    assert.equal(httpSample?.routePattern, "/filter");
    assert.equal(httpSample?.metrics.p95Ms, 1420);
    assert.equal(compSample?.metrics.memoryPct, 75);
  });

  it("Coolify detects Cloudflare Access HTML gate on first call and forwards Service Token headers", async () => {
    let blockedCalls = 0;
    const blockedCoolify = getConnector("coolify", async () => {
      blockedCalls++;
      return new Response(
        "<!DOCTYPE html><html><head><title>Sign in ・ Cloudflare Access</title></head></html>",
        { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
      );
    });
    const verifyRes = await blockedCoolify.verify({
      token: "1|tok",
      regionUrl: "https://ops.anilight.live",
    });
    assert.equal(verifyRes.ok, false);
    assert.match(verifyRes.message ?? "", /Cloudflare Access/i);

    blockedCalls = 0;
    await assert.rejects(
      () =>
        blockedCoolify.fetchAnalytics!(
          { token: "1|tok", regionUrl: "https://ops.anilight.live" },
          {
            resourceIds: ["a1", "a2", "a3", "a4", "a5"],
            since: new Date("2026-12-25T20:00:00Z"),
            until: new Date("2026-12-25T21:00:00Z"),
          },
        ),
      /Cloudflare Access/i,
    );
    // Must fail fast on the very first preflight call instead of hammering every resource
    assert.equal(blockedCalls, 1);

    // Service Token headers are forwarded cleanly when provided
    let seenClientId: string | null = null;
    let seenClientSecret: string | null = null;
    const cfCoolify = getConnector("coolify", async (_url, init) => {
      const h = new Headers(init?.headers);
      seenClientId = h.get("CF-Access-Client-Id");
      seenClientSecret = h.get("CF-Access-Client-Secret");
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const okRes = await cfCoolify.verify({
      token: "1|tok",
      regionUrl: "https://ops.anilight.live",
      cfAccessClientId: "abc123.access",
      cfAccessClientSecret: "secret-val",
    });
    assert.equal(okRes.ok, true);
    assert.equal(seenClientId, "abc123.access");
    assert.equal(seenClientSecret, "secret-val");
  });

  it("Coolify uses show_timestamps, routes DB/cache logs to /databases, and fails fast on 404 metrics", async () => {
    const seenUrls: string[] = [];
    const coolify = getConnector("coolify", async (url) => {
      const target = String(url);
      seenUrls.push(target);
      if (target.includes("/databases/db_1/logs")) {
        return new Response(
          JSON.stringify({
            logs: '2026-12-29T10:00:01.123456789Z {"level":30,"msg":"ready","err":null}\n',
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (target.endsWith("/api/v1/servers")) {
        return new Response(JSON.stringify([{ uuid: "srv_1" }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("{}", { status: 404 });
    });

    const logs = await coolify.tailLogs(
      { token: "1|tok", regionUrl: "https://ops.example.com" },
      { resourceId: "db_1", serviceKind: "database", limit: 20 },
    );
    assert.ok(seenUrls.some((u) => u.includes("/databases/db_1/logs") && u.includes("show_timestamps=true")));
    assert.equal(logs.length, 1);
    assert.equal(logs[0]?.timestamp, "2026-12-29T10:00:01.123Z");
    assert.equal(logs[0]?.level, "info");
    assert.ok(!logs[0]!.message.startsWith("2026-12-29"));

    seenUrls.length = 0;
    const samples = await coolify.fetchAnalytics!(
      { token: "1|tok", regionUrl: "https://ops.example.com" },
      {
        resourceIds: ["a1", "a2", "a3"],
        since: new Date("2026-12-29T09:00:00Z"),
        until: new Date("2026-12-29T10:00:00Z"),
      },
    );
    assert.equal(samples.length, 0);
    // Only 1 probe per unsupported endpoint kind (/applications, /databases, /servers)
    assert.equal(seenUrls.filter((u) => u.includes("/applications/") && u.includes("/metrics")).length, 1);
    assert.equal(seenUrls.filter((u) => u.includes("/databases/") && u.includes("/metrics")).length, 1);
    assert.equal(seenUrls.filter((u) => u.includes("/servers/") && u.includes("/metrics")).length, 1);
  });

  it("Vercel reads live NDJSON stream incrementally, queries observability events, and honors runtimeOnly", async () => {
    let calledBuildEvents = false;
    const vercel = getConnector("vercel", async (url, init) => {
      const target = String(url);
      if (target.includes("/runtime-logs")) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                JSON.stringify({
                  rowId: "vrt_1",
                  timestampInMs: "1798545660000",
                  level: "info",
                  proxy: { method: "GET", path: "/api/health", statusCode: 200 },
                  durationMs: 18,
                }) + "\n",
              ),
            );
            // Keep stream open until aborted by idle timer
            init?.signal?.addEventListener("abort", () => {
              try {
                controller.close();
              } catch {
                // Already closed
              }
            });
          },
        });
        return new Response(stream, { status: 200 });
      }
      if (target.includes("/v1/observability/events")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "vobs_1",
                timestampInMs: 1798545665000,
                level: "error",
                requestMethod: "POST",
                requestPath: "/api/checkout",
                responseStatusCode: 500,
                durationMs: 910,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (target.includes("/v3/deployments/")) {
        calledBuildEvents = true;
      }
      return new Response("{}", { status: 404 });
    });

    const logs = await vercel.tailLogs(
      { token: "vcp_tok", teamId: "team_1" },
      {
        resourceId: "prj_1",
        deploymentId: "dpl_1",
        since: new Date("2026-12-29T11:00:00Z"),
        runtimeOnly: true,
        limit: 20,
      },
    );
    assert.equal(logs.length, 2);
    assert.equal(logs[0]?.id, "vrt_1");
    assert.match(logs[0]?.message ?? "", /"path":"\/api\/health"/);
    assert.equal(logs[1]?.id, "vobs_1");
    assert.equal(logs[1]?.level, "error");
    assert.equal(calledBuildEvents, false);
  });

  it("Render scopes logs by resource & ownerId without limit; Railway runtimeOnly; Fly fallback; Upstash arrays; Supabase edge_logs", async () => {
    let renderUrl = "";
    const render = getConnector("render", async (url) => {
      const target = String(url);
      if (target.includes("/v1/logs")) {
        renderUrl = target;
        return new Response(
          JSON.stringify({
            logs: [
              {
                id: "rl_1",
                timestamp: "2026-12-29T12:00:00Z",
                message: "hello",
                labels: [{ name: "resource", value: "srv_1" }],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (target.includes("/metrics/http-requests")) {
        return new Response(
          JSON.stringify([
            {
              resourceId: "srv_1",
              labels: [{ field: "statusCode", value: "502" }],
              values: [{ timestamp: "2026-12-29T12:00:00Z", value: 4 }],
            },
          ]),
          { status: 200 },
        );
      }
      return new Response("[]", { status: 200 });
    });

    const rLogs = await render.tailLogs(
      { token: "rnd_tok" },
      { resourceId: "srv_1", metadata: { ownerId: "tea_1" }, limit: 15 },
    );
    assert.ok(renderUrl.includes("ownerId=tea_1"));
    assert.ok(renderUrl.includes("resource=srv_1"));
    assert.ok(!renderUrl.includes("limit="));
    assert.equal(rLogs[0]?.serviceName, "srv_1");

    const rAnalytics = await render.fetchAnalytics!(
      { token: "rnd_tok" },
      {
        resourceIds: ["srv_1"],
        since: new Date("2026-12-29T11:00:00Z"),
        until: new Date("2026-12-29T12:00:00Z"),
      },
    );
    assert.equal(rAnalytics.find((s) => s.category === "http")?.metrics.count5xx, 4);

    let rwSawBuildLogs = false;
    const rw = getConnector("railway", async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string; variables?: Record<string, unknown> };
      if (body.query?.includes("buildLogs")) rwSawBuildLogs = true;
      if (body.query?.includes("deploymentLogs")) {
        return new Response(
          JSON.stringify({
            data: {
              deploymentLogs: [
                { timestamp: "2026-12-29T12:00:00Z", message: '{"level":30,"msg":"ok"}', severity: "INFO" },
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ data: {} }), { status: 200 });
    });
    const rwLogs = await rw.tailLogs(
      { token: "rw_tok" },
      { deploymentId: "dep_1", runtimeOnly: true, since: new Date("2026-12-29T11:55:00Z") },
    );
    assert.equal(rwSawBuildLogs, false);
    assert.equal(rwLogs[0]?.message, '{"level":30,"msg":"ok"}');

    const fly = getConnector("fly", async (url) => {
      const target = String(url);
      if (target.includes("fly_instance_cpu%7B") || target.includes("fly_instance_cpu{")) {
        return new Response(
          JSON.stringify({
            status: "success",
            data: { result: [{ metric: { app: "my-app" }, values: [[1766700000, "32.1"]] }] },
          }),
          { status: 200 },
        );
      }
      if (target.includes("net_recv_bytes")) {
        return new Response(
          JSON.stringify({
            status: "success",
            data: { result: [{ metric: { app: "my-app" }, values: [[1766700000, "4096"]] }] },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ status: "success", data: { result: [] } }), { status: 200 });
    });
    const flySamples = await fly.fetchAnalytics!(
      { token: "FlyV1 tok", orgSlug: "personal" },
      {
        resourceIds: ["my-app"],
        since: new Date("2026-12-29T11:00:00Z"),
        until: new Date("2026-12-29T12:00:00Z"),
      },
    );
    assert.equal(flySamples[0]?.metrics.cpuPct, 32.1);
    assert.equal(flySamples[0]?.metrics.networkRxBps, 4096);

    const upstash = getConnector("upstash", async () =>
      new Response(
        JSON.stringify({
          daily_net_commands: 900,
          connection_count: [{ x: "2026-12-29T12:00:00Z", y: 14 }],
          keyspace: [{ x: "2026-12-29T12:00:00Z", y: 2500 }],
        }),
        { status: 200 },
      ),
    );
    const upSamples = await upstash.fetchAnalytics!(
      { token: "up_tok", email: "dev@example.com" },
      {
        resourceIds: ["db_1"],
        since: new Date("2026-12-29T11:00:00Z"),
        until: new Date("2026-12-29T12:00:00Z"),
      },
    );
    assert.equal(upSamples[0]?.metrics.commands, 900);
    assert.equal(upSamples[0]?.metrics.activeConnections, 14);
    assert.equal(upSamples[0]?.metrics.keysTotal, 2500);

    const supa = getConnector("supabase", async () =>
      new Response(
        JSON.stringify({
          result: [
            {
              id: "supa_1",
              timestamp: 1798545660000000,
              event_message: "GET /rest/v1/users",
              metadata: [
                {
                  request: [{ method: "GET", path: "/rest/v1/users" }],
                  response: [{ status_code: 200, origin_time: 14.5 }],
                },
              ],
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const sLogs = await supa.tailLogs(
      { token: "sbp_tok" },
      { resourceId: "projref", since: new Date("2026-12-29T11:00:00Z") },
    );
    assert.equal(sLogs.length, 1);
    const parsedSupa = JSON.parse(sLogs[0]!.message) as { method: string; path: string; status: number; durationMs: number };
    assert.equal(parsedSupa.method, "GET");
    assert.equal(parsedSupa.path, "/rest/v1/users");
    assert.equal(parsedSupa.status, 200);
    assert.equal(parsedSupa.durationMs, 14.5);
  });

  it("refreshes Vercel OAuth tokens via refresh_token or installation client_credentials and falls back on teamId 403", async () => {
    const calls: Array<{ url: string; body: string; auth: string | null }> = [];
    const { refreshOAuthCredentials } = await import("./oauth");

    const refreshedByInstall = await refreshOAuthCredentials({
      provider: "vercel",
      env: {
        vercelOauthClientId: "oac_test",
        vercelOauthClientSecret: "sec_test",
      },
      creds: {
        token: "old_tok",
        authMethod: "oauth",
        installationId: "icfg_123",
        teamId: "team_abc",
      },
      fetchImpl: async (url, init) => {
        const headers = new Headers(init?.headers);
        calls.push({
          url: String(url),
          body: String(init?.body ?? ""),
          auth: headers.get("Authorization"),
        });
        return new Response(
          JSON.stringify({
            access_token: "fresh_vercel_tok",
            expires_in: 3600,
          }),
          { status: 200 },
        );
      },
    });
    assert.equal(refreshedByInstall?.token, "fresh_vercel_tok");
    assert.equal(refreshedByInstall?.teamId, "team_abc");
    assert.equal(refreshedByInstall?.installationId, "icfg_123");
    assert.ok(calls[0]?.body.includes("grant_type=client_credentials"));
    assert.ok(calls[0]?.body.includes("installation_id=icfg_123"));
    assert.ok(calls[0]?.auth?.startsWith("Basic "));

    const vercel = getConnector("vercel", async (url) => {
      const target = String(url);
      if (target.includes("teamId=team_abc")) {
        return new Response(
          JSON.stringify({ error: { code: "forbidden", message: "Scope mismatch" } }),
          { status: 403 },
        );
      }
      return new Response(
        JSON.stringify({
          projects: [
            {
              id: "prj_v1",
              name: "web-app",
              targets: { production: { readyState: "READY", url: "web-app.vercel.app" } },
            },
          ],
        }),
        { status: 200 },
      );
    });
    const list = await vercel.listResources({ token: "fresh_vercel_tok", teamId: "team_abc" });
    assert.equal(list.length, 1);
    assert.equal(list[0]?.name, "web-app");
  });

  it("falls back to live per-project and branch metrics on Neon Free plans when consumption_history returns 403", async () => {
    const neon = getConnector("neon", async (url) => {
      const target = String(url);
      if (target.includes("/users/me/organizations")) {
        return new Response(JSON.stringify({ organizations: [{ id: "org-test-123" }] }), {
          status: 200,
        });
      }
      if (target.includes("/consumption_history/")) {
        return new Response(
          JSON.stringify({ code: "FORBIDDEN", message: "Consumption metrics require a paid plan" }),
          { status: 403 },
        );
      }
      if (target.endsWith("/projects/rapid-waterfall-1/branches")) {
        return new Response(
          JSON.stringify({ branches: [{ id: "br-main", logical_size: 45 * 1024 * 1024 }] }),
          { status: 200 },
        );
      }
      if (target.endsWith("/projects/rapid-waterfall-1")) {
        return new Response(
          JSON.stringify({
            project: {
              id: "rapid-waterfall-1",
              compute_time_seconds: 353771,
              data_transfer_bytes: 20 * 1024 * 1024,
              synthetic_storage_size: 0,
            },
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    });

    const samples = await neon.fetchAnalytics!(
      { token: "napi_free_key" },
      {
        resourceIds: ["rapid-waterfall-1"],
        since: new Date("2026-12-29T00:00:00Z"),
        until: new Date("2026-12-30T00:00:00Z"),
      },
    );
    assert.equal(samples.length, 1);
    assert.equal(samples[0]?.serviceExternalId, "rapid-waterfall-1");
    assert.equal(samples[0]?.metrics.computeSeconds, 353771);
    assert.equal(samples[0]?.metrics.storageMb, 45);
    assert.equal(samples[0]?.metrics.transferMb, 20);
  });
});

import { inferCoolifyKind } from "./providers/hosting";

describe("inferCoolifyKind", () => {
  it("separates pgbouncer, postgres, redis, api proxy, api, worker, queue, and static frontend", () => {
    assert.equal(inferCoolifyKind("pgbouncer-main", "edoburu/pgbouncer:latest"), "db_proxy");
    assert.equal(inferCoolifyKind("postgres-prod", "postgres:16"), "database");
    assert.equal(inferCoolifyKind("redis-cache", "redis:7-alpine"), "cache");
    assert.equal(inferCoolifyKind("api-proxy", "traefik:v3"), "proxy");
    assert.equal(inferCoolifyKind("edge-nginx", "nginx:alpine"), "proxy");
    assert.equal(inferCoolifyKind("marketing-site", "static-nginx"), "frontend");
    assert.equal(inferCoolifyKind("stepfield-api", "node:22"), "api");
    assert.equal(inferCoolifyKind("inngest-server", "inngest/inngest"), "queue");
    assert.equal(inferCoolifyKind("transmission-worker", "node:22"), "worker");
  });
});
