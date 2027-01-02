import { createHash, createSign, randomBytes } from "node:crypto";
import type { ProviderId } from "@stepfield/contracts";
import { normalizeBaseUrl, providerFetch } from "./http";
import type { ConnectorCredentials } from "./types";

export const OAUTH_PROVIDER_IDS = [
  "github",
  "vercel",
  "cloudflare_dns",
  "railway",
  "netlify",
  "supabase",
  "sentry",
  "posthog",
  "google_analytics",
  "resend",
] as const;

export type OAuthProviderId = (typeof OAUTH_PROVIDER_IDS)[number];

export interface ProviderOAuthEnv {
  githubAppId?: string;
  githubAppSlug?: string;
  githubAppPrivateKey?: string;
  githubAppClientId?: string;
  githubAppClientSecret?: string;
  githubAppWebhookSecret?: string;

  vercelIntegrationSlug?: string;
  vercelOauthClientId?: string;
  vercelOauthClientSecret?: string;

  cloudflareOauthClientId?: string;
  cloudflareOauthClientSecret?: string;

  railwayOauthClientId?: string;
  railwayOauthClientSecret?: string;

  netlifyOauthClientId?: string;
  netlifyOauthClientSecret?: string;

  supabaseOauthClientId?: string;
  supabaseOauthClientSecret?: string;

  sentryOauthClientId?: string;
  sentryOauthClientSecret?: string;
  sentryOauthBaseUrl?: string;

  posthogOauthClientId?: string;
  posthogOauthClientSecret?: string;
  posthogOauthBaseUrl?: string;

  googleAnalyticsOauthClientId?: string;
  googleAnalyticsOauthClientSecret?: string;

  resendOauthClientId?: string;
  resendOauthClientSecret?: string;
}

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
}

export interface OAuthCallbackInput {
  code?: string;
  installationId?: string;
  redirectUri: string;
  codeVerifier?: string;
  regionUrl?: string;
}

export interface OAuthExchangeResult {
  credentials: ConnectorCredentials;
  externalAccountId?: string;
  /** Prior ID formats that may identify the same account on reconnect (e.g. legacy installationId). */
  legacyExternalAccountIds?: string[];
  displayNameHint?: string;
  scopes: string[];
}

export function isOAuthProviderId(id: string): id is OAuthProviderId {
  return (OAUTH_PROVIDER_IDS as readonly string[]).includes(id);
}

