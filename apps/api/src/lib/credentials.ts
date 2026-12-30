import {
  isOAuthProviderId,
  refreshOAuthCredentials,
} from "@stepfield/connectors/oauth";
import type { ConnectorCredentials } from "@stepfield/connectors/types";
import { buildVaultAad, decryptSecret, encryptSecret } from "@stepfield/crypto";
import { providerConnections } from "@stepfield/db/schema";
import { eq } from "@stepfield/db/operators";
import type { ApiServices } from "../context";

const REFRESH_SKEW_MS = 5 * 60 * 1000;
const LOCK_TTL_MS = 15_000;
const inFlightRefreshes = new Map<string, Promise<ConnectorCredentials>>();

export function loadDecryptedCredentials(
  api: ApiServices,
  row: typeof providerConnections.$inferSelect,
): ConnectorCredentials {
  if (!api.kekRing) {
    throw new Error(
      "STEPFIELD_KEK_BASE64 is not configured; cannot decrypt provider credentials.",
    );
  }
  const aad = buildVaultAad({
    organizationId: row.organizationId,
    provider: row.provider,
    externalAccountId: row.externalAccountId,
  });
  const json = decryptSecret(
    {
      encryptedPayload: row.encryptedPayload,
      wrappedDek: row.wrappedDek,
      kmsKeyVersion: row.kmsKeyVersion,
    },
    aad,
    api.kekRing,
  );
  return JSON.parse(json) as ConnectorCredentials;
}

function hasRefreshMechanism(creds: ConnectorCredentials, provider?: string): boolean {
  return (
    Boolean(creds.refreshToken) ||
    (creds.authMethod === "github_app" && Boolean(creds.installationId)) ||
    (provider === "vercel" && creds.authMethod === "oauth" && Boolean(creds.installationId))
  );
}

function needsRefresh(creds: ConnectorCredentials, provider?: string): boolean {
  if (!hasRefreshMechanism(creds, provider)) return false;
  if (!creds.expiresAt) {
    // GitHub App installation tokens are strictly 1h; refresh if expiry wasn't persisted.
    return creds.authMethod === "github_app";
  }
  const expMs = Date.parse(creds.expiresAt);
  if (!Number.isFinite(expMs)) return creds.authMethod === "github_app";
  return expMs - Date.now() <= REFRESH_SKEW_MS;
}

/**
 * Decrypts provider credentials and transparently refreshes expiring GitHub App
 * installation tokens or OAuth 2.0 refresh tokens (protected by a per-connection
 * Redis NX lock + local single-flight mutex to avoid rotating-token races).
 */
export async function getFreshCredentials(
  api: ApiServices,
  row: typeof providerConnections.$inferSelect,
  options?: { force?: boolean },
): Promise<ConnectorCredentials> {
  const current = loadDecryptedCredentials(api, row);
  const shouldRefresh = options?.force
    ? hasRefreshMechanism(current, row.provider)
    : needsRefresh(current, row.provider);
  if (!shouldRefresh || !isOAuthProviderId(row.provider) || !api.kekRing) {
    return current;
  }

  const existingPromise = inFlightRefreshes.get(row.id);
  if (existingPromise) return existingPromise;

  const task = (async (): Promise<ConnectorCredentials> => {
    const lockKey = `oauth:refresh:lock:${row.id}`;
    const lockAcquired = await api.redis
      .set(lockKey, "1", "PX", LOCK_TTL_MS, "NX")
      .then((res) => res === "OK")
      .catch(() => true);

    if (!lockAcquired) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      const [latest] = await api.db
        .select()
        .from(providerConnections)
        .where(eq(providerConnections.id, row.id))
        .limit(1);
      return latest ? loadDecryptedCredentials(api, latest) : current;
    }

    try {
      const refreshed = await refreshOAuthCredentials({
        provider: row.provider as Parameters<typeof refreshOAuthCredentials>[0]["provider"],
        env: api.oauthEnv,
        creds: current,
      });
      if (!refreshed) return current;

      const aad = buildVaultAad({
        organizationId: row.organizationId,
        provider: row.provider,
        externalAccountId: row.externalAccountId,
      });
      const envelope = encryptSecret(
        JSON.stringify(refreshed),
        aad,
        api.kekRing!,
        api.kekVersion,
      );

      await api.db
        .update(providerConnections)
        .set({
          encryptedPayload: envelope.encryptedPayload,
          wrappedDek: envelope.wrappedDek,
          kmsKeyVersion: envelope.kmsKeyVersion,
          status: "active",
          updatedAt: new Date(),
        })
        .where(eq(providerConnections.id, row.id));

      return refreshed;
    } finally {
      await api.redis.del(lockKey).catch(() => undefined);
    }
  })();

  inFlightRefreshes.set(row.id, task);
  try {
    return await task;
  } finally {
    inFlightRefreshes.delete(row.id);
  }
}
