import { z } from "zod";

export const PROVIDER_IDS = [
  "vercel",
  "render",
  "railway",
  "fly",
  "netlify",
  "coolify",
  "cloudflare_dns",
  "github",
  "supabase",
  "neon",
  "upstash",
  "inngest",
  "trigger_dev",
  "sentry",
  "better_stack",
  "posthog",
  "google_analytics",
  "resend",
] as const;

export const ProviderIdSchema = z.enum(PROVIDER_IDS);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const ProviderCategorySchema = z.enum([
  "hosting",
  "dns",
  "source",
  "data",
  "jobs",
  "observability",
  "analytics",
  "email",
]);
export type ProviderCategory = z.infer<typeof ProviderCategorySchema>;

export const ConnectionStatusSchema = z.enum(["active", "revoked", "error"]);
export type ConnectionStatus = z.infer<typeof ConnectionStatusSchema>;

export const AuthMethodSchema = z.enum(["token", "oauth", "github_app"]);
export type AuthMethod = z.infer<typeof AuthMethodSchema>;

export const ConnectionSummarySchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  provider: ProviderIdSchema,
  displayName: z.string(),
  externalAccountId: z.string().nullable(),
  scopes: z.array(z.string()),
  authMethod: AuthMethodSchema.optional(),
  kmsKeyVersion: z.number().int(),
  status: ConnectionStatusSchema,
  lastSyncedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  projectServiceCount: z.number().int().optional(),
  projectServices: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        kind: z.string(),
        status: z.string(),
      }),
    )
    .optional(),
});
export type ConnectionSummary = z.infer<typeof ConnectionSummarySchema>;

export const ConnectionUpsertResultSchema = ConnectionSummarySchema.extend({
  action: z.enum(["created", "updated"]).optional(),
});
export type ConnectionUpsertResult = z.infer<typeof ConnectionUpsertResultSchema>;

export const CreateConnectionSchema = z.object({
  provider: ProviderIdSchema,
  displayName: z.string().trim().min(2).max(80),
  externalAccountId: z.string().trim().min(1).max(160).optional(),
  /** Optional existing connection ID in the active workspace to rotate/update in place. */
  replaceConnectionId: z.string().trim().min(1).max(120).optional(),
  scopes: z.array(z.string().trim().min(1)).default([]),
  /** Plaintext credential bundle (encrypted via envelope vault before DB write). */
  credentials: z.object({
    token: z.string().trim().min(8).max(4096),
    teamId: z.string().trim().min(1).max(120).optional(),
    webhookSecret: z.string().trim().min(8).max(512).optional(),
    /** Required by Upstash Developer API HTTP Basic Auth. */
    email: z.string().trim().email().max(160).optional(),
    /** Required when using a Trigger.dev Personal Access Token (tr_pat_...). */
    projectRef: z.string().trim().min(1).max(160).optional(),
    /** Optional org slug for Fly.io (defaults to "personal") or Sentry. */
    orgSlug: z.string().trim().min(1).max(120).optional(),
    /** Optional regional base URL for PostHog (US/EU/self-hosted) or Sentry EU. */
    regionUrl: z.string().trim().url().max(240).optional(),
    /** Optional Cloudflare Access Service Token headers for self-hosted Coolify behind Zero Trust. */
    cfAccessClientId: z.string().trim().min(4).max(256).optional(),
    cfAccessClientSecret: z.string().trim().min(4).max(512).optional(),
  }),
});
export type CreateConnectionInput = z.infer<typeof CreateConnectionSchema>;

export const OAuthAttemptStatusSchema = z.enum(["pending", "success", "error"]);
export type OAuthAttemptStatus = z.infer<typeof OAuthAttemptStatusSchema>;

export const OAuthAttemptSchema = z.object({
  attemptId: z.string(),
  provider: ProviderIdSchema,
  status: OAuthAttemptStatusSchema,
  action: z.enum(["created", "updated"]).optional(),
  connectionId: z.string().optional(),
  displayName: z.string().optional(),
  errorCode: z.string().optional(),
  errorMessage: z.string().optional(),
  updatedAt: z.string(),
});
export type OAuthAttempt = z.infer<typeof OAuthAttemptSchema>;

export const GitHubInstallOptionSchema = z.object({
  installationId: z.string(),
  accountId: z.string(),
  accountLogin: z.string(),
  accountType: z.enum(["User", "Organization"]),
  status: z.enum(["available", "connected_here", "connected_elsewhere"]),
});
export type GitHubInstallOption = z.infer<typeof GitHubInstallOptionSchema>;

export const SyncConnectionResultSchema = z.object({
  connectionId: z.string(),
  provider: ProviderIdSchema,
  servicesSynced: z.number().int(),
  deploymentsSynced: z.number().int(),
  status: z.enum(["ok", "partial", "error"]),
  message: z.string().optional(),
});
export type SyncConnectionResult = z.infer<typeof SyncConnectionResultSchema>;
