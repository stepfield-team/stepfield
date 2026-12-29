import { randomUUID } from "node:crypto";
import tls from "node:tls";
import { analyticsSnapshots, projectServices, services, syntheticProbes } from "@stepfield/db/schema";
import { and, eq, inArray } from "@stepfield/db/operators";
import type { ApiServices } from "../context";

const SKIP_PROBE_HOSTS = new Set([
  "console.neon.tech",
  "supabase.com",
  "railway.com",
  "dashboard.render.com",
  "cloud.trigger.dev",
  "github.com",
  "app.posthog.com",
  "us.posthog.com",
  "eu.posthog.com",
  "sentry.io",
  "uptime.betterstack.com",
  "resend.com",
  "analytics.google.com",
]);

function isProbeablePublicUrl(raw: string | null): URL | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      SKIP_PROBE_HOSTS.has(host)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Lightweight, strictly read-only TLS handshake inspecting only `valid_to`
 * so Stepfield warns users weeks before a production certificate expires.
 */
function checkSslDaysRemaining(hostname: string, port = 443): Promise<number | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val: number | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const socket = tls.connect(
      {
        host: hostname,
        port,
        servername: hostname,
        rejectUnauthorized: false,
      },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          socket.end();
          if (!cert?.valid_to) {
            done(null);
            return;
          }
          const expMs = Date.parse(cert.valid_to);
          if (Number.isNaN(expMs)) {
            done(null);
            return;
          }
          done(Math.floor((expMs - Date.now()) / 86_400_000));
        } catch {
          socket.destroy();
          done(null);
        }
      },
    );

    socket.setTimeout(1800, () => {
      socket.destroy();
      done(null);
    });
    socket.on("error", () => {
      socket.destroy();
      done(null);
    });
  });
}

async function probeSingleUrl(url: URL): Promise<{
  statusCode: number | null;
  ttfbMs: number | null;
  sslDaysRemaining: number | null;
  ok: boolean;
  errorCode: string | null;
}> {
  const started = Date.now();
  const sslPromise =
    url.protocol === "https:"
      ? checkSslDaysRemaining(url.hostname, url.port ? Number(url.port) : 443)
      : Promise.resolve(null);

  try {
    const res = await fetch(url.toString(), {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(3500),
      headers: {
        "User-Agent": "Stepfield-Synthetic-Probe/1.0 (+https://stepfield.dev)",
      },
    });
    const ttfbMs = Math.max(1, Date.now() - started);
    const sslDaysRemaining = await sslPromise;
    const vercelErr = (res.headers.get("x-vercel-error") ?? "").toUpperCase();
    const edgePaused =
      vercelErr.includes("PAUSED") ||
      vercelErr.includes("DISABLED") ||
      vercelErr.includes("BLOCKED");

    const ok = res.status > 0 && res.status < 500 && res.status !== 402 && !edgePaused;
    const errorCode = edgePaused
      ? vercelErr.toLowerCase()
      : res.status === 402
        ? "payment_required"
        : res.status >= 500
          ? `http_${res.status}`
          : null;

    return {
      statusCode: res.status,
      ttfbMs,
      sslDaysRemaining,
      ok,
      errorCode,
    };
  } catch (err) {
    const ttfbMs = Math.max(1, Date.now() - started);
    const sslDaysRemaining = await sslPromise;
    const msg = err instanceof Error ? err.name || err.message : "probe_failed";
    return {
      statusCode: null,
      ttfbMs,
      sslDaysRemaining,
      ok: false,
      errorCode: /abort|timeout/i.test(msg) ? "timeout" : "unreachable",
    };
  }
}

/**
 * Runs strictly read-only synthetic `HEAD` + TLS expiry probes across all mapped
 * public services in an organization (excluding paused services & provider dashboards).
 */
export async function runOrganizationSyntheticProbes(
  api: ApiServices,
  organizationId: string,
): Promise<{ probed: number; failures: number }> {
  const mappedLinks = await api.db
    .select({ serviceId: projectServices.serviceId })
    .from(projectServices)
    .where(eq(projectServices.organizationId, organizationId));
  const mappedIds = Array.from(new Set(mappedLinks.map((r) => r.serviceId)));
  if (mappedIds.length === 0) return { probed: 0, failures: 0 };

  const orgSvcs = await api.db
    .select()
    .from(services)
    .where(and(eq(services.organizationId, organizationId), inArray(services.id, mappedIds)));

  const targets = orgSvcs
    .filter((s) => {
      const cfg = (s.config ?? {}) as Record<string, unknown>;
      if (cfg.syntheticProbesPaused === true) return false;
      if (s.kind === "repo" || s.kind === "database" || s.kind === "cache" || s.kind === "observability") {
        return false;
      }
      return Boolean(isProbeablePublicUrl(s.url));
    })
    .slice(0, 20);

  if (targets.length === 0) return { probed: 0, failures: 0 };

  let probed = 0;
  let failures = 0;
  const now = new Date();
  const hourStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours()),
  );
  const hourEnd = new Date(hourStart.getTime() + 3_600_000);

  // Bounded concurrency of 5 so probes never spike outbound sockets
  for (let i = 0; i < targets.length; i += 5) {
    const batch = targets.slice(i, i + 5);
    await Promise.all(
      batch.map(async (svc) => {
        const parsedUrl = isProbeablePublicUrl(svc.url);
        if (!parsedUrl) return;
        const result = await probeSingleUrl(parsedUrl);
        probed++;
        if (!result.ok) failures++;

        await api.db.insert(syntheticProbes).values({
          id: randomUUID(),
          organizationId,
          projectId: svc.projectId,
          serviceId: svc.id,
          url: parsedUrl.toString(),
          statusCode: result.statusCode,
          ttfbMs: result.ttfbMs,
          sslDaysRemaining: result.sslDaysRemaining,
          ok: result.ok,
          errorCode: result.errorCode,
          checkedAt: now,
        });

        await api.db
          .insert(analyticsSnapshots)
          .values({
            id: randomUUID(),
            organizationId,
            projectId: svc.projectId,
            serviceId: svc.id,
            providerConnectionId: svc.providerConnectionId,
            provider: svc.provider,
            category: "synthetic",
            bucketStart: hourStart,
            bucketEnd: hourEnd,
            metrics: {
              checks: 1,
              okChecks: result.ok ? 1 : 0,
              uptimePct: result.ok ? 100 : 0,
              ttfbMs: result.ttfbMs ?? 0,
              ...(result.sslDaysRemaining !== null
                ? { sslDaysRemaining: result.sslDaysRemaining }
                : {}),
            },
          })
          .onConflictDoUpdate({
            target: [
              analyticsSnapshots.organizationId,
              analyticsSnapshots.provider,
              analyticsSnapshots.serviceId,
              analyticsSnapshots.category,
              analyticsSnapshots.bucketStart,
            ],
            set: {
              projectId: svc.projectId,
              metrics: {
                checks: 1,
                okChecks: result.ok ? 1 : 0,
                uptimePct: result.ok ? 100 : 0,
                ttfbMs: result.ttfbMs ?? 0,
                ...(result.sslDaysRemaining !== null
                  ? { sslDaysRemaining: result.sslDaysRemaining }
                  : {}),
              },
              recordedAt: now,
            },
          });
      }),
    );
  }

  return { probed, failures };
}
