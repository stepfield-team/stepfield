import { randomUUID } from "node:crypto";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import {
  CONNECT_MANIFESTS,
  getConnector,
  listGitHubRepos,
  PROVIDER_CATALOG,
} from "@stepfield/connectors";
import {
  buildAuthorizeUrl,
  buildGitHubInstallUrl,
  exchangeGitHubInstallationToken,
  exchangeGitHubUserToken,
  exchangeOAuthCode,
  generateOAuthState,
  generatePkcePair,
  getOAuthConfiguredMap,
  isOAuthProviderConfigured,
  isOAuthProviderId,
  listGitHubUserInstallations,
  revokeOAuthCredentials,
  type OAuthExchangeResult,
  type OAuthProviderId,
} from "@stepfield/connectors/oauth";
import {
  CreateConnectionSchema,
  type AuthMethod,
  type GitHubInstallOption,
  type ProviderId,
} from "@stepfield/contracts";
import { isWithinLimit } from "@stepfield/contracts/billing";
import { buildVaultAad, encryptSecret } from "@stepfield/crypto";
import { organization, projects, providerConnections } from "@stepfield/db/schema";
import { and, count, desc, eq, inArray, sql } from "@stepfield/db/operators";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import {
  refreshLegacyDisplayNameIfNeeded,
  syncConnection,
} from "../jobs/processor";
import { getOrgPlanContext } from "../lib/billing";
import { getFreshCredentials, loadDecryptedCredentials } from "../lib/credentials";
import { listProjectServices } from "../lib/project-services";
import {
  completeOAuthAttempt,
  consumeGitHubSelection,
  consumeOAuthState,
  generateGitHubSelectionToken,
  generateOAuthAttemptId,
  getGitHubSelection,
  getOAuthAttempt,
  saveGitHubSelection,
  saveOAuthAttempt,
  saveOAuthState,
  type OAuthFlowMode,
} from "../lib/oauth-state";
import { assertSafePublicUrl } from "../lib/safe-url";
import { requireOrgAuth } from "../middleware/auth";

function inferAuthMethod(scopes: string[]): AuthMethod {
  if (scopes.includes("auth:github_app")) return "github_app";
  if (scopes.includes("auth:oauth")) return "oauth";
  return "token";
}

function toSummary(row: typeof providerConnections.$inferSelect) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    provider: row.provider as ProviderId,
    displayName: row.displayName,
    externalAccountId: row.externalAccountId,
    scopes: row.scopes.filter((s) => !s.startsWith("auth:")),
    authMethod: inferAuthMethod(row.scopes),
    kmsKeyVersion: row.kmsKeyVersion,
    status: row.status as "active" | "revoked" | "error",
    lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function oauthCallbackUrl(apiOrigin: string, provider: string): string {
  return `${apiOrigin.replace(/\/$/, "")}/api/v1/connections/oauth/${encodeURIComponent(provider)}/callback`;
}

function buildPopupResultRedirect(
  consoleOrigin: string,
  params: Record<string, string | undefined>,
): string {
  const safeBase = consoleOrigin.replace(/\/$/, "");
  const url = new URL(`${safeBase}/oauth/provider-callback`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") url.searchParams.set(k, v);
  }
  return url.toString();
}

function getProviderDisplayLabel(provider: ProviderId): string {
  return PROVIDER_CATALOG.find((p) => p.id === provider)?.name ?? provider;
}

function alreadyConnectedMessage(provider: ProviderId): string {
  const label = getProviderDisplayLabel(provider);
  return `This ${label} account is already linked to another Stepfield workspace. Disconnect it there or use a different account.`;
}

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = "code" in err ? String((err as { code?: unknown }).code ?? "") : "";
  const causeCode =
    "cause" in err && err.cause && typeof err.cause === "object" && "code" in err.cause
      ? String((err.cause as { code?: unknown }).code ?? "")
      : "";
  return code === "23505" || causeCode === "23505";
}

function buildCandidateAccountIds(
  provider: ProviderId,
  externalAccountId: string | null,
  legacyExternalAccountIds?: readonly string[],
): string[] {
  const set = new Set<string>();
  if (externalAccountId) {
    set.add(externalAccountId);
    if (provider === "github" && externalAccountId.startsWith("gh:acct:")) {
      const rawId = externalAccountId.slice("gh:acct:".length);
      if (rawId) set.add(rawId);
    }
  }
  for (const leg of legacyExternalAccountIds ?? []) {
    if (leg) set.add(leg);
  }
  return Array.from(set);
}

interface ExistingMatchResult {
  kind: "none" | "same_org" | "other_org";
  row?: typeof providerConnections.$inferSelect;
}

async function findExistingAccountLink(
  api: ApiServices,
  args: {
    provider: ProviderId;
    organizationId: string;
    candidateIds: string[];
    replaceConnectionId?: string;
  },
): Promise<ExistingMatchResult> {
  const { provider, organizationId, candidateIds, replaceConnectionId } = args;

  if (candidateIds.length > 0) {
    const matches = await api.db
      .select()
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.provider, provider),
          inArray(providerConnections.externalAccountId, candidateIds),
        ),
      );

    // Cross-tenant collision takes precedence — never allow linking an account already
    // owned by another Stepfield workspace.
    const otherOrgRow = matches.find((r) => r.organizationId !== organizationId);
    if (otherOrgRow) {
      return { kind: "other_org" };
    }
    const sameOrgRow = matches.find((r) => r.organizationId === organizationId);
    if (sameOrgRow) {
      return { kind: "same_org", row: sameOrgRow };
    }
  }

  if (replaceConnectionId) {
    const [target] = await api.db
      .select()
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.id, replaceConnectionId),
          eq(providerConnections.organizationId, organizationId),
          eq(providerConnections.provider, provider),
        ),
      )
      .limit(1);
    if (target) {
      return { kind: "same_org", row: target };
    }
  }

  return { kind: "none" };
}

