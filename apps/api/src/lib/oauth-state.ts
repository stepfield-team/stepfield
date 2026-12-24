import type { OAuthProviderId } from "@stepfield/connectors/oauth";
import type { PermissionProfile } from "@stepfield/connectors/manifests";
import type { Redis } from "ioredis";

export interface StoredOAuthState {
  provider: OAuthProviderId;
  organizationId: string;
  orgSlug: string;
  userId: string;
  profile: PermissionProfile;
  codeVerifier: string;
  returnTo: "connections" | "projects";
  regionUrl?: string;
  createdAt: string;
}

const STATE_PREFIX = "oauth:provider:state:";
const STATE_TTL_SECONDS = 600;

export async function saveOAuthState(
  redis: Redis,
  state: string,
  payload: StoredOAuthState,
): Promise<void> {
  await redis.set(
    `${STATE_PREFIX}${state}`,
    JSON.stringify(payload),
    "EX",
    STATE_TTL_SECONDS,
  );
}

/**
 * Atomically reads and deletes single-use OAuth state to prevent CSRF replay attacks.
 */
export async function consumeOAuthState(
  redis: Redis,
  state: string,
): Promise<StoredOAuthState | null> {
  if (!state || state.length < 16 || state.length > 160) return null;
  const raw = await redis.getdel(`${STATE_PREFIX}${state}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredOAuthState;
  } catch {
    return null;
  }
}
