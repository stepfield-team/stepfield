import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { gzipSync } from "node:zlib";
import { PROVIDER_IDS } from "@stepfield/contracts";
import { PROVIDER_CATALOG, getProviderCatalogEntry } from "./catalog";
import { createCloudflareDnsConnector } from "./cloudflare-dns";
import { createGitHubConnector } from "./github";
import { detectFrameworkFromArchive, extractTarGzFiles } from "./github-archive";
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

    // When /v2/teams/:id returns 403, fall back to /v2/teams list or project link org — never raw team:team_xxx
    const listFallback = createVercelConnector(async (url) => {
      const target = String(url);
      if (target.includes("/v2/teams/team_xyz")) {
        return new Response(JSON.stringify({ error: { code: "forbidden" } }), { status: 403 });
      }
      if (target.includes("/v2/teams?limit=50")) {
        return new Response(
          JSON.stringify({ teams: [{ id: "team_xyz", name: "Stepfield Prod", slug: "stepfield-prod" }] }),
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

  it("adopts existing Vercel project on 409 and formats Login Connection errors cleanly", async () => {
    const adoptVercel = createVercelConnector(async (url, init) => {
      const target = String(url);
      if (init?.method === "POST" && target.includes("/v10/projects")) {
        return new Response(
          JSON.stringify({ error: { code: "project_already_exists", message: "Project exists" } }),
          { status: 409 },
        );
      }
      if (target.includes("/v9/projects/store-web")) {
        return new Response(
          JSON.stringify({ id: "prj_existing", name: "store-web", link: { repoId: 778899 } }),
          { status: 200 },
        );
      }
      if (target.includes("/v13/deployments")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          gitSource?: { repoId?: number };
        };
        assert.equal(body.gitSource?.repoId, 778899);
        return new Response(
          JSON.stringify({ id: "dpl_existing", url: "store-web.vercel.app", readyState: "BUILDING" }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 200 });
    });
    const adopted = await adoptVercel.provision!(
      { token: "vcp_deploy", teamId: "team_1" },
      { name: "store-web", kind: "frontend", repoFullName: "acme/store", branch: "main" },
    );
    assert.equal(adopted.ok, true);
    assert.equal(adopted.externalId, "prj_existing");
    assert.equal(adopted.deployment?.externalDeploymentId, "dpl_existing");

    const missingGitLink = createVercelConnector(async (url, init) => {
      const target = String(url);
      if (init?.method === "POST" && target.includes("/v10/projects")) {
        return new Response(
          JSON.stringify({
            error: {
              code: "bad_request",
              message:
                "Failed to link acme/store. You need to add a Login Connection to your GitHub account first.",
              link: "https://vercel.com/account/login-connections",
            },
          }),
          { status: 400 },
        );
      }
      return new Response(JSON.stringify({ error: { code: "not_found" } }), { status: 404 });
    });
    const linkErr = await missingGitLink.provision!(
      { token: "vcp_deploy" },
      { name: "store-web", kind: "frontend", repoFullName: "acme/store", branch: "main" },
    );
    assert.equal(linkErr.ok, false);
    assert.match(linkErr.message ?? "", /Login Connections/i);
    assert.ok(!(linkErr.message ?? "").includes('{"error"'));
  });

  it("extracts GitHub tar.gz archives with PAX long paths and deploys to Vercel without Vercel GitHub link", async () => {
    function makeTarHeader(name: string, size: number, typeFlag = "0"): Buffer {
      const h = Buffer.alloc(512, 0);
      h.write(name.slice(0, 100), 0, "utf8");
      h.write("0000644\0", 100, "ascii");
      h.write("0000000\0", 108, "ascii");
      h.write("0000000\0", 116, "ascii");
      h.write(`${size.toString(8).padStart(11, "0")}\0`, 124, "ascii");
      h.write("00000000000\0", 136, "ascii");
      h.write("        ", 148, "ascii");
      h.write(typeFlag, 156, "ascii");
      h.write("ustar\0", 257, "ascii");
      h.write("00", 263, "ascii");
      let sum = 0;
      for (let i = 0; i < 512; i++) sum += h[i]!;
      h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
      return h;
    }

    function makeTarEntry(pathStr: string, content: string): Buffer {
      const data = Buffer.from(content, "utf8");
      const chunks: Buffer[] = [];
      if (pathStr.length > 99) {
        const recBody = ` path=${pathStr}\n`;
        let recLen = recBody.length + String(recBody.length).length;
        if (String(recLen).length !== String(recBody.length).length) recLen++;
        const paxData = Buffer.from(`${recLen}${recBody}`, "utf8");
        const paxPad = (512 - (paxData.length % 512)) % 512;
        chunks.push(makeTarHeader("PaxHeaders/long", paxData.length, "x"));
        chunks.push(paxData, Buffer.alloc(paxPad, 0));
      }
      chunks.push(makeTarHeader(pathStr.slice(0, 99), data.length, "0"));
      const pad = (512 - (data.length % 512)) % 512;
      chunks.push(data, Buffer.alloc(pad, 0));
      return Buffer.concat(chunks);
    }

    const longComponentPath =
      "acme-store-abc123/apps/web/src/components/very-deeply-nested-directory-structure-for-pax-verification/hero-section-component.tsx";
    const tarGz = gzipSync(
      Buffer.concat([
        makeTarEntry(
          "acme-store-abc123/apps/web/package.json",
          JSON.stringify({ name: "web", dependencies: { next: "16.0.0" } }),
        ),
        makeTarEntry(longComponentPath, "export const Hero = () => null;"),
        makeTarEntry("acme-store-abc123/.git/HEAD", "ref: refs/heads/main\n"),
        makeTarEntry("acme-store-abc123/node_modules/pkg/index.js", "module.exports = {};"),
        Buffer.alloc(1024, 0),
      ]),
    );

    const extracted = extractTarGzFiles(tarGz);
    assert.equal(extracted.files.length, 2);
    assert.equal(extracted.files[0]?.path, "apps/web/package.json");
    assert.equal(
      extracted.files[1]?.path,
      "apps/web/src/components/very-deeply-nested-directory-structure-for-pax-verification/hero-section-component.tsx",
    );
    assert.equal(detectFrameworkFromArchive(extracted.files, "apps/web"), "nextjs");

    const uploadedDigests: string[] = [];
    let codeloadSawAuthHeader = false;
    let deploymentBody: Record<string, unknown> | null = null;

    const vercel = createVercelConnector(async (url, init) => {
      const target = String(url);
      if (init?.method === "POST" && target.includes("/v10/projects")) {
        const body = JSON.parse(String(init.body ?? "{}")) as { gitRepository?: unknown };
        if (body.gitRepository) {
          return new Response(
            JSON.stringify({
              error: {
                code: "bad_request",
                message:
                  "Failed to link acme/store. You need to add a Login Connection to your GitHub account first.",
                link: "https://vercel.com/account/login-connections",
              },
            }),
            { status: 400 },
          );
        }
        return new Response(JSON.stringify({ id: "prj_upload_1", name: "store-web" }), {
          status: 200,
        });
      }
      if (target.includes("/v9/projects/store-web")) {
        return new Response(JSON.stringify({ error: { code: "not_found" } }), { status: 404 });
      }
      if (target.includes("api.github.com/repos/acme/store/tarball/main")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://codeload.github.com/acme/store/legacy.tar.gz/main?token=signed" },
        });
      }
      if (target.includes("codeload.github.com")) {
        const hdrs = (init?.headers ?? {}) as Record<string, string>;
        if (hdrs.Authorization || hdrs.authorization) codeloadSawAuthHeader = true;
        return new Response(tarGz, { status: 200 });
      }
      if (target.includes("api.github.com/repos/acme/store/commits/main")) {
        return new Response(
          JSON.stringify({
            sha: "1234567890abcdef",
            commit: { message: "feat: zero-git deploy", author: { name: "Abhas" } },
          }),
          { status: 200 },
        );
      }
      if (target.includes("/v2/files")) {
        const hdrs = (init?.headers ?? {}) as Record<string, string>;
        if (hdrs["x-vercel-digest"]) uploadedDigests.push(hdrs["x-vercel-digest"]);
        return new Response("{}", { status: 200 });
      }
      if (target.includes("/v13/deployments")) {
        deploymentBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ id: "dpl_upload_1", url: "store-web.vercel.app", readyState: "BUILDING" }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 200 });
    });

    const prov = await vercel.provision!(
      { token: "vcp_deploy", teamId: "team_1" },
      {
        name: "store-web",
        kind: "frontend",
        repoFullName: "acme/store",
        branch: "main",
        rootDirectory: "apps/web",
        sourceAuth: { provider: "github", token: "ghs_stepfield_token" },
      },
    );

    assert.equal(prov.ok, true);
    assert.equal(prov.externalId, "prj_upload_1");
    assert.equal(prov.metadata?.deployMode, "source_upload");
    assert.equal(prov.deployment?.externalDeploymentId, "dpl_upload_1");
    assert.equal(prov.deployment?.commitSha, "1234567890abcdef");
    assert.equal(codeloadSawAuthHeader, false);
    assert.equal(uploadedDigests.length, 2);
    assert.ok(deploymentBody);
    assert.equal(
      ((deploymentBody as { projectSettings?: { framework?: string } }).projectSettings ?? {})
        .framework,
      "nextjs",
    );
  });

  it("provisions Railway with authorized workspaceId, supports Docker images, and clarifies Not Authorized errors", async () => {
    const seen: {
      projectInput?: Record<string, unknown>;
      serviceInput?: Record<string, unknown>;
      instanceInput?: Record<string, unknown>;
    } = {};

    const rw = getConnector("railway", async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        query?: string;
        variables?: Record<string, unknown>;
      };
      if (body.query?.includes("me { workspaces")) {
        return new Response(
          JSON.stringify({ data: { me: { workspaces: [{ id: "ws_prod_1", name: "Prod WS" }] } } }),
          { status: 200 },
        );
      }
      if (body.query?.includes("projectCreate")) {
        seen.projectInput = (body.variables?.input ?? undefined) as
          | Record<string, unknown>
          | undefined;
        return new Response(
          JSON.stringify({
            data: {
              projectCreate: {
                id: "rw_prj_1",
                name: "stepfield-api",
                environments: { edges: [{ node: { id: "rw_env_1", name: "production" } }] },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (body.query?.includes("serviceCreate")) {
        seen.serviceInput = (body.variables?.input ?? undefined) as
          | Record<string, unknown>
          | undefined;
        return new Response(
          JSON.stringify({ data: { serviceCreate: { id: "rw_svc_1", name: "stepfield-api" } } }),
          { status: 200 },
        );
      }
      if (body.query?.includes("serviceInstanceUpdate")) {
        seen.instanceInput = (body.variables?.input ?? undefined) as
          | Record<string, unknown>
          | undefined;
        return new Response(JSON.stringify({ data: { serviceInstanceUpdate: true } }), {
          status: 200,
        });
      }
      if (body.query?.includes("serviceDomainCreate")) {
        return new Response(
          JSON.stringify({
            data: { serviceDomainCreate: { domain: "stepfield-api.up.railway.app" } },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ data: { serviceInstanceDeployV2: true } }), {
        status: 200,
      });
    });

    const okRes = await rw.provision!(
      { token: "rw_oauth_token" },
      {
        name: "stepfield-api",
        kind: "api",
        dockerImage: "ghcr.io/stepfield/api:latest",
        rootDirectory: "apps/api",
        startCommand: "pnpm start",
      },
    );

    assert.equal(okRes.ok, true);
    assert.equal(seen.projectInput?.workspaceId, "ws_prod_1");
    assert.deepEqual(seen.serviceInput?.source, { image: "ghcr.io/stepfield/api:latest" });
    assert.equal(seen.instanceInput?.rootDirectory, "apps/api");
    assert.equal(okRes.url, "https://stepfield-api.up.railway.app");

    // When Railway OAuth only has project-level consent (no me.workspaces), error explains workspace requirement
    const rwNoWorkspace = getConnector("railway", async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
      if (body.query?.includes("me { workspaces")) {
        return new Response(JSON.stringify({ data: { me: { workspaces: [] } } }), { status: 200 });
      }
      if (body.query?.includes("externalWorkspaces")) {
        return new Response(
          JSON.stringify({
            data: {
              externalWorkspaces: [
                { id: "ws_ext", name: "Ext", projects: [{ id: "p_old", name: "other-project" }] },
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

    const authErr = await rwNoWorkspace.provision!(
      { token: "rw_project_only_oauth" },
      { name: "stepfield-api", kind: "api", repoFullName: "acme/store" },
    );
    assert.equal(authErr.ok, false);
    assert.match(authErr.message ?? "", /project-level access/i);
    assert.match(authErr.message ?? "", /railway\.com\/account\/tokens/i);
  });

  it("reuses existing Railway project on Free plan limit and streams build + runtime logs", async () => {
    const rw = getConnector("railway", async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        query?: string;
        variables?: Record<string, unknown>;
      };
      if (body.query?.includes("me { workspaces")) {
        return new Response(
          JSON.stringify({ data: { me: { workspaces: [{ id: "ws_1", name: "Free WS" }] } } }),
          { status: 200 },
        );
      }
      if (body.query?.includes("externalWorkspaces")) {
        return new Response(
          JSON.stringify({
            data: {
              externalWorkspaces: [
                {
                  id: "ws_1",
                  name: "Free WS",
                  projects: [{ id: "rw_existing_prj", name: "vibrant-perception" }],
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (body.query?.includes("projectCreate")) {
        return new Response(
          JSON.stringify({
            errors: [
              {
                message:
                  "Free plan resource provision limit exceeded. Please upgrade to provision more resources!",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (body.query?.includes("project(id: $id)")) {
        return new Response(
          JSON.stringify({
            data: {
              project: {
                id: "rw_existing_prj",
                name: "vibrant-perception",
                environments: { edges: [{ node: { id: "rw_env_prod", name: "production" } }] },
                services: { edges: [] },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (body.query?.includes("serviceCreate")) {
        return new Response(
          JSON.stringify({ data: { serviceCreate: { id: "rw_svc_flask", name: "flask-web" } } }),
          { status: 200 },
        );
      }
      if (body.query?.includes("serviceDomainCreate")) {
        return new Response(
          JSON.stringify({
            data: { serviceDomainCreate: { domain: "flask-web.up.railway.app" } },
          }),
          { status: 200 },
        );
      }
      if (body.query?.includes("serviceInstanceDeployV2")) {
        return new Response(
          JSON.stringify({ data: { serviceInstanceDeployV2: "dep-uuid-999" } }),
          { status: 200 },
        );
      }
      if (body.query?.includes("deployments(input:")) {
        return new Response(
          JSON.stringify({
            data: { deployments: { edges: [{ node: { id: "dep-uuid-999", status: "FAILED" } }] } },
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
      return new Response(JSON.stringify({ data: {} }), { status: 200 });
    });

    const prov = await rw.provision!(
      { token: "rw_free_token" },
      { name: "flask-web", kind: "api", repoFullName: "acme/flask-web" },
    );
    assert.equal(prov.ok, true);
    assert.equal(prov.externalId, "rw_svc_flask");
    assert.equal(prov.deployment?.externalDeploymentId, "dep-uuid-999");

    const logs = await rw.tailLogs(
      { token: "rw_free_token" },
      { resourceId: "rw_svc_flask", limit: 20 },
    );
    assert.equal(logs.length, 2);
    assert.equal(logs[0]?.level, "error");
    assert.match(logs[0]?.message ?? "", /\[build\].*ModuleNotFoundError/);
    assert.equal(logs[1]?.level, "warn");
    assert.match(logs[1]?.message ?? "", /\[runtime\].*exited with code 1/);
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

  it("provisions Railway Postgres and Redis in the same project, reads/deletes live env vars, and destroys services", async () => {
    const ops: string[] = [];
    const rw = getConnector("railway", async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        query?: string;
        variables?: Record<string, unknown>;
      };
      const q = body.query ?? "";
      if (q.includes("project(id: $id)")) {
        ops.push("projectLookup");
        return new Response(
          JSON.stringify({
            data: {
              project: {
                id: "rw_proj_shared",
                name: "stepfield",
                environments: { edges: [{ node: { id: "env_prod", name: "production" } }] },
                services: { edges: [] },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (q.includes("serviceCreate")) {
        const input = body.variables?.input as { projectId?: string; name?: string; source?: { image?: string } };
        ops.push(`serviceCreate:${input.projectId}:${input.name}:${input.source?.image ?? ""}`);
        return new Response(
          JSON.stringify({ data: { serviceCreate: { id: `svc_${input.name}`, name: input.name } } }),
          { status: 200 },
        );
      }
      if (q.includes("variableCollectionUpsert")) {
        ops.push("variableCollectionUpsert");
        return new Response(JSON.stringify({ data: { variableCollectionUpsert: true } }), { status: 200 });
      }
      if (q.includes("volumeCreate")) {
        ops.push("volumeCreate");
        return new Response(JSON.stringify({ data: { volumeCreate: { id: "vol_1" } } }), { status: 200 });
      }
      if (q.includes("tcpProxyCreate")) {
        ops.push("tcpProxyCreate");
        return new Response(
          JSON.stringify({ data: { tcpProxyCreate: { domain: "monorail.proxy.rlwy.net", proxyPort: 54321 } } }),
          { status: 200 },
        );
      }
      if (q.includes("serviceInstanceUpdate") || q.includes("serviceInstanceDeployV2")) {
        return new Response(JSON.stringify({ data: { ok: true } }), { status: 200 });
      }
      if (q.includes("variables(projectId:")) {
        return new Response(
          JSON.stringify({
            data: {
              variables: {
                DATABASE_URL: "postgresql://postgres:pw@host:5432/railway",
                NODE_ENV: "production",
                RAILWAY_PROJECT_ID: "rw_proj_shared",
              },
            },
          }),
          { status: 200 },
        );
      }
      if (q.includes("variableDelete")) {
        ops.push("variableDelete");
        return new Response(JSON.stringify({ data: { variableDelete: true } }), { status: 200 });
      }
      if (q.includes("serviceDelete")) {
        ops.push(`serviceDelete:${String(body.variables?.id ?? "")}`);
        return new Response(JSON.stringify({ data: { serviceDelete: true } }), { status: 200 });
      }
      return new Response(JSON.stringify({ data: {} }), { status: 200 });
    });

    const pg = await rw.provision!(
      { token: "rw_tok" },
      {
        name: "stepfield-postgres",
        kind: "database",
        extra: { projectName: "stepfield", railwayProjectId: "rw_proj_shared" },
      },
    );
    assert.equal(pg.ok, true);
    assert.equal(pg.externalId, "svc_stepfield-postgres");
    assert.match(pg.outputs?.DATABASE_URL ?? "", /^postgresql:\/\/postgres:.*@monorail\.proxy\.rlwy\.net:54321\/railway$/);
    assert.equal(pg.outputs?.RAILWAY_DATABASE_REF, "${{stepfield-postgres.DATABASE_URL}}");
    assert.ok(ops.some((o) => o.startsWith("serviceCreate:rw_proj_shared:stepfield-postgres:ghcr.io/railwayapp-templates/postgres-ssl:16")));

    const redis = await rw.provision!(
      { token: "rw_tok" },
      {
        name: "stepfield-redis",
        kind: "cache",
        extra: { projectName: "stepfield", railwayProjectId: "rw_proj_shared" },
      },
    );
    assert.equal(redis.ok, true);
    assert.match(redis.outputs?.REDIS_URL ?? "", /^redis:\/\/default:.*@monorail\.proxy\.rlwy\.net:54321$/);
    assert.equal(redis.outputs?.RAILWAY_REDIS_REF, "${{stepfield-redis.REDIS_URL}}");

    const envRes = await rw.listEnvVars!(
      { token: "rw_tok" },
      "svc_stepfield-postgres",
      { projectId: "rw_proj_shared", environmentId: "env_prod" },
    );
    assert.equal(envRes.ok, true);
    assert.deepEqual(
      envRes.items.map((i) => i.key),
      ["DATABASE_URL", "NODE_ENV"],
    );

    const delVar = await rw.deleteEnvVar!(
      { token: "rw_tok" },
      "svc_stepfield-postgres",
      "NODE_ENV",
      { projectId: "rw_proj_shared", environmentId: "env_prod" },
    );
    assert.equal(delVar.ok, true);

    const destroyed = await rw.destroy!({ token: "rw_tok" }, "svc_stepfield-postgres");
    assert.equal(destroyed.ok, true);
    assert.ok(ops.includes("serviceDelete:svc_stepfield-postgres"));
  });

  it("groups Render Postgres, Key Value, and API inside one Render project and supports live env + destroy", async () => {
    const calls: string[] = [];
    const render = getConnector("render", async (url, init) => {
      const target = String(url);
      const method = init?.method ?? "GET";
      calls.push(`${method} ${target}`);
      if (target.includes("/owners")) {
        return new Response(JSON.stringify([{ owner: { id: "tea_1", name: "Stepfield" } }]), { status: 200 });
      }
      if (method === "GET" && target.includes("/projects?")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (method === "POST" && target.endsWith("/projects")) {
        return new Response(
          JSON.stringify({ id: "pro_1", environments: [{ id: "env_render_1", name: "Production" }] }),
          { status: 201 },
        );
      }
      if (method === "POST" && target.endsWith("/postgres")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { environmentId?: string };
        assert.equal(body.environmentId, "env_render_1");
        return new Response(JSON.stringify({ id: "dpg_1", name: "sf-pg", region: "oregon" }), { status: 201 });
      }
      if (target.includes("/postgres/dpg_1/connection-info")) {
        return new Response(
          JSON.stringify({
            externalConnectionString: "postgres://ext@oregon-postgres.render.com/sf",
            internalConnectionString: "postgres://int@dpg_1/sf",
          }),
          { status: 200 },
        );
      }
      if (method === "POST" && target.endsWith("/key-value")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { environmentId?: string };
        assert.equal(body.environmentId, "env_render_1");
        return new Response(JSON.stringify({ id: "red_1", name: "sf-redis", region: "oregon" }), { status: 201 });
      }
      if (target.includes("/key-value/red_1/connection-info")) {
        return new Response(
          JSON.stringify({ externalConnectionString: "rediss://red_1.render.com:6379" }),
          { status: 200 },
        );
      }
      if (method === "GET" && target.includes("/services/srv_1/env-vars")) {
        return new Response(
          JSON.stringify([{ envVar: { key: "API_SECRET", value: "shh" } }]),
          { status: 200 },
        );
      }
      if (method === "PUT" && target.includes("/services/srv_1/env-vars/")) {
        return new Response(JSON.stringify({ key: "API_SECRET", value: "updated" }), { status: 200 });
      }
      if (method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const pg = await render.provision!(
      { token: "rnd_tok" },
      { name: "sf-pg", kind: "database", extra: { projectName: "stepfield" } },
    );
    assert.equal(pg.ok, true);
    assert.equal(pg.externalId, "dpg_1");
    assert.equal(pg.outputs?.DATABASE_URL, "postgres://ext@oregon-postgres.render.com/sf");
    assert.equal(pg.metadata?.renderEnvironmentId, "env_render_1");

    const kv = await render.provision!(
      { token: "rnd_tok" },
      {
        name: "sf-redis",
        kind: "cache",
        extra: {
          projectName: "stepfield",
          renderProjectId: "pro_1",
          renderEnvironmentId: "env_render_1",
        },
      },
    );
    assert.equal(kv.ok, true);
    assert.equal(kv.externalId, "red_1");
    assert.equal(kv.outputs?.REDIS_URL, "rediss://red_1.render.com:6379");

    const envVars = await render.listEnvVars!({ token: "rnd_tok" }, "srv_1");
    assert.equal(envVars.ok, true);
    assert.equal(envVars.items[0]?.key, "API_SECRET");
    assert.equal(envVars.items[0]?.value, "shh");

    const synced = await render.syncEnvVars!({ token: "rnd_tok" }, "srv_1", { API_SECRET: "updated" });
    assert.equal(synced.ok, true);
    assert.ok(calls.some((c) => c.startsWith("PUT https://api.render.com/v1/services/srv_1/env-vars/API_SECRET")));

    const delPg = await render.destroy!({ token: "rnd_tok" }, "dpg_1", { resourceType: "postgres" });
    assert.equal(delPg.ok, true);
    assert.ok(calls.includes("DELETE https://api.render.com/v1/postgres/dpg_1"));
  });

  it("reads, decrypts, deletes live Vercel env vars and deletes Vercel projects cleanly", async () => {
    const calls: string[] = [];
    const vercel = createVercelConnector(async (url, init) => {
      const target = String(url);
      const method = init?.method ?? "GET";
      calls.push(`${method} ${target}`);
      if (method === "GET" && target.includes("/v10/projects/prj_web/env")) {
        return new Response(
          JSON.stringify({
            envs: [
              { id: "env_1", key: "API_KEY", type: "encrypted", target: ["production"] },
              { id: "env_2", key: "NEXT_PUBLIC_APP", value: "stepfield", type: "plain", target: ["production"] },
            ],
          }),
          { status: 200 },
        );
      }
      if (method === "GET" && target.includes("/v1/projects/prj_web/env/env_1")) {
        return new Response(JSON.stringify({ id: "env_1", key: "API_KEY", value: "decrypted-secret" }), { status: 200 });
      }
      if (method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const vars = await vercel.listEnvVars!({ token: "vcp_tok", teamId: "team_1" }, "prj_web");
    assert.equal(vars.ok, true);
    assert.equal(vars.items.length, 2);
    assert.equal(vars.items.find((i) => i.key === "API_KEY")?.value, "decrypted-secret");
    assert.equal(vars.items.find((i) => i.key === "NEXT_PUBLIC_APP")?.isSecret, false);

    const delEnv = await vercel.deleteEnvVar!({ token: "vcp_tok", teamId: "team_1" }, "prj_web", "API_KEY");
    assert.equal(delEnv.ok, true);
    assert.ok(calls.some((c) => c.includes("DELETE https://api.vercel.com/v9/projects/prj_web/env/env_1")));

    const destroyed = await vercel.destroy!({ token: "vcp_tok", teamId: "team_1" }, "prj_web");
    assert.equal(destroyed.ok, true);
    assert.ok(calls.some((c) => c.includes("DELETE https://api.vercel.com/v9/projects/prj_web?teamId=team_1")));
  });
});