export function generatePkcePair(): PkcePair {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function generateOAuthState(): string {
  return randomBytes(24).toString("base64url");
}

function base64UrlJson(value: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function normalizePrivateKeyPem(raw: string): string {
  return raw.replace(/\\n/g, "\n").trim();
}

/**
 * Mints a short-lived RS256 GitHub App JWT (max 10 min per GitHub docs).
 * Issued 60s in the past to tolerate clock skew.
 */
export function createGitHubAppJwt(appId: string, privateKeyPem: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlJson({ alg: "RS256", typ: "JWT" });
  const payload = base64UrlJson({
    iat: now - 60,
    exp: now + 540,
    iss: appId.trim(),
  });
  const signingInput = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(normalizePrivateKeyPem(privateKeyPem)).toString("base64url");
  return `${signingInput}.${signature}`;
}

export async function exchangeGitHubInstallationToken(
  appId: string,
  privateKeyPem: string,
  installationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{
  token: string;
  expiresAt: string;
  permissions: Record<string, string>;
  accountId?: string;
  accountLogin?: string;
  accountType?: string;
}> {
  const jwt = createGitHubAppJwt(appId, privateKeyPem);
  const ghAppHeaders = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${jwt}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "stepfield-control-plane/1.0",
  };

  // Look up the immutable GitHub account ID (User or Org) owning this installation
  // so GitHub App installs and PATs targeting the same account normalize identically.
  let accountId: string | undefined;
  let accountLogin: string | undefined;
  let accountType: string | undefined;
  try {
    const metaRes = await providerFetch(
      fetchImpl,
      `https://api.github.com/app/installations/${encodeURIComponent(installationId)}`,
      { headers: ghAppHeaders },
    );
    if (metaRes.ok) {
      const meta = (await metaRes.json()) as {
        account?: { id?: number; login?: string; type?: string };
      };
      if (meta.account?.id) accountId = String(meta.account.id);
      if (meta.account?.login) accountLogin = meta.account.login;
      if (meta.account?.type) accountType = meta.account.type;
    }
  } catch {
    // Non-fatal; fallback to installation_id below.
  }

  const res = await providerFetch(
    fetchImpl,
    `https://api.github.com/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
    {
      method: "POST",
      headers: ghAppHeaders,
    },
  );
  if (!res.ok) {
    throw new Error(`GitHub App installation token exchange failed (${res.status}).`);
  }
  const data = (await res.json()) as {
    token: string;
    expires_at: string;
    permissions?: Record<string, string>;
    repositories?: Array<{ owner?: { id?: number; login?: string } }>;
  };
  const fallbackOwner = data.repositories?.[0]?.owner;
  return {
    token: data.token,
    expiresAt: data.expires_at,
    permissions: data.permissions ?? {},
    accountId: accountId ?? (fallbackOwner?.id ? String(fallbackOwner.id) : undefined),
    accountLogin: accountLogin ?? fallbackOwner?.login,
    accountType,
  };
}

export function getOAuthConfiguredMap(env: ProviderOAuthEnv): Record<string, boolean> {
  return {
    github: Boolean(env.githubAppId && env.githubAppSlug && env.githubAppPrivateKey),
    vercel: Boolean(
      env.vercelIntegrationSlug && env.vercelOauthClientId && env.vercelOauthClientSecret,
    ),
    cloudflare_dns: Boolean(env.cloudflareOauthClientId && env.cloudflareOauthClientSecret),
    railway: Boolean(env.railwayOauthClientId && env.railwayOauthClientSecret),
    netlify: Boolean(env.netlifyOauthClientId && env.netlifyOauthClientSecret),
    supabase: Boolean(env.supabaseOauthClientId && env.supabaseOauthClientSecret),
    sentry: Boolean(env.sentryOauthClientId && env.sentryOauthClientSecret),
    posthog: Boolean(env.posthogOauthClientId),
    google_analytics: Boolean(
      env.googleAnalyticsOauthClientId && env.googleAnalyticsOauthClientSecret,
    ),
    resend: Boolean(env.resendOauthClientId),
  };
}

export function isOAuthProviderConfigured(
  provider: ProviderId,
  env: ProviderOAuthEnv,
): boolean {
  return Boolean(getOAuthConfiguredMap(env)[provider]);
}

function expiresAtIso(expiresInSeconds: number | undefined): string | undefined {
  if (!expiresInSeconds || !Number.isFinite(expiresInSeconds) || expiresInSeconds <= 0) {
    return undefined;
  }
  return new Date(Date.now() + expiresInSeconds * 1000).toISOString();
}

function parseScopes(scopeStr: string | undefined, fallback: string[]): string[] {
  if (!scopeStr) return fallback;
  const parts = scopeStr
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : fallback;
}

/**
 * Strictly minimal read-only OAuth scopes for every Stepfield provider.
 * Zero write permissions and zero environment variable read permissions.
 */
function readOnlyScopes(provider: OAuthProviderId): string[] {
  switch (provider) {
    case "cloudflare_dns":
      return ["zone.read", "dns.read"];
    case "railway":
      return [
        "openid",
        "email",
        "profile",
        "offline_access",
        "workspace:viewer",
        "project:viewer",
      ];
    case "sentry":
      return ["org:read", "project:read", "event:read"];
    case "posthog":
      return ["organization:read", "project:read", "query:read", "event_definition:read"];
    case "google_analytics":
      return ["https://www.googleapis.com/auth/analytics.readonly"];
    case "resend":
      // Resend OAuth 2.1 currently exposes `emails:send` and `full_access` only; Stepfield only issues GET reads.
      return ["full_access"];
    default:
      return [];
  }
}

export function buildGitHubInstallUrl(slug: string, state: string): string {
  const u = new URL(
    `https://github.com/apps/${encodeURIComponent(slug)}/installations/new`,
  );
  u.searchParams.set("state", state);
  return u.toString();
}

export function canUseGitHubUserOAuth(env: ProviderOAuthEnv): boolean {
  return Boolean(
    env.githubAppId &&
      env.githubAppSlug &&
      env.githubAppPrivateKey &&
      env.githubAppClientId &&
      env.githubAppClientSecret,
  );
}

export interface GitHubUserInstallation {
  installationId: string;
  accountId: string;
  accountLogin: string;
  accountType: "User" | "Organization";
}

export async function exchangeGitHubUserToken(
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ accessToken: string }> {
  const res = await providerFetch(fetchImpl, "https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
    }).toString(),
  });
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !json.access_token) {
    throw new Error(
      json.error_description ??
        json.error ??
        `GitHub user authorization failed (${res.status}).`,
    );
  }
  return { accessToken: json.access_token };
}

