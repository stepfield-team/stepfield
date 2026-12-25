import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { PROVIDER_IDS } from "@stepfield/contracts";
import { PROVIDER_CATALOG, getProviderCatalogEntry } from "./catalog";
import { createCloudflareDnsConnector } from "./cloudflare-dns";
import { createGitHubConnector } from "./github";
import { getConnector } from "./index";
import {
  buildAuthorizeUrl,
  exchangeGitHubUserToken,
  generatePkcePair,
  getOAuthConfiguredMap,
  listGitHubUserInstallations,
} from "./oauth";
import { createVercelConnector } from "./vercel";

describe("provider catalog", () => {
  it("lists all 17 Stepfield providers with Cloudflare strictly DNS-only", () => {
    assert.equal(PROVIDER_CATALOG.length, 17);
    const cf = getProviderCatalogEntry("cloudflare_dns");
    assert.equal(cf.category, "dns");
    assert.ok(cf.leastPrivilegeScopes.every((s) => !/worker|r2|billing/i.test(s)));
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

  it("maps repositories and commits using injected fetch", async () => {
    const gh = createGitHubConnector(async (url) => {
      if (String(url).includes("/user/repos")) {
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
      return new Response(
        JSON.stringify([
          {
            sha: "abcdef1234567890",
            html_url: "https://github.com/stepfield/web/commit/abcdef1",
            commit: { message: "feat: add board\nbody", author: { name: "Ada" } },
          },
        ]),
        { status: 200 },
      );
    });

    const resources = await gh.listResources({ token: "ghp_test" });
    assert.equal(resources[0]?.name, "stepfield/web");
    const deps = await gh.listDeployments({ token: "ghp_test" }, { resourceId: "stepfield/web" });
    assert.equal(deps[0]?.commitSha, "abcdef1234567890");
    assert.equal(deps[0]?.commitMessage, "feat: add board");
  });
});

describe("Vercel connector", () => {
  it("verifies HMAC-SHA1 webhook signatures and dry-runs rollback targets", async () => {
    const vercel = createVercelConnector(async () => {
      return new Response(
        JSON.stringify({ readyState: "READY", url: "web-abc.vercel.app" }),
        { status: 200 },
      );
    });
    const body = JSON.stringify({ type: "deployment.succeeded" });
    const sig = createHmac("sha1", "vsec_1").update(body).digest("hex");
    assert.equal(vercel.verifyWebhook(body, sig, "vsec_1"), true);
    assert.equal(vercel.verifyWebhook(body, "wrong", "vsec_1"), false);

    const dry = await vercel.dryRun(
      { token: "vcp_test" },
      "deployment:rollback",
      { projectId: "prj_1", targetDeploymentId: "dpl_1" },
    );
    assert.equal(dry.ok, true);
    assert.match(dry.summary, /READY/);
  });
});

describe("all 17 connectors and OAuth helpers", () => {
  it("instantiates a live connector for every provider ID", () => {
    for (const id of PROVIDER_IDS) {
      const connector = getConnector(id);
      assert.equal(connector.provider, id);
    }
  });

  it("builds DNS-only Cloudflare, offline GA4, and GitHub App authorize URLs with PKCE", () => {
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
        profile: "monitor",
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
        profile: "monitor",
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
        profile: "monitor",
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
        profile: "monitor",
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
        profile: "monitor",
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
        profile: "monitor",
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
        profile: "monitor",
        codeChallenge: pkce.codeChallenge,
      }),
    );
    assert.ok(phUrl.searchParams.get("scope")?.includes("organization:read"));
  });

  it("verifies Vercel integration team tokens even when /v2/user returns 404", async () => {
    const vercel = createVercelConnector(async (url) => {
      const target = String(url);
      if (target.includes("/v2/user")) {
        return new Response(JSON.stringify({ error: { code: "not_found", message: "User not found" } }), {
          status: 404,
        });
      }
      if (target.includes("/v2/teams/team_abc")) {
        return new Response(JSON.stringify({ id: "team_abc", name: "Acme Team", slug: "acme" }), {
          status: 200,
        });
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
  });

  it("discovers Railway OAuth workspace projects and explains missing scopes clearly", async () => {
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
                        name: "api",
                        services: { edges: [{ node: { id: "svc_1", name: "server" } }] },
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
      return new Response(JSON.stringify({ errors: [{ message: "Not Authorized" }] }), {
        status: 200,
      });
    });
    const services = await rwOk.listResources({ token: "rw_oauth" });
    assert.equal(services.length, 1);
    assert.equal(services[0]?.name, "api / server");

    const rwMissingScope = getConnector("railway", async () =>
      new Response(JSON.stringify({ errors: [{ message: "Not Authorized" }] }), { status: 200 }),
    );
    await assert.rejects(
      () => rwMissingScope.listResources({ token: "rw_identity_only" }),
      /missing workspace\/project read scopes/i,
    );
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
  it("lists zones strictly as DNS services and extracts canonical account id", async () => {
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
