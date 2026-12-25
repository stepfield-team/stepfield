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
              description: "feat: deploy board",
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
    assert.equal(deps[0]?.commitMessage, "feat: deploy board");
    assert.equal(deps[0]?.status, "ready");
    assert.equal(deps[0]?.url, "https://stepfield.dev");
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

describe("Core Full-Stack Pack provisioning and analytics adapters", () => {
  it("provisions Neon Postgres and captures DATABASE_URL output server-side", async () => {
    const neon = getConnector("neon", async (_url, init) => {
      assert.equal(init?.method, "POST");
      return new Response(
        JSON.stringify({
          project: { id: "neon_p1", name: "store-db", region_id: "aws-us-east-2", pg_version: 16 },
          connection_uris: [{ connection_uri: "postgresql://neondb_owner:secret@ep-1.neon.tech/neondb" }],
          branch: { id: "br_1", name: "main" },
        }),
        { status: 201 },
      );
    });
    assert.equal(neon.capabilities?.canProvision, true);
    const res = await neon.provision!({ token: "napi_test" }, { name: "store-db", kind: "database" });
    assert.equal(res.ok, true);
    assert.equal(res.externalId, "neon_p1");
    assert.match(res.outputs?.DATABASE_URL ?? "", /^postgresql:\/\//);
  });

  it("provisions Upstash Redis and captures REDIS_URL and REST credentials", async () => {
    const upstash = getConnector("upstash", async (_url, init) => {
      assert.equal(init?.method, "POST");
      return new Response(
        JSON.stringify({
          database_id: "up_db_1",
          database_name: "store-redis",
          endpoint: "us1-test.upstash.io",
          port: 6379,
          password: "secret_password",
          rest_token: "rest_tok_123",
        }),
        { status: 200 },
      );
    });
    const res = await upstash.provision!(
      { token: "up_key", email: "dev@acme.com" },
      { name: "store-redis", kind: "cache" },
    );
    assert.equal(res.ok, true);
    assert.equal(res.externalId, "up_db_1");
    assert.match(res.outputs?.REDIS_URL ?? "", /^rediss:\/\//);
    assert.equal(res.outputs?.UPSTASH_REDIS_REST_TOKEN, "rest_tok_123");
  });

  it("provisions Vercel project, injects env vars, and triggers deployment", async () => {
    const calls: string[] = [];
    const vercel = createVercelConnector(async (url, init) => {
      const target = String(url);
      calls.push(`${init?.method ?? "GET"} ${target}`);
      if (target.includes("/v10/projects") && target.includes("/env")) {
        return new Response(JSON.stringify({ created: [] }), { status: 200 });
      }
      if (target.includes("/v10/projects")) {
        return new Response(JSON.stringify({ id: "prj_v1", name: "store-web" }), { status: 200 });
      }
      if (target.includes("/v13/deployments")) {
        return new Response(
          JSON.stringify({ id: "dpl_v1", url: "store-web.vercel.app", readyState: "BUILDING" }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 200 });
    });
    const res = await vercel.provision!(
      { token: "vcp_deploy" },
      {
        name: "store-web",
        kind: "frontend",
        repoFullName: "acme/store",
        branch: "main",
        envVars: { NEXT_PUBLIC_API_URL: "https://api.example.com" },
      },
    );
    assert.equal(res.ok, true);
    assert.equal(res.externalId, "prj_v1");
    assert.equal(res.deployment?.externalDeploymentId, "dpl_v1");
    assert.equal(calls.length, 3);
  });

  it("upserts Cloudflare DNS-only CNAME record without touching non-DNS endpoints", async () => {
    const urls: string[] = [];
    const cf = createCloudflareDnsConnector(async (url, init) => {
      const target = String(url);
      urls.push(`${init?.method ?? "GET"} ${target}`);
      if (target.includes("/zones?")) {
        return new Response(
          JSON.stringify({ success: true, result: [{ id: "z_1", name: "acme.dev" }] }),
          { status: 200 },
        );
      }
      if (target.includes("/dns_records?")) {
        return new Response(JSON.stringify({ success: true, result: [] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          success: true,
          result: { id: "rec_1", type: "CNAME", name: "app.acme.dev", content: "store-web.vercel.app" },
        }),
        { status: 200 },
      );
    });
    const res = await cf.provision!(
      { token: "cf_dns_edit" },
      {
        name: "app.acme.dev",
        kind: "dns",
        dnsRecord: { type: "CNAME", name: "app.acme.dev", content: "https://store-web.vercel.app" },
      },
    );
    assert.equal(res.ok, true);
    assert.equal(res.url, "https://app.acme.dev");
    assert.ok(urls.every((u) => !/workers|r2|billing|pages/i.test(u)));
  });

  it("fetches PostHog traffic and Sentry error analytics buckets", async () => {
    const posthog = getConnector("posthog", async () =>
      new Response(
        JSON.stringify({ results: [["2026-12-20 00:00:00", 1420, 380]] }),
        { status: 200 },
      ),
    );
    const phSamples = await posthog.fetchAnalytics!(
      { token: "phx_test" },
      { resourceIds: ["123"], since: new Date("2026-12-18T00:00:00Z"), until: new Date("2026-12-25T00:00:00Z") },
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
      { resourceIds: ["42"], since: new Date("2026-12-18T00:00:00Z"), until: new Date("2026-12-25T00:00:00Z") },
    );
    assert.equal(seSamples.length, 1);
    assert.equal(seSamples[0]?.metrics.errorCount, 19);
  });
});
