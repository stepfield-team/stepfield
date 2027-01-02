import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { MCP_DEFAULT_READ_SCOPES } from "@stepfield/auth/mcp";
import { createStepfieldRedis } from "@stepfield/auth/redis";
import { createAuth } from "@stepfield/auth/server";
import { createStepfieldMcpGuard } from "@stepfield/auth/verify";
import { parseKekRing } from "@stepfield/crypto";
import { createDb } from "@stepfield/db/client";
import { createTelemetryEngine } from "@stepfield/telemetry";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import type { ApiEnvVariables, ApiServices } from "./context";
import { createResendEmailSender } from "./email";
import { loadEnv } from "./env";
import { StepfieldEventBus } from "./events";
import { createStepfieldInngest } from "./jobs/inngest";
import { evaluateAlerts } from "./jobs/alerts";
import { backfillProviderMetrics } from "./jobs/backfill";
import { pollDueOrganizationsTelemetry } from "./jobs/analytics-sync";
import { createDodoBillingService } from "./lib/dodo-payments";
import { createStepfieldPostHog } from "./lib/posthog";
import { handleProtectedMcpRequest } from "./mcp/server";
import { createApiV1Router } from "./routes/index";

const env = loadEnv();
const isProduction = env.NODE_ENV === "production";

const authHost = new URL(env.BETTER_AUTH_URL).hostname.toLowerCase();
const apiHost = new URL(env.STEPFIELD_API_URL).hostname.toLowerCase();
const consoleOrigin = env.STEPFIELD_CONSOLE_URL.replace(/\/$/, "");
const authOrigin = env.BETTER_AUTH_URL.replace(/\/$/, "");
const apiOrigin = env.STEPFIELD_API_URL.replace(/\/$/, "");

const trustedOrigins = Array.from(
  new Set([
    consoleOrigin,
    authOrigin,
    apiOrigin,
    ...(isProduction
      ? []
      : ["http://localhost:3000", "http://localhost:3001", "http://localhost:4200"]),
  ]),
);

const dbBundle = createDb({
  connectionString: env.DATABASE_URL,
  maxConnections: env.DB_POOL_MAX,
});
const redis = createStepfieldRedis(env.REDIS_URL);
const telemetry = createTelemetryEngine({
  victoriaMetricsUrl: env.VICTORIA_METRICS_URL,
  clickhouseUrl: env.CLICKHOUSE_URL,
  clickhouseUser: env.CLICKHOUSE_USER,
  clickhousePassword: env.CLICKHOUSE_PASSWORD,
  clickhouseDatabase: env.CLICKHOUSE_DATABASE,
});
const worker = env.STEPFIELD_PROCESS_ROLE === "worker";
const instanceId = randomUUID();
const channel = "stepfield:events:v1";
const events = new StepfieldEventBus((event) => {
  void redis
    .publish(channel, JSON.stringify({ origin: instanceId, event }))
    .catch(() => undefined);
});
const subscriber = worker ? null : redis.duplicate();
if (subscriber) {
  subscriber.on("message", (_, raw) => {
    try {
      const parsed = JSON.parse(raw) as { origin?: string; event?: Parameters<typeof events.emitLocal>[0] };
      if (!parsed?.event || parsed.origin === instanceId) return;
      events.emitLocal(parsed.event);
    } catch {
      /* Ignore malformed bus traffic. */
    }
  });
  await subscriber.subscribe(channel);
}

const kekRing = env.STEPFIELD_KEK_BASE64
  ? parseKekRing({
      currentVersion: env.STEPFIELD_KEK_VERSION,
      currentKekBase64: env.STEPFIELD_KEK_BASE64,
      previousKeysJson: env.STEPFIELD_KEK_PREVIOUS_JSON,
    })
  : null;

if (!kekRing) {
  console.warn(
    JSON.stringify({
      level: "warn",
      service: "stepfield-api",
      msg: "STEPFIELD_KEK_BASE64 is not set; provider connection vault encryption is disabled.",
    }),
  );
}

const adminUserIds = env.STEPFIELD_ADMIN_USER_IDS.split(",")
  .map((id) => id.trim())
  .filter(Boolean);

const emailSender = env.RESEND_API_KEY
  ? createResendEmailSender({
      apiKey: env.RESEND_API_KEY,
      from: env.EMAIL_FROM,
      consoleUrl: consoleOrigin,
    })
  : undefined;

