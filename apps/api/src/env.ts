import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("production"),
  STEPFIELD_PROCESS_ROLE: z.enum(["combined", "api", "worker"]).default("combined"),
  STEPFIELD_BACKFILL_DAYS: z.coerce.number().int().min(0).max(30).optional(),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4200),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  DATABASE_URL: z.string().min(1),
  DB_POOL_MAX: z.coerce.number().int().min(2).max(100).default(15),
  REDIS_URL: z.string().min(1),
  VICTORIA_METRICS_URL: z.string().optional(),
  CLICKHOUSE_URL: z.string().optional(),
  CLICKHOUSE_USER: z.string().default("stepfield"),
  CLICKHOUSE_PASSWORD: z.string().default(""),
  CLICKHOUSE_DATABASE: z.string().default("stepfield_telemetry"),
  STEPFIELD_AUTO_MIGRATE: z
    .string()
    .optional()
    .transform((v) => v !== "false"),

  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.string().url().default("https://auth.stepfield.dev"),
  STEPFIELD_CONSOLE_URL: z.string().url().default("https://console.stepfield.dev"),
  STEPFIELD_API_URL: z.string().url().default("https://api.stepfield.dev"),
  STEPFIELD_COOKIE_DOMAIN: z.string().optional(),
  STEPFIELD_PASSKEY_RP_ID: z.string().optional(),
  STEPFIELD_MCP_RESOURCE: z.string().url().default("https://api.stepfield.dev/mcp"),

  STEPFIELD_ADMIN_USER_IDS: z.string().default(""),
  STEPFIELD_ENABLE_DCR_FALLBACK: z
    .string()
    .optional()
    .transform((v) => v !== "false"),

  /** Envelope encryption master key (32 random bytes, base64-encoded). */
  STEPFIELD_KEK_BASE64: z.string().optional(),
  STEPFIELD_KEK_VERSION: z.coerce.number().int().min(1).default(1),
  STEPFIELD_KEK_PREVIOUS_JSON: z.string().optional(),

  /** Optional self-hosted or Cloud Inngest keys for durable background execution. */
  INNGEST_EVENT_KEY: z.string().optional(),
  INNGEST_SIGNING_KEY: z.string().optional(),
  INNGEST_BASE_URL: z.string().url().optional(),
  INNGEST_DEV: z.enum(["0", "1"]).optional(),
  INNGEST_SERVE_ORIGIN: z.string().url().optional(),

  RATE_LIMIT_API_MAX: z.coerce.number().int().min(10).max(10000).default(300),

  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),

  // Transactional Email (Resend)
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().min(3).default("Stepfield <auth@stepfield.dev>"),

  // Product Analytics (Stepfield's own PostHog EU Cloud — strictly separate from customer POSTHOG_OAUTH_*)
  POSTHOG_API_KEY: z.string().optional(),
  POSTHOG_HOST: z.string().url().default("https://eu.i.posthog.com"),

  // Workspace AI (Google Gemini API via @google/genai + production abuse & budget caps)
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL_FAST: z.string().optional(),
  GEMINI_MODEL_STANDARD: z.string().optional(),
  GEMINI_MODEL_DEEP: z.string().optional(),
  GEMINI_MODEL_STARTER_FAST: z.string().optional(),
  GEMINI_MODEL_STARTER_STANDARD: z.string().optional(),
  GEMINI_MODEL_STARTER_DEEP: z.string().optional(),
  GEMINI_MODEL_PRO_FAST: z.string().optional(),
  GEMINI_MODEL_PRO_STANDARD: z.string().optional(),
  GEMINI_MODEL_PRO_DEEP: z.string().optional(),
  GEMINI_MODEL_TEAM_FAST: z.string().optional(),
  GEMINI_MODEL_TEAM_STANDARD: z.string().optional(),
  GEMINI_MODEL_TEAM_DEEP: z.string().optional(),
  AI_GLOBAL_DAILY_REQUEST_CAP: z.coerce.number().int().min(10).max(500_000).default(5_000),
  AI_GLOBAL_DAILY_TOKEN_CAP: z.coerce.number().int().min(100_000).max(2_000_000_000).default(20_000_000),

  // Billing (Dodo Payments — Merchant of Record)
  DODO_PAYMENTS_API_KEY: z.string().optional(),
  DODO_PAYMENTS_WEBHOOK_KEY: z.string().optional(),
  DODO_PAYMENTS_ENVIRONMENT: z.enum(["test_mode", "live_mode"]).default("test_mode"),
  DODO_PRODUCT_PRO_MONTHLY: z.string().optional(),
  DODO_PRODUCT_PRO_ANNUAL: z.string().optional(),
  DODO_PRODUCT_TEAM_MONTHLY: z.string().optional(),
  DODO_PRODUCT_TEAM_ANNUAL: z.string().optional(),

  // Provider Integration OAuth / GitHub App credentials (strictly separate from Social Sign-In)
  GITHUB_APP_ID: z.string().optional(),
  GITHUB_APP_SLUG: z.string().optional(),
  GITHUB_APP_PRIVATE_KEY: z.string().optional(),
  GITHUB_APP_CLIENT_ID: z.string().optional(),
  GITHUB_APP_CLIENT_SECRET: z.string().optional(),
  GITHUB_APP_WEBHOOK_SECRET: z.string().optional(),

  VERCEL_INTEGRATION_SLUG: z.string().optional(),
  VERCEL_OAUTH_CLIENT_ID: z.string().optional(),
  VERCEL_OAUTH_CLIENT_SECRET: z.string().optional(),

  CLOUDFLARE_OAUTH_CLIENT_ID: z.string().optional(),
  CLOUDFLARE_OAUTH_CLIENT_SECRET: z.string().optional(),

  RAILWAY_OAUTH_CLIENT_ID: z.string().optional(),
  RAILWAY_OAUTH_CLIENT_SECRET: z.string().optional(),

  NETLIFY_OAUTH_CLIENT_ID: z.string().optional(),
  NETLIFY_OAUTH_CLIENT_SECRET: z.string().optional(),

  SUPABASE_OAUTH_CLIENT_ID: z.string().optional(),
  SUPABASE_OAUTH_CLIENT_SECRET: z.string().optional(),

  SENTRY_OAUTH_CLIENT_ID: z.string().optional(),
  SENTRY_OAUTH_CLIENT_SECRET: z.string().optional(),
  SENTRY_OAUTH_BASE_URL: z.string().optional(),

  POSTHOG_OAUTH_CLIENT_ID: z.string().optional(),
  POSTHOG_OAUTH_CLIENT_SECRET: z.string().optional(),
  POSTHOG_OAUTH_BASE_URL: z.string().optional(),

  GOOGLE_ANALYTICS_OAUTH_CLIENT_ID: z.string().optional(),
  GOOGLE_ANALYTICS_OAUTH_CLIENT_SECRET: z.string().optional(),

  RESEND_OAUTH_CLIENT_ID: z.string().optional(),
  RESEND_OAUTH_CLIENT_SECRET: z.string().optional(),
});

export type ApiEnv = z.infer<typeof envSchema>;

export function loadEnv(): ApiEnv {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error("[stepfield/api] Invalid environment:", parsed.error.flatten().fieldErrors);
    process.exit(1);
  }
  return parsed.data;
}