export async function listGitHubUserInstallations(
  userAccessToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GitHubUserInstallation[]> {
  const res = await providerFetch(
    fetchImpl,
    "https://api.github.com/user/installations?per_page=100",
    {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${userAccessToken}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "stepfield-control-plane/1.0",
      },
    },
  );
  if (!res.ok) {
    throw new Error(`Could not list GitHub App installations (${res.status}).`);
  }
  const data = (await res.json()) as {
    installations?: Array<{
      id?: number;
      account?: { id?: number; login?: string; type?: string };
    }>;
  };
  const out: GitHubUserInstallation[] = [];
  for (const inst of data.installations ?? []) {
    if (!inst.id || !inst.account?.id || !inst.account.login) continue;
    out.push({
      installationId: String(inst.id),
      accountId: String(inst.account.id),
      accountLogin: inst.account.login,
      accountType: inst.account.type === "Organization" ? "Organization" : "User",
    });
  }
  return out;
}

export function buildAuthorizeUrl(args: {
  provider: OAuthProviderId;
  env: ProviderOAuthEnv;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  regionUrl?: string;
  intent?: "default" | "install";
}): string {
  const { provider, env, redirectUri, state, codeChallenge, regionUrl, intent } = args;
  const scopes = readOnlyScopes(provider);

  switch (provider) {
    case "github": {
      if (!env.githubAppSlug) throw new Error("GITHUB_APP_SLUG is not configured.");
      // Prefer GitHub App user authorization when client credentials are configured so
      // existing installations always return a callback with `state` instead of stranding
      // users on GitHub's "Updated" configuration screen.
      if (intent !== "install" && canUseGitHubUserOAuth(env)) {
        const u = new URL("https://github.com/login/oauth/authorize");
        u.searchParams.set("client_id", env.githubAppClientId!);
        u.searchParams.set("redirect_uri", redirectUri);
        u.searchParams.set("state", state);
        return u.toString();
      }
      return buildGitHubInstallUrl(env.githubAppSlug, state);
    }
    case "vercel": {
      if (!env.vercelIntegrationSlug) {
        throw new Error("VERCEL_INTEGRATION_SLUG is not configured.");
      }
      const u = new URL(
        `https://vercel.com/integrations/${encodeURIComponent(env.vercelIntegrationSlug)}/new`,
      );
      u.searchParams.set("state", state);
      return u.toString();
    }
    case "cloudflare_dns": {
      if (!env.cloudflareOauthClientId) {
        throw new Error("CLOUDFLARE_OAUTH_CLIENT_ID is not configured.");
      }
      const u = new URL("https://dash.cloudflare.com/oauth2/auth");
      u.searchParams.set("response_type", "code");
      u.searchParams.set("client_id", env.cloudflareOauthClientId);
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("scope", scopes.join(" "));
      u.searchParams.set("state", state);
      u.searchParams.set("code_challenge", codeChallenge);
      u.searchParams.set("code_challenge_method", "S256");
      return u.toString();
    }
    case "railway": {
      if (!env.railwayOauthClientId) {
        throw new Error("RAILWAY_OAUTH_CLIENT_ID is not configured.");
      }
      const u = new URL("https://backboard.railway.com/oauth/auth");
      u.searchParams.set("response_type", "code");
      u.searchParams.set("client_id", env.railwayOauthClientId);
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("scope", scopes.join(" "));
      u.searchParams.set("state", state);
      u.searchParams.set("prompt", "consent");
      u.searchParams.set("code_challenge", codeChallenge);
      u.searchParams.set("code_challenge_method", "S256");
      return u.toString();
    }
    case "netlify": {
      if (!env.netlifyOauthClientId) {
        throw new Error("NETLIFY_OAUTH_CLIENT_ID is not configured.");
      }
      const u = new URL("https://app.netlify.com/authorize");
      u.searchParams.set("client_id", env.netlifyOauthClientId);
      u.searchParams.set("response_type", "code");
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("state", state);
      return u.toString();
    }
    case "supabase": {
      if (!env.supabaseOauthClientId) {
        throw new Error("SUPABASE_OAUTH_CLIENT_ID is not configured.");
      }
      const u = new URL("https://api.supabase.com/v1/oauth/authorize");
      u.searchParams.set("client_id", env.supabaseOauthClientId);
      u.searchParams.set("response_type", "code");
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("state", state);
      u.searchParams.set("code_challenge", codeChallenge);
      u.searchParams.set("code_challenge_method", "S256");
      return u.toString();
    }
    case "sentry": {
      if (!env.sentryOauthClientId) {
        throw new Error("SENTRY_OAUTH_CLIENT_ID is not configured.");
      }
      const base = normalizeBaseUrl(regionUrl ?? env.sentryOauthBaseUrl, "https://sentry.io");
      const u = new URL(`${base}/oauth/authorize/`);
      u.searchParams.set("client_id", env.sentryOauthClientId);
      u.searchParams.set("response_type", "code");
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("scope", scopes.join(" "));
      u.searchParams.set("state", state);
      u.searchParams.set("code_challenge", codeChallenge);
      u.searchParams.set("code_challenge_method", "S256");
      return u.toString();
    }
    case "posthog": {
      if (!env.posthogOauthClientId) {
        throw new Error("POSTHOG_OAUTH_CLIENT_ID is not configured.");
      }
      const base = normalizeBaseUrl(
        regionUrl ?? env.posthogOauthBaseUrl,
        "https://oauth.posthog.com",
      );
      const u = new URL(`${base}/oauth/authorize/`);
      u.searchParams.set("client_id", env.posthogOauthClientId);
      u.searchParams.set("response_type", "code");
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("scope", scopes.join(" "));
      u.searchParams.set("state", state);
      u.searchParams.set("code_challenge", codeChallenge);
      u.searchParams.set("code_challenge_method", "S256");
      return u.toString();
    }
    case "google_analytics": {
      if (!env.googleAnalyticsOauthClientId) {
        throw new Error("GOOGLE_ANALYTICS_OAUTH_CLIENT_ID is not configured.");
      }
      const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      u.searchParams.set("client_id", env.googleAnalyticsOauthClientId);
      u.searchParams.set("response_type", "code");
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("scope", scopes.join(" "));
      u.searchParams.set("access_type", "offline");
      u.searchParams.set("prompt", "consent");
      u.searchParams.set("state", state);
      u.searchParams.set("code_challenge", codeChallenge);
      u.searchParams.set("code_challenge_method", "S256");
      return u.toString();
    }
    case "resend": {
      if (!env.resendOauthClientId) {
        throw new Error("RESEND_OAUTH_CLIENT_ID is not configured.");
      }
      const u = new URL("https://api.resend.com/oauth/authorize");
      u.searchParams.set("client_id", env.resendOauthClientId);
      u.searchParams.set("response_type", "code");
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("scope", scopes.join(" "));
      u.searchParams.set("state", state);
      u.searchParams.set("code_challenge", codeChallenge);
      u.searchParams.set("code_challenge_method", "S256");
      return u.toString();
    }
  }
}