if (!emailSender) {
  console.warn(
    JSON.stringify({
      level: "warn",
      service: "stepfield-api",
      msg: "RESEND_API_KEY is not set; email verification, password reset, invites, and 2FA email OTP are disabled.",
    }),
  );
}

const auth = createAuth({
  db: dbBundle.db,
  redis,
  secret: env.BETTER_AUTH_SECRET,
  baseURL: authOrigin,
  consoleURL: consoleOrigin,
  trustedOrigins,
  cookieDomain: env.STEPFIELD_COOKIE_DOMAIN || undefined,
  passkeyRpID: env.STEPFIELD_PASSKEY_RP_ID || undefined,
  mcpResource: env.STEPFIELD_MCP_RESOURCE,
  adminUserIds,
  enableDcrFallback: env.STEPFIELD_ENABLE_DCR_FALLBACK,
  isProduction,
  email: emailSender,
  socialProviders: {
    ...(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET
      ? {
          github: {
            clientId: env.GITHUB_CLIENT_ID,
            clientSecret: env.GITHUB_CLIENT_SECRET,
          },
        }
      : {}),
    ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? {
          google: {
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
          },
        }
      : {}),
  },
});

const dodoBilling = createDodoBillingService({
  apiKey: env.DODO_PAYMENTS_API_KEY,
  webhookKey: env.DODO_PAYMENTS_WEBHOOK_KEY,
  environment: env.DODO_PAYMENTS_ENVIRONMENT,
  proMonthly: env.DODO_PRODUCT_PRO_MONTHLY,
  proAnnual: env.DODO_PRODUCT_PRO_ANNUAL,
  teamMonthly: env.DODO_PRODUCT_TEAM_MONTHLY,
  teamAnnual: env.DODO_PRODUCT_TEAM_ANNUAL,
});

const posthog = createStepfieldPostHog({
  apiKey: env.POSTHOG_API_KEY,
  host: env.POSTHOG_HOST,
});

const inngestIsDev = env.INNGEST_DEV === "1";
const inngestEnabled = Boolean(
  (env.INNGEST_EVENT_KEY && env.INNGEST_SIGNING_KEY) ||
    (!isProduction && inngestIsDev && env.INNGEST_BASE_URL),
);

