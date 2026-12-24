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
import { and, count, desc, eq } from "@stepfield/db/operators";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { syncConnection } from "../jobs/processor";
import { getOrgPlanContext } from "../lib/billing";
import { getFreshCredentials, loadDecryptedCredentials } from "../lib/credentials";
import { consumeOAuthState, saveOAuthState } from "../lib/oauth-state";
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
   * Returns `{ authorizeUrl }` for SPA navigation (or 302 if `?redirect=1`).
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
              message: `Your ${planCtx.entitlements.name} plan includes up to ${planCtx.entitlements.maxConnectionsPerOrg} connected providers.`,
              requestId,
            },
          },
          403,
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
      const regionUrlRaw = c.req.query("regionUrl")?.trim();
      const regionUrl =
        regionUrlRaw && /^https:\/\/[A-Za-z0-9.-]+(:\d+)?(\/.*)?$/.test(regionUrlRaw)
          ? regionUrlRaw
          : undefined;

      const state = generateOAuthState();
      const pkce = generatePkcePair();

      await saveOAuthState(api.redis, state, {
        provider: rawProvider,
        organizationId: actor.organizationId,
        orgSlug: orgRow.slug,
        userId: actor.userId ?? actor.actorId,
        profile,
        codeVerifier: pkce.codeVerifier,
        returnTo,
        regionUrl,
        createdAt: new Date().toISOString(),
      });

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

      return c.json({ authorizeUrl, provider: rawProvider });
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

    const fallbackRedirect = (message: string) =>
      c.redirect(
        `${api.consoleOrigin.replace(/\/$/, "")}/connections?oauth_error=${encodeURIComponent(message)}`,
        302,
      );

    if (!isOAuthProviderId(rawProvider)) {
      return fallbackRedirect("Unsupported OAuth provider.");
    }

    const stored = await consumeOAuthState(api.redis, stateParam);
    if (!stored || stored.provider !== rawProvider) {
      return fallbackRedirect("OAuth session expired or invalid. Please try connecting again.");
    }

    if (providerError) {
      return c.redirect(
        buildConsoleRedirect(api.consoleOrigin, stored.orgSlug, stored.returnTo, {
          oauth_error: providerErrorDesc ?? providerError,
        }),
        302,
      );
    }

    if (!api.kekRing) {
      return c.redirect(
        buildConsoleRedirect(api.consoleOrigin, stored.orgSlug, stored.returnTo, {
          oauth_error: "Server vault encryption key is not configured.",
        }),
        302,
      );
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
        return c.redirect(
          buildConsoleRedirect(api.consoleOrigin, stored.orgSlug, stored.returnTo, {
            oauth_error: verify.message ?? `Could not verify ${rawProvider} connection.`,
          }),
          302,
        );
      }

      const externalAccountId =
        exchanged.externalAccountId ?? verify.externalAccountId ?? null;
      const displayName =
        verify.accountLabel
          ? `${PROVIDER_CATALOG.find((p) => p.id === rawProvider)?.name ?? rawProvider} (${verify.accountLabel})`
          : (exchanged.displayNameHint ?? rawProvider);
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

      // Update matching connection if reconnecting, else enforce plan quota and insert.
      const existingRows = await api.db
        .select({ id: providerConnections.id, externalAccountId: providerConnections.externalAccountId })
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.organizationId, stored.organizationId),
            eq(providerConnections.provider, rawProvider),
          ),
        );
      const existing = existingRows.find(
        (r) => (r.externalAccountId ?? null) === externalAccountId,
      );

      let connectionId: string;
      let action: "connection.created" | "connection.reconnected";

      if (existing) {
        connectionId = existing.id;
        action = "connection.reconnected";
        await api.db
          .update(providerConnections)
          .set({
            displayName,
            scopes,
            encryptedPayload: envelope.encryptedPayload,
            wrappedDek: envelope.wrappedDek,
            kmsKeyVersion: envelope.kmsKeyVersion,
            status: "active",
            updatedAt: new Date(),
          })
          .where(eq(providerConnections.id, existing.id));
      } else {
        const planCtx = await getOrgPlanContext(api.db, stored.organizationId);
        const [connCountRow] = await api.db
          .select({ v: count() })
          .from(providerConnections)
          .where(eq(providerConnections.organizationId, stored.organizationId));
        const currentConnCount = Number(connCountRow?.v ?? 0);

        if (!isWithinLimit(currentConnCount, planCtx.entitlements.maxConnectionsPerOrg)) {
          return c.redirect(
            buildConsoleRedirect(api.consoleOrigin, stored.orgSlug, stored.returnTo, {
              oauth_error: `${planCtx.entitlements.name} plan connection limit reached.`,
            }),
            302,
          );
        }

        connectionId = randomUUID();
        action = "connection.created";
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
      }

      await recordAuditEvent(api.db, {
        organizationId: stored.organizationId,
        actorUserId: stored.userId,
        actorType: "user",
        actorId: stored.userId,
        action,
        resourceType: "provider_connection",
        resourceId: connectionId,
        requestId: c.get("requestId"),
        metadata: {
          provider: rawProvider,
          displayName,
          externalAccountId,
          authMethod: exchanged.credentials.authMethod ?? "oauth",
          profile: stored.profile,
        },
      });

      void syncConnection(api, stored.organizationId, connectionId);

      return c.redirect(
        buildConsoleRedirect(api.consoleOrigin, stored.orgSlug, stored.returnTo, {
          connected: rawProvider,
          name: displayName,
        }),
        302,
      );
    } catch (err) {
      return c.redirect(
        buildConsoleRedirect(api.consoleOrigin, stored.orgSlug, stored.returnTo, {
          oauth_error: err instanceof Error ? err.message : "OAuth connection failed.",
        }),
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

    const { provider, displayName, credentials, scopes } = parsed.data;
    let externalAccountId = parsed.data.externalAccountId ?? null;
    const connector = getConnector(provider);
    const storedCredentials = { ...credentials, authMethod: "token" as const };

    // Live credential verification before storing in the encrypted vault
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
    externalAccountId = externalAccountId ?? verify.externalAccountId ?? null;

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
    const id = randomUUID();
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

    if (!created) {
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
      action: "connection.created",
      resourceType: "provider_connection",
      resourceId: created.id,
      requestId,
      metadata: { provider, displayName, externalAccountId, authMethod: "token" },
    });

    // Kick off initial sync asynchronously (never blocks HTTP response)
    void syncConnection(api, actor.organizationId, created.id);

    return c.json(toSummary(created), 201);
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
