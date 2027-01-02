export const STEPFIELD_AUTH_ISSUER = "https://auth.stepfield.dev";
export const STEPFIELD_API_ORIGIN = "https://api.stepfield.dev";
export const STEPFIELD_CONSOLE_ORIGIN = "https://console.stepfield.dev";
export const STEPFIELD_MCP_RESOURCE = `${STEPFIELD_API_ORIGIN}/mcp`;

/**
 * OAuth 2.1 / MCP scopes issued by `auth.stepfield.dev` for Remote MCP clients
 * (Claude Code, Codex, Cursor).
 *
 * Strictly read-only production intelligence: agents inspect topology, releases,
 * analytics, logs, incidents, and spend — never mutating external providers.
 */
export const MCP_SCOPES = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "releases:read",
  "logs:read",
  "spend:read",
] as const;

export type StepfieldMcpScope = (typeof MCP_SCOPES)[number];

/**
 * Default read-only scopes permitted for dynamically registered MCP clients
 * (Claude Code, Codex, Cursor) when RFC 7591 DCR fallback is enabled.
 * Matches all strictly read-only scopes advertised by the MCP discovery metadata.
 */
export const MCP_DEFAULT_READ_SCOPES: readonly StepfieldMcpScope[] = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "releases:read",
  "logs:read",
  "spend:read",
] as const;

export const MCP_SCOPE_DESCRIPTIONS: Record<StepfieldMcpScope, string> = {
  openid: "Verify your Stepfield identity",
  profile: "Read your display name and avatar",
  email: "Read your email address",
  offline_access: "Refresh access without signing in again",
  "releases:read": "Inspect topology, deployments, commits, and analytics",
  "logs:read": "Read redacted runtime logs, errors, and root-cause traces",
  "spend:read": "View cross-provider spend and usage snapshots",
};

export function parseScopeClaim(scopeClaim: unknown): Set<string> {
  if (Array.isArray(scopeClaim)) {
    return new Set(scopeClaim.map(String));
  }
  if (typeof scopeClaim === "string") {
    return new Set(scopeClaim.split(/\s+/).filter(Boolean));
  }
  return new Set();
}

export function hasAllScopes(
  scopeClaim: unknown,
  requiredScopes: readonly string[],
): boolean {
  const granted = parseScopeClaim(scopeClaim);
  return requiredScopes.every((scope) => granted.has(scope));
}

/**
 * Projects the consented organization `referenceId` onto issued `at+jwt`
 * access tokens as the `org_id` claim used by `/mcp` tool scoping and
 * per-organization / per-membership revocation checks.
 */
export function buildMcpCustomClaims(referenceId?: string | null): {
  org_id?: string;
} {
  if (typeof referenceId !== "string") return {};
  const trimmed = referenceId.trim();
  return trimmed ? { org_id: trimmed } : {};
}

/**
 * Extracts the Better Auth signed OAuth 2.1 query string (`sig` + `ba_param`-listed
 * parameters) from `window.location.search` so `/oauth2/consent`, `/oauth2/continue`,
 * and `/sign-in/*` preserve the active OAuth authorization transaction.
 */
export function extractSignedOAuthQuery(search: string | null | undefined): string | undefined {
  if (!search) return undefined;
  const params = new URLSearchParams(search);
  if (!params.has("sig")) return undefined;
  const signedNames = params.getAll("ba_param");
  if (signedNames.length === 0) {
    const raw = search.startsWith("?") ? search.slice(1) : search;
    return raw || undefined;
  }
  const allowed = new Set(signedNames);
  const out = new URLSearchParams();
  for (const [key, value] of params.entries()) {
    if (key === "sig" || key === "ba_param" || allowed.has(key)) {
      out.append(key, value);
    }
  }
  const encoded = out.toString();
  return encoded || undefined;
}