const services: ApiServices = {
  db: dbBundle.db,
  redis,
  telemetry,
  auth,
  kekRing,
  kekVersion: env.STEPFIELD_KEK_VERSION,
  events,
  dodoBilling,
  posthog,
  emailSender,
  rateLimitMax: env.RATE_LIMIT_API_MAX,
  mcpResource: env.STEPFIELD_MCP_RESOURCE,
  authOrigin,
  apiOrigin,
  consoleOrigin,
  backgroundPollingExternal: env.STEPFIELD_PROCESS_ROLE === "api",
  backfillDays: env.STEPFIELD_BACKFILL_DAYS ?? (worker || inngestEnabled ? 30 : 0),
  inngestEnabled,
  aiConfig: {
    geminiApiKey: env.GEMINI_API_KEY,
    geminiModelFast: env.GEMINI_MODEL_FAST,
    geminiModelStandard: env.GEMINI_MODEL_STANDARD,
    geminiModelDeep: env.GEMINI_MODEL_DEEP,
    geminiModelStarterFast: env.GEMINI_MODEL_STARTER_FAST,
    geminiModelStarterStandard: env.GEMINI_MODEL_STARTER_STANDARD,
    geminiModelStarterDeep: env.GEMINI_MODEL_STARTER_DEEP,
    geminiModelProFast: env.GEMINI_MODEL_PRO_FAST,
    geminiModelProStandard: env.GEMINI_MODEL_PRO_STANDARD,
    geminiModelProDeep: env.GEMINI_MODEL_PRO_DEEP,
    geminiModelTeamFast: env.GEMINI_MODEL_TEAM_FAST,
    geminiModelTeamStandard: env.GEMINI_MODEL_TEAM_STANDARD,
    geminiModelTeamDeep: env.GEMINI_MODEL_TEAM_DEEP,
    globalDailyRequestCap: env.AI_GLOBAL_DAILY_REQUEST_CAP,
    globalDailyTokenCap: env.AI_GLOBAL_DAILY_TOKEN_CAP,
  },
  oauthEnv: {
    githubAppId: env.GITHUB_APP_ID || undefined,
    githubAppSlug: env.GITHUB_APP_SLUG || undefined,
    githubAppPrivateKey: env.GITHUB_APP_PRIVATE_KEY || undefined,
    githubAppClientId: env.GITHUB_APP_CLIENT_ID || undefined,
    githubAppClientSecret: env.GITHUB_APP_CLIENT_SECRET || undefined,
    githubAppWebhookSecret: env.GITHUB_APP_WEBHOOK_SECRET || undefined,
    vercelIntegrationSlug: env.VERCEL_INTEGRATION_SLUG || undefined,
    vercelOauthClientId: env.VERCEL_OAUTH_CLIENT_ID || undefined,
    vercelOauthClientSecret: env.VERCEL_OAUTH_CLIENT_SECRET || undefined,
    cloudflareOauthClientId: env.CLOUDFLARE_OAUTH_CLIENT_ID || undefined,
    cloudflareOauthClientSecret: env.CLOUDFLARE_OAUTH_CLIENT_SECRET || undefined,
    railwayOauthClientId: env.RAILWAY_OAUTH_CLIENT_ID || undefined,
    railwayOauthClientSecret: env.RAILWAY_OAUTH_CLIENT_SECRET || undefined,
    netlifyOauthClientId: env.NETLIFY_OAUTH_CLIENT_ID || undefined,
    netlifyOauthClientSecret: env.NETLIFY_OAUTH_CLIENT_SECRET || undefined,
    supabaseOauthClientId: env.SUPABASE_OAUTH_CLIENT_ID || undefined,
    supabaseOauthClientSecret: env.SUPABASE_OAUTH_CLIENT_SECRET || undefined,
    sentryOauthClientId: env.SENTRY_OAUTH_CLIENT_ID || undefined,
    sentryOauthClientSecret: env.SENTRY_OAUTH_CLIENT_SECRET || undefined,
    sentryOauthBaseUrl: env.SENTRY_OAUTH_BASE_URL || undefined,
    posthogOauthClientId: env.POSTHOG_OAUTH_CLIENT_ID || undefined,
    posthogOauthClientSecret: env.POSTHOG_OAUTH_CLIENT_SECRET || undefined,
    posthogOauthBaseUrl: env.POSTHOG_OAUTH_BASE_URL || undefined,
    googleAnalyticsOauthClientId: env.GOOGLE_ANALYTICS_OAUTH_CLIENT_ID || undefined,
    googleAnalyticsOauthClientSecret: env.GOOGLE_ANALYTICS_OAUTH_CLIENT_SECRET || undefined,
    resendOauthClientId: env.RESEND_OAUTH_CLIENT_ID || undefined,
    resendOauthClientSecret: env.RESEND_OAUTH_CLIENT_SECRET || undefined,
  },
};

const inngestBundle = createStepfieldInngest(services, {
  eventKey: env.INNGEST_EVENT_KEY,
  signingKey: env.INNGEST_SIGNING_KEY,
  baseUrl: env.INNGEST_BASE_URL,
  isDev: inngestIsDev ? true : env.INNGEST_DEV === "0" ? false : undefined,
  serveOrigin: env.INNGEST_SERVE_ORIGIN,
});

const app = new Hono<{ Variables: ApiEnvVariables }>();

const REQUEST_ID_PATTERN = /^[a-zA-Z0-9_-]{8,128}$/;

function logJson(
  level: "debug" | "info" | "warn" | "error",
  payload: Record<string, unknown>,
) {
  const rank = { debug: 10, info: 20, warn: 30, error: 40 } as const;
  if (rank[level] < rank[env.LOG_LEVEL]) return;
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    service: "stepfield-api",
    ...payload,
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

app.use("*", async (c, next) => {
  const inboundId = c.req.header("x-request-id");
  const requestId =
    inboundId && REQUEST_ID_PATTERN.test(inboundId) ? inboundId : randomUUID();
  c.set("requestId", requestId);
  c.header("x-request-id", requestId);
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "no-referrer");
  if (isProduction) {
    c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  const startMs = performance.now();
  await next();
  const durationMs = Math.round((performance.now() - startMs) * 10) / 10;

  if (c.req.path !== "/health") {
    logJson("info", {
      msg: "http_request",
      requestId,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs,
    });
  }
});

app.use(
  "*",
  cors({
    origin: (origin) => (origin && trustedOrigins.includes(origin) ? origin : null),
    allowHeaders: [
      "Content-Type",
      "Authorization",
      "x-api-key",
      "x-organization-id",
      "x-request-id",
      "DPoP",
      "MCP-Protocol-Version",
    ],
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    exposeHeaders: [
      "Content-Length",
      "WWW-Authenticate",
      "x-request-id",
      "X-RateLimit-Remaining",
    ],
    credentials: true,
    maxAge: 600,
  }),
);

app.onError((err, c) => {
  const requestId = c.get("requestId");
  const pgCode =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code ?? "")
      : typeof err === "object" &&
          err !== null &&
          "cause" in err &&
          typeof (err as { cause?: unknown }).cause === "object" &&
          (err as { cause?: unknown }).cause !== null &&
          "code" in ((err as { cause?: Record<string, unknown> }).cause ?? {})
        ? String((err as { cause?: { code?: unknown } }).cause?.code ?? "")
        : undefined;
  logJson("error", {
    msg: "unhandled_error",
    requestId,
    method: c.req.method,
    path: c.req.path,
    error: err instanceof Error ? err.message : String(err),
    ...(pgCode ? { pgCode } : {}),
  });
  return c.json({ error: { code: "internal_error", message: "Internal server error.", requestId } }, 500);
});

