import { randomBytes } from "node:crypto";
import type { OAuthProviderId } from "@stepfield/connectors/oauth";
import type { PermissionProfile } from "@stepfield/connectors/manifests";
import type { GitHubInstallOption, OAuthAttempt, OAuthAttemptStatus } from "@stepfield/contracts";
import type { Redis } from "ioredis";

export type OAuthFlowMode = "popup" | "redirect";

export interface StoredOAuthState {
  attemptId: string;
  provider: OAuthProviderId;
  organizationId: string;
  orgSlug: string;
  userId: string;
  profile: PermissionProfile;
  codeVerifier: string;
  returnTo: "connections" | "projects";
  mode: OAuthFlowMode;
  regionUrl?: string;
  replaceConnectionId?: string;
  createdAt: string;
}

export interface StoredOAuthAttempt extends OAuthAttempt {
  organizationId: string;
  orgSlug: string;
  userId: string;
  mode: OAuthFlowMode;
  createdAt: string;
}

export interface StoredGitHubSelection {
  selectionToken: string;
  attemptId: string;
  organizationId: string;
  orgSlug: string;
  userId: string;
  profile: PermissionProfile;
  returnTo: "connections" | "projects";
  mode: OAuthFlowMode;
  replaceConnectionId?: string;
  installations: GitHubInstallOption[];
  createdAt: string;
}

const STATE_PREFIX = "oauth:provider:state:";
const ATTEMPT_PREFIX = "oauth:provider:attempt:";
const GH_SELECT_PREFIX = "oauth:provider:gh-select:";
const STATE_TTL_SECONDS = 600;
const ATTEMPT_TTL_SECONDS = 900;
const GH_SELECT_TTL_SECONDS = 300;

export function generateOAuthAttemptId(): string {
  return randomBytes(18).toString("base64url");
}

export function generateGitHubSelectionToken(): string {
  return randomBytes(24).toString("base64url");
}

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

export async function saveOAuthAttempt(
  redis: Redis,
  attempt: StoredOAuthAttempt,
): Promise<void> {
  await redis.set(
    `${ATTEMPT_PREFIX}${attempt.attemptId}`,
    JSON.stringify(attempt),
    "EX",
    ATTEMPT_TTL_SECONDS,
  );
}

export async function getOAuthAttempt(
  redis: Redis,
  attemptId: string,
): Promise<StoredOAuthAttempt | null> {
  if (!attemptId || attemptId.length < 16 || attemptId.length > 128) return null;
  const raw = await redis.get(`${ATTEMPT_PREFIX}${attemptId}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredOAuthAttempt;
  } catch {
    return null;
  }
}

export async function completeOAuthAttempt(
  redis: Redis,
  attemptId: string,
  update: {
    status: Exclude<OAuthAttemptStatus, "pending">;
    action?: "created" | "updated";
    connectionId?: string;
    displayName?: string;
    errorCode?: string;
    errorMessage?: string;
  },
): Promise<StoredOAuthAttempt | null> {
  const existing = await getOAuthAttempt(redis, attemptId);
  if (!existing) return null;
  const updated: StoredOAuthAttempt = {
    ...existing,
    status: update.status,
    action: update.action,
    connectionId: update.connectionId,
    displayName: update.displayName,
    errorCode: update.errorCode,
    errorMessage: update.errorMessage,
    updatedAt: new Date().toISOString(),
  };
  await saveOAuthAttempt(redis, updated);
  return updated;
}

export async function saveGitHubSelection(
  redis: Redis,
  selection: StoredGitHubSelection,
): Promise<void> {
  await redis.set(
    `${GH_SELECT_PREFIX}${selection.selectionToken}`,
    JSON.stringify(selection),
    "EX",
    GH_SELECT_TTL_SECONDS,
  );
}

export async function getGitHubSelection(
  redis: Redis,
  selectionToken: string,
): Promise<StoredGitHubSelection | null> {
  if (!selectionToken || selectionToken.length < 16 || selectionToken.length > 160) return null;
  const raw = await redis.get(`${GH_SELECT_PREFIX}${selectionToken}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredGitHubSelection;
  } catch {
    return null;
  }
}

export async function consumeGitHubSelection(
  redis: Redis,
  selectionToken: string,
): Promise<StoredGitHubSelection | null> {
  if (!selectionToken || selectionToken.length < 16 || selectionToken.length > 160) return null;
  const raw = await redis.getdel(`${GH_SELECT_PREFIX}${selectionToken}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredGitHubSelection;
  } catch {
    return null;
  }
}