function buildConsoleRedirect(
  consoleOrigin: string,
  orgSlug: string,
  returnTo: "connections" | "projects",
  params: Record<string, string>,
): string {
  const safeBase = consoleOrigin.replace(/\/$/, "");
  const safePath = returnTo === "projects" ? "projects" : "connections";
  const url = new URL(`${safeBase}/${encodeURIComponent(orgSlug)}/${safePath}`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

interface OAuthFinalizeContext {
  attemptId: string;
  provider: OAuthProviderId;
  organizationId: string;
  orgSlug: string;
  userId: string;
  returnTo: "connections" | "projects";
  mode: OAuthFlowMode;
  replaceConnectionId?: string;
}

async function emitOAuthError(
  api: ApiServices,
  ctx: OAuthFinalizeContext,
  errorCode: string,
  message: string,
): Promise<string> {
  await completeOAuthAttempt(api.redis, ctx.attemptId, {
    status: "error",
    errorCode,
    errorMessage: message,
  });
  api.events.publish(
    makeStreamEvent(ctx.organizationId, "connection.updated", {
      provider: ctx.provider,
      attemptId: ctx.attemptId,
      status: "error",
      errorCode,
    }),
  );
  if (ctx.mode === "popup") {
    return buildPopupResultRedirect(api.consoleOrigin, {
      attemptId: ctx.attemptId,
      provider: ctx.provider,
      status: "error",
      code: errorCode,
      message,
      orgSlug: ctx.orgSlug,
    });
  }
  return buildConsoleRedirect(api.consoleOrigin, ctx.orgSlug, ctx.returnTo, {
    oauth_error: message,
    oauth_code: errorCode,
  });
}

async function finalizeOAuthConnection(
  api: ApiServices,
  ctx: OAuthFinalizeContext,
  exchanged: OAuthExchangeResult,
  requestId: string,
): Promise<{ ok: boolean; redirectUrl: string; errorCode?: string; errorMessage?: string }> {
  const connector = getConnector(ctx.provider);
  const verify = await connector.verify(exchanged.credentials);
  if (!verify.ok) {
    const msg = verify.message ?? `Could not verify ${ctx.provider} connection.`;
    return {
      ok: false,
      errorCode: "provider_auth_failed",
      errorMessage: msg,
      redirectUrl: await emitOAuthError(api, ctx, "provider_auth_failed", msg),
    };
  }

  const externalAccountId =
    exchanged.externalAccountId ?? verify.externalAccountId ?? null;
  const candidateIds = buildCandidateAccountIds(
    ctx.provider,
    externalAccountId,
    exchanged.legacyExternalAccountIds,
  );
  const match = await findExistingAccountLink(api, {
    provider: ctx.provider,
    organizationId: ctx.organizationId,
    candidateIds,
    replaceConnectionId: ctx.replaceConnectionId,
  });

  if (match.kind === "other_org") {
    const msg = alreadyConnectedMessage(ctx.provider);
    return {
      ok: false,
      errorCode: "account_already_connected",
      errorMessage: msg,
      redirectUrl: await emitOAuthError(api, ctx, "account_already_connected", msg),
    };
  }

  const providerLabel = getProviderDisplayLabel(ctx.provider);
  const rawLabel = verify.accountLabel?.trim();
  const displayName = rawLabel
    ? rawLabel.toLowerCase().startsWith(providerLabel.toLowerCase())
      ? rawLabel
      : `${providerLabel} (${rawLabel})`
    : (exchanged.displayNameHint ?? providerLabel);
  const authTag =
    exchanged.credentials.authMethod === "github_app"
      ? "auth:github_app"
      : "auth:oauth";
  const scopes = Array.from(
    new Set([authTag, ...exchanged.scopes]),
  );

  const aad = buildVaultAad({
    organizationId: ctx.organizationId,
    provider: ctx.provider,
    externalAccountId,
  });
  const envelope = encryptSecret(
    JSON.stringify(exchanged.credentials),
    aad,
    api.kekRing!,
    api.kekVersion,
  );

  let connectionId: string;
  let outcomeAction: "created" | "updated";
  let auditAction: "connection.created" | "connection.reconnected";

  if (match.kind === "same_org" && match.row) {
    connectionId = match.row.id;
    outcomeAction = "updated";
    auditAction = "connection.reconnected";
    await api.db
      .update(providerConnections)
      .set({
        displayName,
        externalAccountId,
        scopes,
        encryptedPayload: envelope.encryptedPayload,
        wrappedDek: envelope.wrappedDek,
        kmsKeyVersion: envelope.kmsKeyVersion,
        status: "active",
        updatedAt: new Date(),
      })
      .where(eq(providerConnections.id, match.row.id));
  } else {
    const planCtx = await getOrgPlanContext(api.db, ctx.organizationId);
    const [connCountRow] = await api.db
      .select({ v: count() })
      .from(providerConnections)
      .where(eq(providerConnections.organizationId, ctx.organizationId));
    const currentConnCount = Number(connCountRow?.v ?? 0);

    if (!isWithinLimit(currentConnCount, planCtx.entitlements.maxConnectionsPerOrg)) {
      const msg = `${planCtx.entitlements.name} plan connection limit reached. Upgrade or disconnect an unused provider.`;
      return {
        ok: false,
        errorCode: "plan_limit_reached",
        errorMessage: msg,
        redirectUrl: await emitOAuthError(api, ctx, "plan_limit_reached", msg),
      };
    }

    connectionId = randomUUID();
    outcomeAction = "created";
    auditAction = "connection.created";
    try {
      await api.db.insert(providerConnections).values({
        id: connectionId,
        organizationId: ctx.organizationId,
        provider: ctx.provider,
        displayName,
        externalAccountId,
        scopes,
        encryptedPayload: envelope.encryptedPayload,
        wrappedDek: envelope.wrappedDek,
        kmsKeyVersion: envelope.kmsKeyVersion,
        status: "active",
        createdByUserId: ctx.userId,
      });
    } catch (insertErr) {
      if (isPgUniqueViolation(insertErr)) {
        const raceMatch = await findExistingAccountLink(api, {
          provider: ctx.provider,
          organizationId: ctx.organizationId,
          candidateIds,
        });
        if (raceMatch.kind === "other_org") {
          const msg = alreadyConnectedMessage(ctx.provider);
          return {
            ok: false,
            errorCode: "account_already_connected",
            errorMessage: msg,
            redirectUrl: await emitOAuthError(api, ctx, "account_already_connected", msg),
          };
        }
        if (raceMatch.kind === "same_org" && raceMatch.row) {
          connectionId = raceMatch.row.id;
          outcomeAction = "updated";
          auditAction = "connection.reconnected";
          await api.db
            .update(providerConnections)
            .set({
              displayName,
              externalAccountId,
              scopes,
              encryptedPayload: envelope.encryptedPayload,
              wrappedDek: envelope.wrappedDek,
              kmsKeyVersion: envelope.kmsKeyVersion,
              status: "active",
              updatedAt: new Date(),
            })
            .where(eq(providerConnections.id, raceMatch.row.id));
        } else {
          throw insertErr;
        }
      } else {
        throw insertErr;
      }
    }
  }

  await recordAuditEvent(api.db, {
    organizationId: ctx.organizationId,
    actorUserId: ctx.userId,
    actorType: "user",
    actorId: ctx.userId,
    action: auditAction,
    resourceType: "provider_connection",
    resourceId: connectionId,
    requestId,
    metadata: {
      provider: ctx.provider,
      displayName,
      externalAccountId,
      authMethod: exchanged.credentials.authMethod ?? "oauth",
      outcome: outcomeAction,
    },
  });

  api.posthog.capture({
    distinctId: ctx.userId,
    event: outcomeAction === "updated" ? "provider_reconnected" : "provider_connected",
    organizationId: ctx.organizationId,
    properties: {
      provider: ctx.provider,
      auth_method: exchanged.credentials.authMethod ?? "oauth",
      connection_id: connectionId,
    },
  });

  await completeOAuthAttempt(api.redis, ctx.attemptId, {
    status: "success",
    action: outcomeAction,
    connectionId,
    displayName,
  });

  api.events.publish(
    makeStreamEvent(ctx.organizationId, "connection.updated", {
      provider: ctx.provider,
      connectionId,
      attemptId: ctx.attemptId,
      status: "success",
      action: outcomeAction,
    }),
  );

  void syncConnection(api, ctx.organizationId, connectionId);

  const redirectUrl =
    ctx.mode === "popup"
      ? buildPopupResultRedirect(api.consoleOrigin, {
          attemptId: ctx.attemptId,
          provider: ctx.provider,
          status: "success",
          action: outcomeAction,
          connectionId,
          name: displayName,
          orgSlug: ctx.orgSlug,
        })
      : buildConsoleRedirect(api.consoleOrigin, ctx.orgSlug, ctx.returnTo, {
          connected: ctx.provider,
          action: outcomeAction,
          name: displayName,
        });

  return { ok: true, redirectUrl };
}

async function exchangeGitHubInstallationResult(
  api: ApiServices,
  installationId: string,
): Promise<OAuthExchangeResult> {
  if (!api.oauthEnv.githubAppId || !api.oauthEnv.githubAppPrivateKey) {
    throw new Error("GitHub App credentials are not configured.");
  }
  const exchanged = await exchangeGitHubInstallationToken(
    api.oauthEnv.githubAppId,
    api.oauthEnv.githubAppPrivateKey,
    installationId,
  );
  const legacyIds = [installationId];
  if (exchanged.accountId) legacyIds.push(exchanged.accountId);
  if (exchanged.accountLogin) legacyIds.push(exchanged.accountLogin);
  return {
    credentials: {
      token: exchanged.token,
      installationId,
      expiresAt: exchanged.expiresAt,
      authMethod: "github_app",
      webhookSecret: api.oauthEnv.githubAppWebhookSecret || undefined,
    },
    externalAccountId: exchanged.accountId
      ? `gh:acct:${exchanged.accountId}`
      : `gh:install:${installationId}`,
    legacyExternalAccountIds: legacyIds,
    displayNameHint: exchanged.accountLogin
      ? `GitHub (${exchanged.accountLogin})`
      : `GitHub App #${installationId}`,
    scopes: Object.entries(exchanged.permissions).map(([k, v]) => `${k}:${v}`),
  };
}

export function createConnectionsRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

  router.get("/catalog", requireOrgAuth(api, { connection: ["read"] }), (c) => {
    return c.json({ items: PROVIDER_CATALOG, manifests: CONNECT_MANIFESTS });
  });

  router.get("/oauth-status", requireOrgAuth(api, { connection: ["read"] }), (c) => {
    return c.json({
      configured: getOAuthConfiguredMap(api.oauthEnv),
      redirectBase: `${api.apiOrigin.replace(/\/$/, "")}/api/v1/connections/oauth`,
    });
  });

  /**
   * Starts an OAuth 2.0 / PKCE or GitHub App installation flow.
   * Returns `{ authorizeUrl, provider, attemptId }` for popup or redirect orchestration.
   * Quota is checked on callback ONLY when inserting a brand-new connection so existing
   * workspaces at their plan limit can still reconnect or refresh credentials.
   */
  router.get(
    "/oauth/:provider/start",
    requireOrgAuth(api, { connection: ["create"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const rawProvider = c.req.param("provider");

      if (!isOAuthProviderId(rawProvider)) {
        return c.json(
          {
            error: {
              code: "oauth_unsupported",
              message: `Provider "${rawProvider}" connects with an API token rather than OAuth.`,
              requestId,
            },
          },
          400,
        );
      }

      if (!api.kekRing) {
        return c.json(
          {
            error: {
              code: "vault_unconfigured",
              message: "Server encryption key (STEPFIELD_KEK_BASE64) is not configured.",
              requestId,
            },
          },
          503,
        );
      }

      if (!isOAuthProviderConfigured(rawProvider, api.oauthEnv)) {
        return c.json(
          {
            error: {
              code: "oauth_unconfigured",
              message: `OAuth credentials for ${rawProvider} are not configured on the API server yet.`,
              requestId,
            },
          },
          503,
        );
      }

      const [orgRow] = await api.db
        .select({ slug: organization.slug })
        .from(organization)
        .where(eq(organization.id, actor.organizationId))
        .limit(1);

      if (!orgRow?.slug) {
        return c.json(
          {
            error: { code: "org_not_found", message: "Active organization not found.", requestId },
          },
          404,
        );
      }

      const returnTo = c.req.query("returnTo") === "projects" ? "projects" : "connections";
      const mode: OAuthFlowMode = c.req.query("mode") === "popup" ? "popup" : "redirect";
      const intent = c.req.query("intent") === "install" ? "install" : "default";
      const replaceConnectionId = c.req.query("replaceConnectionId")?.trim() || undefined;
      const regionUrlRaw = c.req.query("regionUrl")?.trim();
      let regionUrl: string | undefined;
      if (regionUrlRaw) {
        try {
          const safe = await assertSafePublicUrl(regionUrlRaw, {
            requireHttps: true,
            allowIpLiterals: false,
          });
          regionUrl = `${safe.url.origin}${safe.url.pathname}`.replace(/\/+$/, "");
        } catch (err) {
          return c.json(
            {
              error: {
                code: "invalid_region_url",
                message:
                  err instanceof Error
                    ? err.message
                    : "Region URL must be a publicly reachable HTTPS host.",
                requestId,
              },
            },
            400,
          );
        }
      }

      const state = generateOAuthState();
      const attemptId = generateOAuthAttemptId();
      const pkce = generatePkcePair();
      const nowIso = new Date().toISOString();

      await Promise.all([
        saveOAuthState(api.redis, state, {
          attemptId,
          provider: rawProvider,
          organizationId: actor.organizationId,
          orgSlug: orgRow.slug,
          userId: actor.userId ?? actor.actorId,
          codeVerifier: pkce.codeVerifier,
          returnTo,
          mode,
          regionUrl,
          replaceConnectionId,
          createdAt: nowIso,
        }),
        saveOAuthAttempt(api.redis, {
          attemptId,
          provider: rawProvider,
          organizationId: actor.organizationId,
          orgSlug: orgRow.slug,
          userId: actor.userId ?? actor.actorId,
          mode,
          status: "pending",
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
      ]);

      const authorizeUrl = buildAuthorizeUrl({
        provider: rawProvider,
        env: api.oauthEnv,
        redirectUri: oauthCallbackUrl(api.apiOrigin, rawProvider),
        state,
        codeChallenge: pkce.codeChallenge,
        regionUrl,
        intent,
      });

      if (c.req.query("redirect") === "1") {
        return c.redirect(authorizeUrl, 302);
      }

      return c.json({ authorizeUrl, provider: rawProvider, attemptId });
    },
  );

  /**
   * Server-authoritative polling endpoint for popup OAuth flows (handles COOP headers
   * or extensions that sever window.opener / BroadcastChannel). Never returns secrets.
   */
  router.get(
    "/oauth/attempts/:attemptId",
    requireOrgAuth(api, { connection: ["read"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const attemptId = c.req.param("attemptId");

      const record = await getOAuthAttempt(api.redis, attemptId);
      if (
        !record ||
        record.organizationId !== actor.organizationId ||
        (actor.userId && record.userId !== actor.userId)
      ) {
        return c.json(
          { error: { code: "attempt_not_found", message: "OAuth attempt not found.", requestId } },
          404,
        );
      }

      return c.json({
        attemptId: record.attemptId,
        provider: record.provider,
        status: record.status,
        action: record.action,
        connectionId: record.connectionId,
        displayName: record.displayName,
        errorCode: record.errorCode,
        errorMessage: record.errorMessage,
        updatedAt: record.updatedAt,
      });
    },
  );

  /**
   * Public read-only listing for a short-lived GitHub App installation picker token.
   * Never reveals other workspace IDs/names and never returns GitHub tokens.
   */
  router.get("/oauth/github/select", async (c) => {
    const requestId = c.get("requestId");
    const token = c.req.query("token") ?? "";
    const selection = await getGitHubSelection(api.redis, token);
    if (!selection) {
      return c.json(
        {
          error: {
            code: "selection_expired",
            message: "GitHub selection session expired. Close this window and try again.",
            requestId,
          },
        },
        404,
      );
    }
    return c.json({
      provider: "github",
      attemptId: selection.attemptId,
      options: selection.installations,
    });
  });

  /**
   * Completes a multi-account GitHub App selection using a single-use Redis token.
   * Only allows installation IDs verified directly from GitHub during the OAuth callback.
   */
  router.post("/oauth/github/select", async (c) => {
    const requestId = c.get("requestId");
    const body = (await c.req.json().catch(() => null)) as
      | { token?: string; installationId?: string; action?: "install_new" }
      | null;
    const token = body?.token?.trim() ?? "";
    const selection = await consumeGitHubSelection(api.redis, token);
    if (!selection) {
      return c.json(
        {
          error: {
            code: "selection_expired",
            message: "GitHub selection session expired. Close this window and try again.",
            requestId,
          },
        },
        404,
      );
    }

    if (body?.action === "install_new") {
      if (!api.oauthEnv.githubAppSlug) {
        return c.json(
          { error: { code: "oauth_unconfigured", message: "GitHub App slug missing.", requestId } },
          503,
        );
      }
      const freshState = generateOAuthState();
      const pkce = generatePkcePair();
      await saveOAuthState(api.redis, freshState, {
        attemptId: selection.attemptId,
        provider: "github",
        organizationId: selection.organizationId,
        orgSlug: selection.orgSlug,
        userId: selection.userId,
        codeVerifier: pkce.codeVerifier,
        returnTo: selection.returnTo,
        mode: selection.mode,
        replaceConnectionId: selection.replaceConnectionId,
        createdAt: new Date().toISOString(),
      });
      return c.json({
        redirectUrl: buildGitHubInstallUrl(api.oauthEnv.githubAppSlug, freshState),
      });
    }

    const chosen = selection.installations.find(
      (opt) => opt.installationId === body?.installationId,
    );
    if (!chosen) {
      return c.json(
        { error: { code: "invalid_selection", message: "Selected GitHub account is not valid.", requestId } },
        400,
      );
    }

    const ctx: OAuthFinalizeContext = {
      attemptId: selection.attemptId,
      provider: "github",
      organizationId: selection.organizationId,
      orgSlug: selection.orgSlug,
      userId: selection.userId,
      returnTo: selection.returnTo,
      mode: selection.mode,
      replaceConnectionId: selection.replaceConnectionId,
    };

    if (!api.kekRing) {
      return c.json({
        redirectUrl: await emitOAuthError(
          api,
          ctx,
          "vault_unconfigured",
          "Server vault encryption key is not configured.",
        ),
      });
    }

    try {
      const exchanged = await exchangeGitHubInstallationResult(api, chosen.installationId);
      const result = await finalizeOAuthConnection(api, ctx, exchanged, requestId);
      return c.json({ redirectUrl: result.redirectUrl });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not connect GitHub account.";
      return c.json({ redirectUrl: await emitOAuthError(api, ctx, "oauth_failed", msg) });
    }
  });

  /**
   * Public OAuth 2.0 / GitHub App callback authenticated via atomic single-use Redis state.
   */
  router.get("/oauth/:provider/callback", async (c) => {
    const rawProvider = c.req.param("provider");
    const stateParam = c.req.query("state") ?? "";
    const code = c.req.query("code") ?? undefined;
    const installationId = c.req.query("installation_id") ?? undefined;
    const setupAction = c.req.query("setup_action") ?? undefined;
    const providerError = c.req.query("error") ?? undefined;
    const providerErrorDesc = c.req.query("error_description") ?? undefined;

    const expiredRedirect = (message: string, codeVal = "oauth_expired") =>
      c.redirect(
        buildPopupResultRedirect(api.consoleOrigin, {
          provider: isOAuthProviderId(rawProvider) ? rawProvider : undefined,
          status: "error",
          code: codeVal,
          message,
        }),
        302,
      );

    if (!isOAuthProviderId(rawProvider)) {
      return expiredRedirect("Unsupported OAuth provider.", "oauth_unsupported");
    }

    const stored = await consumeOAuthState(api.redis, stateParam);
    if (!stored || stored.provider !== rawProvider) {
      if (rawProvider === "github" && installationId && setupAction === "update") {
        return expiredRedirect(
          "GitHub updated this installation without returning your Stepfield session. If this GitHub account is already connected to another Stepfield workspace, disconnect it there or install Stepfield on a different account.",
          "oauth_expired",
        );
      }
      return expiredRedirect(
        "OAuth session expired or invalid. Please try connecting again.",
        "oauth_expired",
      );
    }

    const ctx: OAuthFinalizeContext = {
      attemptId: stored.attemptId,
      provider: rawProvider,
      organizationId: stored.organizationId,
      orgSlug: stored.orgSlug,
      userId: stored.userId,
      returnTo: stored.returnTo,
      mode: stored.mode,
      replaceConnectionId: stored.replaceConnectionId,
    };

    if (providerError) {
      const cancelled = /access_denied|cancel/i.test(providerError);
      const label = getProviderDisplayLabel(rawProvider);
      return c.redirect(
        await emitOAuthError(
          api,
          ctx,
          cancelled ? "oauth_cancelled" : "oauth_failed",
          cancelled
            ? `Authorization was cancelled in the ${label} window.`
            : (providerErrorDesc ?? providerError),
        ),
        302,
      );
    }

    if (!api.kekRing) {
      return c.redirect(
        await emitOAuthError(
          api,
          ctx,
          "vault_unconfigured",
          "Server vault encryption key is not configured.",
        ),
        302,
      );
    }

    try {
      // GitHub App User Authorization discovery path: handles existing installs,
      // multi-org accounts, and cross-workspace collisions cleanly without ever
      // stranding users on GitHub's "Updated" configuration page.
      if (rawProvider === "github" && code && !installationId) {
        if (!api.oauthEnv.githubAppClientId || !api.oauthEnv.githubAppClientSecret) {
          throw new Error("GitHub App OAuth client credentials are not configured.");
        }
        const { accessToken } = await exchangeGitHubUserToken(
          api.oauthEnv.githubAppClientId,
          api.oauthEnv.githubAppClientSecret,
          code,
          oauthCallbackUrl(api.apiOrigin, "github"),
        );
        const installations = await listGitHubUserInstallations(accessToken);

        if (installations.length === 0) {
          if (!api.oauthEnv.githubAppSlug) {
            throw new Error("GITHUB_APP_SLUG is not configured.");
          }
          const freshState = generateOAuthState();
          const pkce = generatePkcePair();
          await saveOAuthState(api.redis, freshState, {
            ...stored,
            codeVerifier: pkce.codeVerifier,
            createdAt: new Date().toISOString(),
          });
          return c.redirect(buildGitHubInstallUrl(api.oauthEnv.githubAppSlug, freshState), 302);
        }

        // Classify each installation strictly without leaking other workspace names/IDs.
        const classified: GitHubInstallOption[] = [];
        for (const inst of installations) {
          const candidateIds = buildCandidateAccountIds(
            "github",
            `gh:acct:${inst.accountId}`,
            [inst.installationId, inst.accountId, inst.accountLogin],
          );
          const match = await findExistingAccountLink(api, {
            provider: "github",
            organizationId: stored.organizationId,
            candidateIds,
          });
          classified.push({
            installationId: inst.installationId,
            accountId: inst.accountId,
            accountLogin: inst.accountLogin,
            accountType: inst.accountType,
            status:
              match.kind === "other_org"
                ? "connected_elsewhere"
                : match.kind === "same_org"
                  ? "connected_here"
                  : "available",
          });
        }

        if (classified.length === 1) {
          const single = classified[0]!;
          if (single.status === "connected_elsewhere") {
            return c.redirect(
              await emitOAuthError(
                api,
                ctx,
                "account_already_connected",
                alreadyConnectedMessage("github"),
              ),
              302,
            );
          }
          const exchanged = await exchangeGitHubInstallationResult(api, single.installationId);
          const result = await finalizeOAuthConnection(api, ctx, exchanged, c.get("requestId"));
          return c.redirect(result.redirectUrl, 302);
        }

        // If explicitly reconnecting an existing row in this workspace, pick it directly.
        if (stored.replaceConnectionId) {
          const [existing] = await api.db
            .select()
            .from(providerConnections)
            .where(
              and(
                eq(providerConnections.id, stored.replaceConnectionId),
                eq(providerConnections.organizationId, stored.organizationId),
                eq(providerConnections.provider, "github"),
              ),
            )
            .limit(1);
          if (existing?.externalAccountId) {
            const matchedOpt = classified.find((opt) => {
              const ids = buildCandidateAccountIds(
                "github",
                `gh:acct:${opt.accountId}`,
                [opt.installationId, opt.accountId, opt.accountLogin],
              );
              return ids.includes(existing.externalAccountId!);
            });
            if (matchedOpt) {
              const exchanged = await exchangeGitHubInstallationResult(
                api,
                matchedOpt.installationId,
              );
              const result = await finalizeOAuthConnection(
                api,
                ctx,
                exchanged,
                c.get("requestId"),
              );
              return c.redirect(result.redirectUrl, 302);
            }
          }
        }

        const selectionToken = generateGitHubSelectionToken();
        await saveGitHubSelection(api.redis, {
          selectionToken,
          attemptId: stored.attemptId,
          organizationId: stored.organizationId,
          orgSlug: stored.orgSlug,
          userId: stored.userId,
          returnTo: stored.returnTo,
          mode: stored.mode,
          replaceConnectionId: stored.replaceConnectionId,
          installations: classified,
          createdAt: new Date().toISOString(),
        });

        return c.redirect(
          buildPopupResultRedirect(api.consoleOrigin, {
            attemptId: stored.attemptId,
            provider: "github",
            status: "select",
            selectToken: selectionToken,
            orgSlug: stored.orgSlug,
          }),
          302,
        );
      }

      const exchanged = await exchangeOAuthCode({
        provider: rawProvider,
        env: api.oauthEnv,
        callback: {
          code,
          installationId,
          redirectUri: oauthCallbackUrl(api.apiOrigin, rawProvider),
          codeVerifier: stored.codeVerifier,
          regionUrl: stored.regionUrl,
        },
      });

      const result = await finalizeOAuthConnection(api, ctx, exchanged, c.get("requestId"));
      return c.redirect(result.redirectUrl, 302);
    } catch (err) {
      return c.redirect(
        await emitOAuthError(
          api,
          ctx,
          "oauth_failed",
          err instanceof Error ? err.message : "OAuth connection failed.",
        ),
        302,
      );
    }
  });

  router.get("/github/repos", requireOrgAuth(api, { connection: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");

    const [ghConn] = await api.db
      .select()
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.organizationId, actor.organizationId),
          eq(providerConnections.provider, "github"),
          eq(providerConnections.status, "active"),
        ),
      )
      .orderBy(desc(providerConnections.createdAt))
      .limit(1);

    if (!ghConn) {
      return c.json(
        {
          error: {
            code: "github_required",
            message: "Connect GitHub before browsing repositories.",
            requestId,
          },
        },
        409,
      );
    }

    try {
      const creds = await getFreshCredentials(api, ghConn);
      const repos = await listGitHubRepos(creds);
      return c.json({ items: repos });
    } catch (err) {
      return c.json(
        {
          error: {
            code: "github_repo_fetch_failed",
            message: err instanceof Error ? err.message : "Could not load GitHub repositories.",
            requestId,
          },
        },
        502,
      );
    }
  });

  router.get("/", requireOrgAuth(api, { connection: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const projectId = c.req.query("projectId")?.trim() || null;

    const rows = await api.db
      .select()
      .from(providerConnections)
      .where(eq(providerConnections.organizationId, actor.organizationId))
      .orderBy(desc(providerConnections.createdAt));

    // Self-heal legacy raw team-code labels (e.g. "Vercel (team:team_...)") in place.
    const updatedNames = await Promise.all(
      rows.map((row) =>
        row.status === "active"
          ? refreshLegacyDisplayNameIfNeeded(api, row).catch(() => null)
          : Promise.resolve(null),
      ),
    );
    const allItems = rows.map((row, idx) =>
      updatedNames[idx] ? toSummary({ ...row, displayName: updatedNames[idx]! }) : toSummary(row),
    );

    if (!projectId) {
      return c.json({ items: allItems });
    }

    const [projSvcs, projRows] = await Promise.all([
      listProjectServices(api.db, actor.organizationId, projectId),
      api.db
        .select({
          id: projects.id,
          repoFullName: projects.repoFullName,
          repositories: projects.repositories,
        })
        .from(projects)
        .where(
          and(
            eq(projects.id, projectId),
            eq(projects.organizationId, actor.organizationId),
          ),
        )
        .limit(1),
    ]);

    const projRow = projRows[0];
    const hasRepos = Boolean(
      projRow?.repoFullName ||
        (Array.isArray(projRow?.repositories) && projRow.repositories.length > 0),
    );

    const svcsByConnId = new Map<
      string,
      Array<{ id: string; name: string; kind: string; status: string }>
    >();
    const svcsByProvider = new Map<
      string,
      Array<{ id: string; name: string; kind: string; status: string }>
    >();
    for (const s of projSvcs) {
      const entry = { id: s.id, name: s.name, kind: s.kind, status: s.status };
      if (s.providerConnectionId) {
        const list = svcsByConnId.get(s.providerConnectionId) ?? [];
        list.push(entry);
        svcsByConnId.set(s.providerConnectionId, list);
      }
      const pList = svcsByProvider.get(s.provider) ?? [];
      pList.push(entry);
      svcsByProvider.set(s.provider, pList);
    }

    const scopedItems = allItems
      .map((item) => {
        const linked = svcsByConnId.get(item.id) ?? svcsByProvider.get(item.provider) ?? [];
        const includeGithub = item.provider === "github" && hasRepos;
        if (linked.length === 0 && !includeGithub) return null;
        return {
          ...item,
          projectServiceCount: linked.length,
          projectServices: linked,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return c.json({ items: scopedItems });
  });

  router.post("/", requireOrgAuth(api, { connection: ["create"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");

    if (!api.kekRing) {
      return c.json(
        {
          error: {
            code: "vault_unconfigured",
            message: "Server encryption key (STEPFIELD_KEK_BASE64) is not configured.",
            requestId,
          },
        },
        503,
      );
    }

    const body = await c.req.json().catch(() => null);
    const parsed = CreateConnectionSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "validation_error",
            message: parsed.error.issues[0]?.message ?? "Invalid connection payload.",
            requestId,
          },
        },
        400,
      );
    }

    const { provider, displayName, credentials, scopes, replaceConnectionId } = parsed.data;
    if (credentials.regionUrl?.trim()) {
      const normalizedCandidate = /^https?:\/\//i.test(credentials.regionUrl.trim())
        ? credentials.regionUrl.trim()
        : `https://${credentials.regionUrl.trim()}`;
      try {
        await assertSafePublicUrl(normalizedCandidate, {
          allowHttp: provider === "coolify",
          requireHttps: provider !== "coolify",
          allowIpLiterals: false,
        });
      } catch (err) {
        return c.json(
          {
            error: {
              code: "invalid_url",
              message:
                err instanceof Error
                  ? err.message
                  : "Provider instance URL must be a publicly reachable host.",
              requestId,
            },
          },
          400,
        );
      }
    }
    const connector = getConnector(provider);
    const storedCredentials = { ...credentials, authMethod: "token" as const };

    // Live credential verification FIRST so we can detect updates vs cross-org duplicates
    // before enforcing plan limits (updating an already-connected account never consumes a new slot).
    const verify = await connector.verify(storedCredentials);
    if (!verify.ok) {
      return c.json(
        {
          error: {
            code: "provider_auth_failed",
            message: verify.message ?? `Could not verify ${provider} credentials.`,
            requestId,
          },
        },
        400,
      );
    }

    const externalAccountId =
      parsed.data.externalAccountId ?? verify.externalAccountId ?? null;
    const candidateIds = buildCandidateAccountIds(provider, externalAccountId);
    const match = await findExistingAccountLink(api, {
      provider,
      organizationId: actor.organizationId,
      candidateIds,
      replaceConnectionId,
    });

    if (match.kind === "other_org") {
      return c.json(
        {
          error: {
            code: "account_already_connected",
            provider,
            message: alreadyConnectedMessage(provider),
            requestId,
          },
        },
        409,
      );
    }

    const aad = buildVaultAad({
      organizationId: actor.organizationId,
      provider,
      externalAccountId,
    });
    const envelope = encryptSecret(
      JSON.stringify(storedCredentials),
      aad,
      api.kekRing,
      api.kekVersion,
    );
    const taggedScopes = Array.from(new Set([...scopes, "auth:token"]));

    let savedRow: typeof providerConnections.$inferSelect | undefined;
    let outcomeAction: "created" | "updated";

    if (match.kind === "same_org" && match.row) {
      outcomeAction = "updated";
      const [updated] = await api.db
        .update(providerConnections)
        .set({
          displayName,
          externalAccountId,
          scopes: taggedScopes,
          encryptedPayload: envelope.encryptedPayload,
          wrappedDek: envelope.wrappedDek,
          kmsKeyVersion: envelope.kmsKeyVersion,
          status: "active",
          updatedAt: new Date(),
        })
        .where(eq(providerConnections.id, match.row.id))
        .returning();
      savedRow = updated;
    } else {
      const planCtx = await getOrgPlanContext(api.db, actor.organizationId);
      outcomeAction = "created";
      const id = randomUUID();
      try {
        const txResult = await api.db.transaction(async (tx) => {
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext(${`quota:conn:${actor.organizationId}`}))`,
          );
          const [connCountRow] = await tx
            .select({ v: count() })
            .from(providerConnections)
            .where(eq(providerConnections.organizationId, actor.organizationId));
          const currentConnCount = Number(connCountRow?.v ?? 0);

          if (!isWithinLimit(currentConnCount, planCtx.entitlements.maxConnectionsPerOrg)) {
            return { limitReached: true as const, used: currentConnCount };
          }

          const [created] = await tx
            .insert(providerConnections)
            .values({
              id,
              organizationId: actor.organizationId,
              provider,
              displayName,
              externalAccountId,
              scopes: taggedScopes,
              encryptedPayload: envelope.encryptedPayload,
              wrappedDek: envelope.wrappedDek,
              kmsKeyVersion: envelope.kmsKeyVersion,
              status: "active",
              createdByUserId: actor.userId,
            })
            .returning();
          return { limitReached: false as const, row: created };
        });

        if (txResult.limitReached) {
          return c.json(
            {
              error: {
                code: "plan_limit_reached",
                message: `Your ${planCtx.entitlements.name} plan includes up to ${planCtx.entitlements.maxConnectionsPerOrg} connected providers. Upgrade to connect more.`,
                requestId,
                plan: planCtx.plan,
                used: txResult.used,
                limit: planCtx.entitlements.maxConnectionsPerOrg,
              },
            },
            403,
          );
        }
        savedRow = txResult.row;
      } catch (insertErr) {
        if (isPgUniqueViolation(insertErr)) {
          const raceMatch = await findExistingAccountLink(api, {
            provider,
            organizationId: actor.organizationId,
            candidateIds,
          });
          if (raceMatch.kind === "other_org") {
            return c.json(
              {
                error: {
                  code: "account_already_connected",
                  provider,
                  message: alreadyConnectedMessage(provider),
                  requestId,
                },
              },
              409,
            );
          }
          if (raceMatch.kind === "same_org" && raceMatch.row) {
            outcomeAction = "updated";
            const [updated] = await api.db
              .update(providerConnections)
              .set({
                displayName,
                externalAccountId,
                scopes: taggedScopes,
                encryptedPayload: envelope.encryptedPayload,
                wrappedDek: envelope.wrappedDek,
                kmsKeyVersion: envelope.kmsKeyVersion,
                status: "active",
                updatedAt: new Date(),
              })
              .where(eq(providerConnections.id, raceMatch.row.id))
              .returning();
            savedRow = updated;
          } else {
            throw insertErr;
          }
        } else {
          throw insertErr;
        }
      }
    }

    if (!savedRow) {
      return c.json(
        { error: { code: "insert_failed", message: "Could not save connection.", requestId } },
        500,
      );
    }

    await recordAuditEvent(api.db, {
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      action: outcomeAction === "updated" ? "connection.updated" : "connection.created",
      resourceType: "provider_connection",
      resourceId: savedRow.id,
      requestId,
      metadata: {
        provider,
        displayName,
        externalAccountId,
        authMethod: "token",
        outcome: outcomeAction,
      },
    });

    api.posthog.capture({
      distinctId: actor.userId ?? actor.actorId,
      event: outcomeAction === "updated" ? "provider_reconnected" : "provider_connected",
      organizationId: actor.organizationId,
      properties: {
        provider,
        auth_method: "token",
        connection_id: savedRow.id,
      },
    });

    api.events.publish(
      makeStreamEvent(actor.organizationId, "connection.updated", {
        provider,
        connectionId: savedRow.id,
        status: "success",
        action: outcomeAction,
      }),
    );

    // Kick off initial sync asynchronously (never blocks HTTP response)
    void syncConnection(api, actor.organizationId, savedRow.id);

    return c.json(
      { ...toSummary(savedRow), action: outcomeAction },
      outcomeAction === "updated" ? 200 : 201,
    );
  });

  router.post("/:id/sync", requireOrgAuth(api, { connection: ["update"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const id = c.req.param("id");

    const [exists] = await api.db
      .select({ id: providerConnections.id })
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.id, id),
          eq(providerConnections.organizationId, actor.organizationId),
        ),
      )
      .limit(1);

    if (!exists) {
      return c.json(
        { error: { code: "not_found", message: "Connection not found.", requestId } },
        404,
      );
    }

    const result = await syncConnection(api, actor.organizationId, id);
    await recordAuditEvent(api.db, {
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      action: "connection.synced",
      resourceType: "provider_connection",
      resourceId: id,
      requestId,
      metadata: result as unknown as Record<string, unknown>,
    });

    return c.json(result);
  });

  router.delete("/:id", requireOrgAuth(api, { connection: ["delete"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const id = c.req.param("id");

    const [existing] = await api.db
      .select()
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.id, id),
          eq(providerConnections.organizationId, actor.organizationId),
        ),
      )
      .limit(1);

    if (!existing) {
      return c.json(
        { error: { code: "not_found", message: "Connection not found.", requestId } },
        404,
      );
    }

    // Best-effort remote OAuth revocation before deleting vault ciphertext.
    if (api.kekRing) {
      try {
        const creds = loadDecryptedCredentials(api, existing);
        await revokeOAuthCredentials({
          provider: existing.provider as ProviderId,
          env: api.oauthEnv,
          creds,
        });
      } catch {
        // Proceed with local removal regardless.
      }
    }

    const [deleted] = await api.db
      .delete(providerConnections)
      .where(
        and(
          eq(providerConnections.id, id),
          eq(providerConnections.organizationId, actor.organizationId),
        ),
      )
      .returning({ id: providerConnections.id, provider: providerConnections.provider });

    if (!deleted) {
      return c.json(
        { error: { code: "not_found", message: "Connection not found.", requestId } },
        404,
      );
    }

    await recordAuditEvent(api.db, {
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      action: "connection.deleted",
      resourceType: "provider_connection",
      resourceId: deleted.id,
      requestId,
      metadata: { provider: deleted.provider },
    });

    api.posthog.capture({
      distinctId: actor.userId ?? actor.actorId,
      event: "provider_disconnected",
      organizationId: actor.organizationId,
      properties: {
        provider: deleted.provider,
        connection_id: deleted.id,
      },
    });

    return c.json({ ok: true, id: deleted.id });
  });

  return router;
}