function getRequestHost(hostHeader: string | undefined): string {
  return (hostHeader ?? "").split(":")[0]?.toLowerCase() ?? "";
}

function isAuthFace(hostHeader: string | undefined): boolean {
  if (!isProduction) return true;
  return getRequestHost(hostHeader) === authHost;
}

const inngestServeHost = env.INNGEST_SERVE_ORIGIN
  ? new URL(env.INNGEST_SERVE_ORIGIN).hostname.toLowerCase()
  : null;

function isApiFace(hostHeader: string | undefined): boolean {
  if (!isProduction) return true;
  const host = getRequestHost(hostHeader);
  return host === apiHost || host === "localhost" || host === "127.0.0.1";
}

function isInngestFace(hostHeader: string | undefined): boolean {
  if (isApiFace(hostHeader)) return true;
  const host = getRequestHost(hostHeader);
  return (
    host === "stepfield-api" ||
    host === "host.docker.internal" ||
    (inngestServeHost !== null && host === inngestServeHost)
  );
}

app.get("/health", async (c) => {
  try {
    await dbBundle.ping();
    const [redisPong, telemetryHealth] = await Promise.all([
      redis.ping(),
      telemetry.checkHealth(),
    ]);
    return c.json({
      ok: true,
      service: "stepfield-api",
      postgres: "ok",
      redis: redisPong === "PONG" ? "ok" : redisPong,
      victoriaMetrics: telemetryHealth.metricsOnline
        ? "ok"
        : telemetry.vm.isConfigured()
          ? "unreachable"
          : "unconfigured",
      clickhouse: telemetryHealth.logsOnline
        ? "ok"
        : telemetry.clickhouse.isConfigured()
          ? "unreachable"
          : "unconfigured",
      emailConfigured: Boolean(emailSender),
      vaultConfigured: Boolean(kekRing),
      billingConfigured: dodoBilling.isConfigured(),
      billingEnvironment: env.DODO_PAYMENTS_ENVIRONMENT,
      posthogConfigured: posthog.isEnabled(),
      inngestConfigured: services.inngestEnabled,
      time: new Date().toISOString(),
    });
  } catch (err) {
    logJson("error", {
      msg: "healthcheck_failed",
      error: err instanceof Error ? err.message : String(err),
    });
    return c.json({ ok: false, service: "stepfield-api" }, 503);
  }
});

// Authorization Server face (auth.stepfield.dev)
app.on(["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"], "/api/auth/*", (c) => {
  if (!isAuthFace(c.req.header("host"))) {
    return c.json({ error: "not_found" }, 404);
  }
  return auth.handler(c.req.raw);
});

// Helper to rewrite root RFC 8414 / JWKS discovery paths to Better Auth's `/api/auth` basePath
// so MCP clients probing either root or path-inserted discovery URLs receive 200 OK.
function rewriteWellKnownRequest(req: Request, targetPath: string): Request {
  const url = new URL(req.url);
  url.pathname = targetPath;
  return new Request(url.toString(), {
    method: req.method,
    headers: req.headers,
  });
}

async function handleOAuthMetadataAlias(req: Request): Promise<Response> {
  const direct = await auth.handler(
    rewriteWellKnownRequest(req, "/.well-known/oauth-authorization-server/api/auth"),
  );
  if (direct.ok) return direct;
  return auth.handler(
    rewriteWellKnownRequest(req, "/api/auth/.well-known/oauth-authorization-server"),
  );
}

