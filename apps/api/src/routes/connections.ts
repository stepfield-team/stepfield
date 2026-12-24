import { randomUUID } from "node:crypto";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import {
  CONNECT_MANIFESTS,
  detectGitHubRepoStack,
  getConnector,
  listGitHubRepos,
  PROVIDER_CATALOG,
} from "@stepfield/connectors";
import {
  buildAuthorizeUrl,
  exchangeOAuthCode,
  generateOAuthState,
  generatePkcePair,
  getOAuthConfiguredMap,
  isOAuthProviderConfigured,
  isOAuthProviderId,
  revokeOAuthCredentials,
} from "@stepfield/connectors/oauth";
import type { PermissionProfile } from "@stepfield/connectors/manifests";
import {
  CreateConnectionSchema,
  type AuthMethod,
  type ProviderId,
} from "@stepfield/contracts";
import { isWithinLimit } from "@stepfield/contracts/billing";
import { buildVaultAad, encryptSecret } from "@stepfield/crypto";
import { organization, providerConnections } from "@stepfield/db/schema";
import { and, count, desc, eq, inArray } from "@stepfield/db/operators";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { syncConnection } from "../jobs/processor";
import { getOrgPlanContext } from "../lib/billing";
import { getFreshCredentials, loadDecryptedCredentials } from "../lib/credentials";
import {
  completeOAuthAttempt,
  consumeOAuthState,
  generateOAuthAttemptId,
  getOAuthAttempt,
  saveOAuthAttempt,
  saveOAuthState,
  type OAuthFlowMode,
} from "../lib/oauth-state";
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

      const profileParam = c.req.query("profile");
      const profile: PermissionProfile = profileParam === "deploy" ? "deploy" : "monitor";
      const returnTo = c.req.query("returnTo") === "projects" ? "projects" : "connections";
      const mode: OAuthFlowMode = c.req.query("mode") === "popup" ? "popup" : "redirect";
      const replaceConnectionId = c.req.query("replaceConnectionId")?.trim() || undefined;
      const regionUrlRaw = c.req.query("regionUrl")?.trim();
      const regionUrl =
        regionUrlRaw && /^https:\/\/[A-Za-z0-9.-]+(:\d+)?(\/.*)?$/.test(regionUrlRaw)
          ? regionUrlRaw
          : undefined;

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
          profile,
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
        profile,
        codeChallenge: pkce.codeChallenge,
        regionUrl,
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
   * Public OAuth 2.0 / GitHub App callback authenticated via atomic single-use Redis state.
   */
  router.get("/oauth/:provider/callback", async (c) => {
    const rawProvider = c.req.param("provider");
    const stateParam = c.req.query("state") ?? "";
    const code = c.req.query("code") ?? undefined;
    const installationId = c.req.query("installation_id") ?? undefined;
    const providerError = c.req.query("error") ?? undefined;
    const providerErrorDesc = c.req.query("error_description") ?? undefined;

    const expiredRedirect = (message: string, code = "oauth_expired") =>
      c.redirect(
        buildPopupResultRedirect(api.consoleOrigin, {
          provider: isOAuthProviderId(rawProvider) ? rawProvider : undefined,
          status: "error",
          code,
          message,
        }),
        302,
      );

    if (!isOAuthProviderId(rawProvider)) {
      return expiredRedirect("Unsupported OAuth provider.", "oauth_unsupported");
    }

    const stored = await consumeOAuthState(api.redis, stateParam);
    if (!stored || stored.provider !== rawProvider) {
      return expiredRedirect(
        "OAuth session expired or invalid. Please try connecting again.",
        "oauth_expired",
      );
    }

    const respondError = async (errorCode: string, message: string) => {
      await completeOAuthAttempt(api.redis, stored.attemptId, {
        status: "error",
        errorCode,
        errorMessage: message,
      });
      api.events.publish(
        makeStreamEvent(stored.organizationId, "connection.updated", {
          provider: rawProvider,
          attemptId: stored.attemptId,
          status: "error",
          errorCode,
        }),
      );
      if (stored.mode === "popup") {
        return c.redirect(
          buildPopupResultRedirect(api.consoleOrigin, {
            attemptId: stored.attemptId,
            provider: rawProvider,
            status: "error",
            code: errorCode,
            message,
            orgSlug: stored.orgSlug,
          }),
          302,
        );
      }
      return c.redirect(
        buildConsoleRedirect(api.consoleOrigin, stored.orgSlug, stored.returnTo, {
          oauth_error: message,
          oauth_code: errorCode,
        }),
        302,
      );
    };

    if (providerError) {
      const cancelled = /access_denied|cancel/i.test(providerError);
      const label = getProviderDisplayLabel(rawProvider);
      return respondError(
        cancelled ? "oauth_cancelled" : "oauth_failed",
        cancelled
          ? `Authorization was cancelled in the ${label} window.`
          : (providerErrorDesc ?? providerError),
      );
    }

    if (!api.kekRing) {
      return respondError("vault_unconfigured", "Server vault encryption key is not configured.");
    }

    try {
      const exchanged = await exchangeOAuthCode({
        provider: rawProvider,
        env: api.oauthEnv,
        profile: stored.profile,
        callback: {
          code,
          installationId,
          redirectUri: oauthCallbackUrl(api.apiOrigin, rawProvider),
          codeVerifier: stored.codeVerifier,
          regionUrl: stored.regionUrl,
        },
      });

      const connector = getConnector(rawProvider);
      const verify = await connector.verify(exchanged.credentials);
      if (!verify.ok) {
        return respondError(
          "provider_auth_failed",
          verify.message ?? `Could not verify ${rawProvider} connection.`,
        );
      }

      const externalAccountId =
        exchanged.externalAccountId ?? verify.externalAccountId ?? null;
      const candidateIds = buildCandidateAccountIds(
        rawProvider,
        externalAccountId,
        exchanged.legacyExternalAccountIds,
      );
      const match = await findExistingAccountLink(api, {
        provider: rawProvider,
        organizationId: stored.organizationId,
        candidateIds,
        replaceConnectionId: stored.replaceConnectionId,
      });

      if (match.kind === "other_org") {
        return respondError(
          "account_already_connected",
          alreadyConnectedMessage(rawProvider),
        );
      }

      const providerLabel = getProviderDisplayLabel(rawProvider);
      const displayName = verify.accountLabel
        ? `${providerLabel} (${verify.accountLabel})`
        : (exchanged.displayNameHint ?? providerLabel);
      const authTag =
        exchanged.credentials.authMethod === "github_app"
          ? "auth:github_app"
          : "auth:oauth";
      const scopes = Array.from(
        new Set([`profile:${stored.profile}`, authTag, ...exchanged.scopes]),
      );

      const aad = buildVaultAad({
        organizationId: stored.organizationId,
        provider: rawProvider,
        externalAccountId,
      });
      const envelope = encryptSecret(
        JSON.stringify(exchanged.credentials),
        aad,
        api.kekRing,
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
        const planCtx = await getOrgPlanContext(api.db, stored.organizationId);
        const [connCountRow] = await api.db
          .select({ v: count() })
          .from(providerConnections)
          .where(eq(providerConnections.organizationId, stored.organizationId));
        const currentConnCount = Number(connCountRow?.v ?? 0);

        if (!isWithinLimit(currentConnCount, planCtx.entitlements.maxConnectionsPerOrg)) {
          return respondError(
            "plan_limit_reached",
            `${planCtx.entitlements.name} plan connection limit reached. Upgrade or disconnect an unused provider.`,
          );
        }

        connectionId = randomUUID();
        outcomeAction = "created";
        auditAction = "connection.created";
        try {
          await api.db.insert(providerConnections).values({
            id: connectionId,
            organizationId: stored.organizationId,
            provider: rawProvider,
            displayName,
            externalAccountId,
            scopes,
            encryptedPayload: envelope.encryptedPayload,
            wrappedDek: envelope.wrappedDek,
            kmsKeyVersion: envelope.kmsKeyVersion,
            status: "active",
            createdByUserId: stored.userId,
          });
        } catch (insertErr) {
          if (isPgUniqueViolation(insertErr)) {
            const raceMatch = await findExistingAccountLink(api, {
              provider: rawProvider,
              organizationId: stored.organizationId,
              candidateIds,
            });
            if (raceMatch.kind === "other_org") {
              return respondError(
                "account_already_connected",
                alreadyConnectedMessage(rawProvider),
              );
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
        organizationId: stored.organizationId,
        actorUserId: stored.userId,
        actorType: "user",
        actorId: stored.userId,
        action: auditAction,
        resourceType: "provider_connection",
        resourceId: connectionId,
        requestId: c.get("requestId"),
        metadata: {
          provider: rawProvider,
          displayName,
          externalAccountId,
          authMethod: exchanged.credentials.authMethod ?? "oauth",
          profile: stored.profile,
          outcome: outcomeAction,
        },
      });

      await completeOAuthAttempt(api.redis, stored.attemptId, {
        status: "success",
        action: outcomeAction,
        connectionId,
        displayName,
      });

      api.events.publish(
        makeStreamEvent(stored.organizationId, "connection.updated", {
          provider: rawProvider,
          connectionId,
          attemptId: stored.attemptId,
          status: "success",
          action: outcomeAction,
        }),
      );

      void syncConnection(api, stored.organizationId, connectionId);

      if (stored.mode === "popup") {
        return c.redirect(
          buildPopupResultRedirect(api.consoleOrigin, {
            attemptId: stored.attemptId,
            provider: rawProvider,
            status: "success",
            action: outcomeAction,
            connectionId,
            name: displayName,
            orgSlug: stored.orgSlug,
          }),
          302,
        );
      }

      return c.redirect(
        buildConsoleRedirect(api.consoleOrigin, stored.orgSlug, stored.returnTo, {
          connected: rawProvider,
          action: outcomeAction,
          name: displayName,
        }),
        302,
      );
    } catch (err) {
      return respondError(
        "oauth_failed",
        err instanceof Error ? err.message : "OAuth connection failed.",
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

  router.get(
    "/github/repos/:owner/:repo/detect",
    requireOrgAuth(api, { connection: ["read"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const owner = c.req.param("owner");
      const repo = c.req.param("repo");
      const branch = c.req.query("branch") || "main";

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
              message: "Connect GitHub before detecting repository stack.",
              requestId,
            },
          },
          409,
        );
      }

      try {
        const creds = await getFreshCredentials(api, ghConn);
        const result = await detectGitHubRepoStack(creds, owner, repo, branch);
        return c.json(result);
      } catch (err) {
        return c.json(
          {
            error: {
              code: "github_detect_failed",
              message: err instanceof Error ? err.message : "Could not inspect repository.",
              requestId,
            },
          },
          502,
        );
      }
    },
  );

  router.get("/", requireOrgAuth(api, { connection: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const rows = await api.db
      .select()
      .from(providerConnections)
      .where(eq(providerConnections.organizationId, actor.organizationId))
      .orderBy(desc(providerConnections.createdAt));

    return c.json({ items: rows.map(toSummary) });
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
      const [connCountRow] = await api.db
        .select({ v: count() })
        .from(providerConnections)
        .where(eq(providerConnections.organizationId, actor.organizationId));
      const currentConnCount = Number(connCountRow?.v ?? 0);

      if (!isWithinLimit(currentConnCount, planCtx.entitlements.maxConnectionsPerOrg)) {
        return c.json(
          {
            error: {
              code: "plan_limit_reached",
              message: `Your ${planCtx.entitlements.name} plan includes up to ${planCtx.entitlements.maxConnectionsPerOrg} connected providers. Upgrade to connect more.`,
              requestId,
              plan: planCtx.plan,
              used: currentConnCount,
              limit: planCtx.entitlements.maxConnectionsPerOrg,
            },
          },
          403,
        );
      }

      outcomeAction = "created";
      const id = randomUUID();
      try {
        const [created] = await api.db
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
        savedRow = created;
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

    return c.json({ ok: true, id: deleted.id });
  });

  return router;
}