interface TokenResponseJson {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  team_id?: string | null;
  installation_id?: string;
  user_id?: string;
  error?: string;
  error_description?: string;
  host?: string;
}

async function postFormToken(
  fetchImpl: typeof fetch,
  url: string,
  params: Record<string, string>,
  extraHeaders?: Record<string, string>,
): Promise<TokenResponseJson> {
  const body = new URLSearchParams(params);
  const res = await providerFetch(fetchImpl, url, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
      ...extraHeaders,
    },
    body: body.toString(),
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponseJson;
  if (!res.ok || !json.access_token) {
    throw new Error(
      json.error_description ??
        json.error ??
        `OAuth token exchange failed (${res.status}).`,
    );
  }
  return json;
}

async function postJsonToken(
  fetchImpl: typeof fetch,
  url: string,
  payload: Record<string, string>,
): Promise<TokenResponseJson> {
  const res = await providerFetch(fetchImpl, url, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponseJson;
  if (!res.ok || !json.access_token) {
    throw new Error(
      json.error_description ??
        json.error ??
        `OAuth token exchange failed (${res.status}).`,
    );
  }
  return json;
}

function basicAuthHeader(clientId: string, clientSecret: string): Record<string, string> {
  return {
    Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64")}`,
  };
}

export async function exchangeOAuthCode(args: {
  provider: OAuthProviderId;
  env: ProviderOAuthEnv;
  callback: OAuthCallbackInput;
  fetchImpl?: typeof fetch;
}): Promise<OAuthExchangeResult> {
  const { provider, env, callback, fetchImpl = fetch } = args;
  const fallbackScopes = readOnlyScopes(provider);

  switch (provider) {
    case "github": {
      if (!env.githubAppId || !env.githubAppPrivateKey) {
        throw new Error("GitHub App credentials are not configured.");
      }
      if (!callback.installationId) {
        throw new Error("GitHub did not return an installation_id.");
      }
      const exchanged = await exchangeGitHubInstallationToken(
        env.githubAppId,
        env.githubAppPrivateKey,
        callback.installationId,
        fetchImpl,
      );
      const legacyIds = [callback.installationId];
      if (exchanged.accountId) legacyIds.push(exchanged.accountId);
      if (exchanged.accountLogin) legacyIds.push(exchanged.accountLogin);
      return {
        credentials: {
          token: exchanged.token,
          installationId: callback.installationId,
          expiresAt: exchanged.expiresAt,
          authMethod: "github_app",
          webhookSecret: env.githubAppWebhookSecret || undefined,
        },
        externalAccountId: exchanged.accountId
          ? `gh:acct:${exchanged.accountId}`
          : `gh:install:${callback.installationId}`,
        legacyExternalAccountIds: legacyIds,
        displayNameHint: exchanged.accountLogin
          ? `GitHub (${exchanged.accountLogin})`
          : `GitHub App #${callback.installationId}`,
        scopes: Object.entries(exchanged.permissions).map(([k, v]) => `${k}:${v}`),
      };
    }

    case "vercel": {
      if (!env.vercelOauthClientId || !env.vercelOauthClientSecret) {
        throw new Error("Vercel OAuth credentials are not configured.");
      }
      if (!callback.code) throw new Error("Missing Vercel authorization code.");
      const json = await postFormToken(
        fetchImpl,
        "https://api.vercel.com/v2/oauth/access_token",
        {
          client_id: env.vercelOauthClientId,
          client_secret: env.vercelOauthClientSecret,
          code: callback.code,
          redirect_uri: callback.redirectUri,
        },
      );
      return {
        credentials: {
          token: json.access_token!,
          teamId: json.team_id ?? undefined,
          installationId: json.installation_id ?? undefined,
          refreshToken: json.refresh_token,
          expiresAt: expiresAtIso(json.expires_in),
          authMethod: "oauth",
        },
        // Prefer immutable team_id or user_id over reinstall-scoped installation_id
        // so OAuth reconnects and Vercel access tokens map to the same canonical account.
        externalAccountId: json.team_id ?? json.user_id ?? json.installation_id,
        legacyExternalAccountIds: json.installation_id ? [json.installation_id] : undefined,
        displayNameHint: json.team_id ? "Vercel Team" : "Vercel",
        scopes: parseScopes(json.scope, fallbackScopes),
      };
    }

    case "cloudflare_dns": {
      if (!env.cloudflareOauthClientId || !env.cloudflareOauthClientSecret) {
        throw new Error("Cloudflare OAuth credentials are not configured.");
      }
      if (!callback.code) throw new Error("Missing Cloudflare authorization code.");
      const json = await postFormToken(fetchImpl, "https://dash.cloudflare.com/oauth2/token", {
        grant_type: "authorization_code",
        client_id: env.cloudflareOauthClientId,
        client_secret: env.cloudflareOauthClientSecret,
        code: callback.code,
        redirect_uri: callback.redirectUri,
        ...(callback.codeVerifier ? { code_verifier: callback.codeVerifier } : {}),
      });
      return {
        credentials: {
          token: json.access_token!,
          refreshToken: json.refresh_token,
          expiresAt: expiresAtIso(json.expires_in),
          authMethod: "oauth",
          oauthScope: json.scope,
        },
        displayNameHint: "Cloudflare DNS (OAuth)",
        scopes: parseScopes(json.scope, fallbackScopes),
      };
    }

    case "railway": {
      if (!env.railwayOauthClientId || !env.railwayOauthClientSecret) {
        throw new Error("Railway OAuth credentials are not configured.");
      }
      if (!callback.code) throw new Error("Missing Railway authorization code.");
      const json = await postFormToken(
        fetchImpl,
        "https://backboard.railway.com/oauth/token",
        {
          grant_type: "authorization_code",
          code: callback.code,
          redirect_uri: callback.redirectUri,
          ...(callback.codeVerifier ? { code_verifier: callback.codeVerifier } : {}),
        },
        basicAuthHeader(env.railwayOauthClientId, env.railwayOauthClientSecret),
      );
      return {
        credentials: {
          token: json.access_token!,
          refreshToken: json.refresh_token,
          expiresAt: expiresAtIso(json.expires_in),
          authMethod: "oauth",
          oauthScope: json.scope,
        },
        displayNameHint: "Railway (OAuth)",
        scopes: parseScopes(json.scope, fallbackScopes),
      };
    }

    case "netlify": {
      if (!env.netlifyOauthClientId || !env.netlifyOauthClientSecret) {
        throw new Error("Netlify OAuth credentials are not configured.");
      }
      if (!callback.code) throw new Error("Missing Netlify authorization code.");
      const json = await postFormToken(fetchImpl, "https://api.netlify.com/oauth/token", {
        grant_type: "authorization_code",
        client_id: env.netlifyOauthClientId,
        client_secret: env.netlifyOauthClientSecret,
        code: callback.code,
        redirect_uri: callback.redirectUri,
      });
      return {
        credentials: {
          token: json.access_token!,
          refreshToken: json.refresh_token,
          expiresAt: expiresAtIso(json.expires_in),
          authMethod: "oauth",
        },
        displayNameHint: "Netlify (OAuth)",
        scopes: parseScopes(json.scope, fallbackScopes),
      };
    }

    case "supabase": {
      if (!env.supabaseOauthClientId || !env.supabaseOauthClientSecret) {
        throw new Error("Supabase OAuth credentials are not configured.");
      }
      if (!callback.code) throw new Error("Missing Supabase authorization code.");
      const json = await postFormToken(fetchImpl, "https://api.supabase.com/v1/oauth/token", {
        grant_type: "authorization_code",
        client_id: env.supabaseOauthClientId,
        client_secret: env.supabaseOauthClientSecret,
        code: callback.code,
        redirect_uri: callback.redirectUri,
        ...(callback.codeVerifier ? { code_verifier: callback.codeVerifier } : {}),
      });
      return {
        credentials: {
          token: json.access_token!,
          refreshToken: json.refresh_token,
          expiresAt: expiresAtIso(json.expires_in),
          authMethod: "oauth",
          oauthScope: json.scope,
        },
        displayNameHint: "Supabase (OAuth)",
        scopes: parseScopes(json.scope, fallbackScopes),
      };
    }

    case "sentry": {
      if (!env.sentryOauthClientId || !env.sentryOauthClientSecret) {
        throw new Error("Sentry OAuth credentials are not configured.");
      }
      if (!callback.code) throw new Error("Missing Sentry authorization code.");
      const base = normalizeBaseUrl(
        callback.regionUrl ?? env.sentryOauthBaseUrl,
        "https://sentry.io",
      );
      const json = await postJsonToken(fetchImpl, `${base}/oauth/token/`, {
        grant_type: "authorization_code",
        code: callback.code,
        client_id: env.sentryOauthClientId,
        client_secret: env.sentryOauthClientSecret,
        redirect_uri: callback.redirectUri,
        ...(callback.codeVerifier ? { code_verifier: callback.codeVerifier } : {}),
      });
      return {
        credentials: {
          token: json.access_token!,
          refreshToken: json.refresh_token,
          expiresAt: expiresAtIso(json.expires_in),
          regionUrl: base,
          authMethod: "oauth",
          oauthScope: json.scope,
        },
        displayNameHint: "Sentry (OAuth)",
        scopes: parseScopes(json.scope, fallbackScopes),
      };
    }

    case "posthog": {
      if (!env.posthogOauthClientId) {
        throw new Error("PostHog OAuth client ID is not configured.");
      }
      if (!callback.code) throw new Error("Missing PostHog authorization code.");
      const base = normalizeBaseUrl(
        callback.regionUrl ?? env.posthogOauthBaseUrl,
        "https://oauth.posthog.com",
      );
      const json = await postFormToken(fetchImpl, `${base}/oauth/token/`, {
        grant_type: "authorization_code",
        client_id: env.posthogOauthClientId,
        ...(env.posthogOauthClientSecret ? { client_secret: env.posthogOauthClientSecret } : {}),
        code: callback.code,
        redirect_uri: callback.redirectUri,
        ...(callback.codeVerifier ? { code_verifier: callback.codeVerifier } : {}),
      });
      return {
        credentials: {
          token: json.access_token!,
          refreshToken: json.refresh_token,
          expiresAt: expiresAtIso(json.expires_in),
          regionUrl: normalizeBaseUrl(json.host ?? callback.regionUrl, "https://us.posthog.com"),
          authMethod: "oauth",
          oauthScope: json.scope,
        },
        displayNameHint: "PostHog (OAuth)",
        scopes: parseScopes(json.scope, fallbackScopes),
      };
    }

    case "google_analytics": {
      if (!env.googleAnalyticsOauthClientId || !env.googleAnalyticsOauthClientSecret) {
        throw new Error("Google Analytics OAuth credentials are not configured.");
      }
      if (!callback.code) throw new Error("Missing Google authorization code.");
      const json = await postFormToken(fetchImpl, "https://oauth2.googleapis.com/token", {
        grant_type: "authorization_code",
        client_id: env.googleAnalyticsOauthClientId,
        client_secret: env.googleAnalyticsOauthClientSecret,
        code: callback.code,
        redirect_uri: callback.redirectUri,
        ...(callback.codeVerifier ? { code_verifier: callback.codeVerifier } : {}),
      });
      return {
        credentials: {
          token: json.access_token!,
          refreshToken: json.refresh_token,
          expiresAt: expiresAtIso(json.expires_in),
          authMethod: "oauth",
          oauthScope: json.scope,
        },
        displayNameHint: "Google Analytics (OAuth)",
        scopes: parseScopes(json.scope, fallbackScopes),
      };
    }

    case "resend": {
      if (!env.resendOauthClientId) {
        throw new Error("Resend OAuth client ID is not configured.");
      }
      if (!callback.code) throw new Error("Missing Resend authorization code.");
      const json = await postFormToken(fetchImpl, "https://api.resend.com/oauth/token", {
        grant_type: "authorization_code",
        client_id: env.resendOauthClientId,
        ...(env.resendOauthClientSecret ? { client_secret: env.resendOauthClientSecret } : {}),
        code: callback.code,
        redirect_uri: callback.redirectUri,
        ...(callback.codeVerifier ? { code_verifier: callback.codeVerifier } : {}),
      });
      return {
        credentials: {
          token: json.access_token!,
          refreshToken: json.refresh_token,
          expiresAt: expiresAtIso(json.expires_in),
          authMethod: "oauth",
          oauthScope: json.scope,
        },
        displayNameHint: "Resend (OAuth)",
        scopes: parseScopes(json.scope, fallbackScopes),
      };
    }
  }
}

export async function refreshOAuthCredentials(args: {
  provider: OAuthProviderId;
  env: ProviderOAuthEnv;
  creds: ConnectorCredentials;
  fetchImpl?: typeof fetch;
}): Promise<ConnectorCredentials | null> {
  const { provider, env, creds, fetchImpl = fetch } = args;

  if (provider === "github" && creds.authMethod === "github_app" && creds.installationId) {
    if (!env.githubAppId || !env.githubAppPrivateKey) return null;
    const exchanged = await exchangeGitHubInstallationToken(
      env.githubAppId,
      env.githubAppPrivateKey,
      creds.installationId,
      fetchImpl,
    );
    return {
      ...creds,
      token: exchanged.token,
      expiresAt: exchanged.expiresAt,
    };
  }

  if (provider === "vercel" && creds.authMethod === "oauth") {
    if (!env.vercelOauthClientId || !env.vercelOauthClientSecret) return null;
    let json: TokenResponseJson | null = null;
    if (creds.refreshToken) {
      try {
        json = await postFormToken(
          fetchImpl,
          "https://api.vercel.com/v2/oauth/access_token",
          {
            grant_type: "refresh_token",
            client_id: env.vercelOauthClientId,
            client_secret: env.vercelOauthClientSecret,
            refresh_token: creds.refreshToken,
          },
        );
      } catch {
        json = null;
      }
    }
    if (!json && creds.installationId) {
      json = await postFormToken(
        fetchImpl,
        "https://api.vercel.com/v2/oauth/access_token",
        {
          grant_type: "client_credentials",
          installation_id: creds.installationId,
        },
        basicAuthHeader(env.vercelOauthClientId, env.vercelOauthClientSecret),
      );
    }
    if (!json?.access_token) return null;
    return {
      ...creds,
      token: json.access_token,
      refreshToken: json.refresh_token ?? creds.refreshToken,
      teamId: json.team_id ?? creds.teamId,
      installationId: json.installation_id ?? creds.installationId,
      expiresAt: expiresAtIso(json.expires_in) ?? creds.expiresAt,
    };
  }

  if (!creds.refreshToken) return null;

  let json: TokenResponseJson;
  switch (provider) {
    case "cloudflare_dns":
      if (!env.cloudflareOauthClientId || !env.cloudflareOauthClientSecret) return null;
      json = await postFormToken(fetchImpl, "https://dash.cloudflare.com/oauth2/token", {
        grant_type: "refresh_token",
        client_id: env.cloudflareOauthClientId,
        client_secret: env.cloudflareOauthClientSecret,
        refresh_token: creds.refreshToken,
      });
      break;
    case "railway":
      if (!env.railwayOauthClientId || !env.railwayOauthClientSecret) return null;
      json = await postFormToken(
        fetchImpl,
        "https://backboard.railway.com/oauth/token",
        {
          grant_type: "refresh_token",
          refresh_token: creds.refreshToken,
        },
        basicAuthHeader(env.railwayOauthClientId, env.railwayOauthClientSecret),
      );
      break;
    case "supabase":
      if (!env.supabaseOauthClientId || !env.supabaseOauthClientSecret) return null;
      json = await postFormToken(fetchImpl, "https://api.supabase.com/v1/oauth/token", {
        grant_type: "refresh_token",
        client_id: env.supabaseOauthClientId,
        client_secret: env.supabaseOauthClientSecret,
        refresh_token: creds.refreshToken,
      });
      break;
    case "sentry": {
      if (!env.sentryOauthClientId || !env.sentryOauthClientSecret) return null;
      const base = normalizeBaseUrl(
        creds.regionUrl ?? env.sentryOauthBaseUrl,
        "https://sentry.io",
      );
      json = await postJsonToken(fetchImpl, `${base}/oauth/token/`, {
        grant_type: "refresh_token",
        client_id: env.sentryOauthClientId,
        client_secret: env.sentryOauthClientSecret,
        refresh_token: creds.refreshToken,
      });
      break;
    }
    case "posthog": {
      if (!env.posthogOauthClientId) return null;
      const base = normalizeBaseUrl(env.posthogOauthBaseUrl, "https://oauth.posthog.com");
      json = await postFormToken(fetchImpl, `${base}/oauth/token/`, {
        grant_type: "refresh_token",
        client_id: env.posthogOauthClientId,
        ...(env.posthogOauthClientSecret ? { client_secret: env.posthogOauthClientSecret } : {}),
        refresh_token: creds.refreshToken,
      });
      break;
    }
    case "google_analytics":
      if (!env.googleAnalyticsOauthClientId || !env.googleAnalyticsOauthClientSecret) return null;
      json = await postFormToken(fetchImpl, "https://oauth2.googleapis.com/token", {
        grant_type: "refresh_token",
        client_id: env.googleAnalyticsOauthClientId,
        client_secret: env.googleAnalyticsOauthClientSecret,
        refresh_token: creds.refreshToken,
      });
      break;
    case "resend":
      if (!env.resendOauthClientId) return null;
      json = await postFormToken(fetchImpl, "https://api.resend.com/oauth/token", {
        grant_type: "refresh_token",
        client_id: env.resendOauthClientId,
        ...(env.resendOauthClientSecret ? { client_secret: env.resendOauthClientSecret } : {}),
        refresh_token: creds.refreshToken,
      });
      break;
    default:
      return null;
  }

  return {
    ...creds,
    token: json.access_token!,
    refreshToken: json.refresh_token ?? creds.refreshToken,
    expiresAt: expiresAtIso(json.expires_in) ?? creds.expiresAt,
  };
}

/**
 * Best-effort RFC 7009 token revocation on connection deletion.
 * Never throws so local vault removal always succeeds.
 */
export async function revokeOAuthCredentials(args: {
  provider: ProviderId;
  env: ProviderOAuthEnv;
  creds: ConnectorCredentials;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const { provider, env, creds, fetchImpl = fetch } = args;
  if (creds.authMethod !== "oauth") return;
  try {
    if (provider === "cloudflare_dns" && env.cloudflareOauthClientId) {
      await providerFetch(fetchImpl, "https://dash.cloudflare.com/oauth2/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token: creds.refreshToken ?? creds.token,
          client_id: env.cloudflareOauthClientId,
          ...(env.cloudflareOauthClientSecret
            ? { client_secret: env.cloudflareOauthClientSecret }
            : {}),
        }).toString(),
      });
    } else if (provider === "google_analytics") {
      await providerFetch(fetchImpl, "https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token: creds.refreshToken ?? creds.token,
        }).toString(),
      });
    } else if (provider === "resend" && env.resendOauthClientId) {
      await providerFetch(fetchImpl, "https://api.resend.com/oauth/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token: creds.refreshToken ?? creds.token,
          token_type_hint: creds.refreshToken ? "refresh_token" : "access_token",
          client_id: env.resendOauthClientId,
          ...(env.resendOauthClientSecret
            ? { client_secret: env.resendOauthClientSecret }
            : {}),
        }).toString(),
      });
    }
  } catch {
    // Best-effort revocation must never block user-requested vault deletion.
  }
}