app.get("/.well-known/oauth-authorization-server", (c) => {
  if (!isAuthFace(c.req.header("host"))) return c.json({ error: "not_found" }, 404);
  return handleOAuthMetadataAlias(c.req.raw);
});

app.get("/.well-known/oauth-authorization-server/*", (c) => {
  if (!isAuthFace(c.req.header("host"))) return c.json({ error: "not_found" }, 404);
  return auth.handler(c.req.raw);
});

app.get("/.well-known/openid-configuration", (c) => {
  if (!isAuthFace(c.req.header("host"))) return c.json({ error: "not_found" }, 404);
  return handleOAuthMetadataAlias(c.req.raw);
});

app.get("/.well-known/openid-configuration/*", (c) => {
  if (!isAuthFace(c.req.header("host"))) return c.json({ error: "not_found" }, 404);
  return handleOAuthMetadataAlias(c.req.raw);
});

app.get("/.well-known/jwks.json", (c) => {
  if (!isAuthFace(c.req.header("host"))) return c.json({ error: "not_found" }, 404);
  return auth.handler(rewriteWellKnownRequest(c.req.raw, "/api/auth/jwks"));
});

// Resource Server face (api.stepfield.dev)
app.get("/.well-known/oauth-protected-resource", (c) => {
  if (!isApiFace(c.req.header("host"))) return c.json({ error: "not_found" }, 404);
  return auth.handler(c.req.raw);
});

app.get("/.well-known/oauth-protected-resource/*", (c) => {
  if (!isApiFace(c.req.header("host"))) return c.json({ error: "not_found" }, 404);
  return auth.handler(c.req.raw);
});

// Inngest durable execution endpoint
app.on(["GET", "POST", "PUT"], "/api/inngest", (c) => {
  if (!isInngestFace(c.req.header("host"))) return c.json({ error: "not_found" }, 404);
  return inngestBundle.handler(c);
});

// Versioned control plane API
const v1Router = createApiV1Router(services, apiOrigin);
app.use("/api/v1/*", async (c, next) => {
  if (!isApiFace(c.req.header("host"))) return c.json({ error: "not_found" }, 404);
  await next();
});
// Enforce bounded request bodies globally (ingest enforces its own streaming MAX_BODY cap).
app.use(
  "/api/v1/webhooks/*",
  bodyLimit({
    maxSize: 2 * 1024 * 1024,
    onError: (c) => c.json({ error: "payload_too_large" }, 413),
  }),
);
app.use("/api/v1/*", async (c, next) => {
  if (c.req.path.startsWith("/api/v1/ingest/") || c.req.path.startsWith("/api/v1/webhooks/")) {
    await next();
    return;
  }
  return bodyLimit({
    maxSize: 4 * 1024 * 1024,
    onError: (ctx) =>
      ctx.json({ error: { code: "payload_too_large", message: "Request body exceeds 4 MiB limit." } }, 413),
  })(c, next);
});
app.route("/api/v1", v1Router);

// Remote MCP Streamable HTTP endpoint (strictly OAuth 2.1 authorized-only + Redis revocation epochs)
const protectedMcpHandler = createStepfieldMcpGuard(
  {
    auth,
    redis,
    resource: env.STEPFIELD_MCP_RESOURCE,
    issuer: authOrigin,
    challengeScopes: MCP_DEFAULT_READ_SCOPES,
  },
  async (request, claims) => handleProtectedMcpRequest(services, request, claims),
);

app.on(["GET", "POST", "DELETE"], "/mcp", (c) => {
  if (!isApiFace(c.req.header("host"))) return c.json({ error: "not_found" }, 404);
  const accept = c.req.header("accept")?.toLowerCase() ?? "";
  const hasAuth = Boolean(c.req.header("authorization"));
  // Guide browser visits directly to the console's OAuth 2.1 MCP setup page
  // while keeping all programmatic / MCP client calls strictly 401 OAuth-challenged.
  if (
    c.req.method === "GET" &&
    !hasAuth &&
    accept.includes("text/html") &&
    !accept.includes("text/event-stream")
  ) {
    return c.redirect(`${consoleOrigin}/oauth/consent`, 302);
  }
  return protectedMcpHandler(c.req.raw);
});

app.notFound((c) => c.json({ error: { code: "not_found", message: "Route not found." } }, 404));

export type AppType = typeof app;

function resolveMigrationsFolder(): string | null {
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(moduleDir, "../../../packages/db/drizzle"),
    resolve(process.cwd(), "packages/db/drizzle"),
    resolve(process.cwd(), "../../packages/db/drizzle"),
  ];
  for (const dir of candidates) {
    if (existsSync(resolve(dir, "meta/_journal.json"))) {
      return dir;
    }
  }
  return null;
}

if (env.STEPFIELD_AUTO_MIGRATE) {
  const migrationsFolder = resolveMigrationsFolder();
  if (migrationsFolder) {
    try {
      const result = await dbBundle.migrate(migrationsFolder);
      logJson("info", {
        msg: "db_migrations_ready",
        migrationsFolder,
        baselined: result.baselined,
      });
    } catch (err) {
      if (!isProduction && err instanceof Error && err.message.includes("ECONNREFUSED") &&
          ["127.0.0.1", "localhost", "[::1]"].includes(new URL(env.DATABASE_URL).hostname)) {
        console.error("Local PostgreSQL is unavailable. Start Docker, run pnpm dev:infra, then restart pnpm dev.");
      }
      logJson("error", {
        msg: "db_migrations_failed",
        migrationsFolder,
        error: err instanceof Error ? err.message : String(err),
      });
      await Promise.allSettled([dbBundle.close(), redis.quit()]);
      process.exit(1);
    }
  } else {
    logJson("warn", { msg: "db_migrations_folder_not_found" });
  }
}

if (telemetry.clickhouse.isConfigured()) {
  try {
    const chReady = await telemetry.clickhouse.ensureSchema();
    logJson(chReady ? "info" : "warn", {
      msg: chReady ? "clickhouse_schema_ready" : "clickhouse_schema_unavailable",
    });
  } catch (err) {
    logJson("warn", {
      msg: "clickhouse_schema_init_skipped",
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

// Self-hosted background polling loop when Inngest cron isn't configured (Redis-locked across replicas)
const timers: NodeJS.Timeout[] = [];
const inFlight = new Set<Promise<unknown>>();
function periodic(name: string, ms: number, task: () => Promise<unknown>) {
  let busy = false;
  const run = () => {
    if (busy) return;
    busy = true;
    const job = task()
      .catch(() => logJson("warn", { msg: name + "_failed" }))
      .finally(() => {
        busy = false;
        inFlight.delete(job);
      });
    inFlight.add(job);
  };
  timers.push(setInterval(run, ms));
  if (worker) run();
}
if (worker && services.inngestEnabled)
  throw new Error("Choose either Inngest scheduling or a dedicated worker.");
if (!services.inngestEnabled && !services.backgroundPollingExternal) {
  periodic("alerts", 60000, () => evaluateAlerts(services));
  if (telemetry.vm.isConfigured() || telemetry.clickhouse.isConfigured()) {
    periodic("poll", 30_000, () => pollDueOrganizationsTelemetry(services));
    if (!worker) {
      const bootTimer = setTimeout(() => {
        void pollDueOrganizationsTelemetry(services).catch(() =>
          logJson("warn", { msg: "startup_poll_failed" }),
        );
      }, 5_000);
      bootTimer.unref();
      timers.push(bootTimer);
    }
  }
  const days = services.backfillDays;
  if (days) periodic("backfill", 600000, () => backfillProviderMetrics(services, days));
}
if (worker) logJson("info", { msg: "telemetry_worker_started" });
const server = worker
  ? null
  : serve(
      {
        fetch: app.fetch,
        hostname: env.HOST,
        port: env.PORT,
      },
      (info) => {
        logJson("info", {
          msg: "listening",
          url: `http://${info.address}:${info.port}`,
          authHost,
          apiHost,
          mcpResource: env.STEPFIELD_MCP_RESOURCE,
          emailConfigured: Boolean(emailSender),
          vaultConfigured: Boolean(kekRing),
          billingConfigured: dodoBilling.isConfigured(),
          billingEnvironment: env.DODO_PAYMENTS_ENVIRONMENT,
          inngestConfigured: services.inngestEnabled,
        });
      },
    );

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logJson("info", { msg: "shutdown_start", signal });

  const forceExit = setTimeout(() => {
    logJson("warn", { msg: "shutdown_forced" });
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  timers.forEach((timer) => clearInterval(timer));
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  await Promise.allSettled([...inFlight, subscriber?.quit(), posthog.shutdown()]);
  await Promise.allSettled([dbBundle.close(), redis.quit()]);
  clearTimeout(forceExit);
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
