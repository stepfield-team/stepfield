import { randomUUID } from "node:crypto";
import tls from "node:tls";
import type { ProviderId } from "@stepfield/contracts";
import { projectServices, services, syntheticProbes } from "@stepfield/db/schema";
import { and, eq, inArray } from "@stepfield/db/operators";
import type { NormalizedMetricPoint } from "@stepfield/telemetry";
import type { ApiServices } from "../context";
import { assertSafePublicUrl, isSafePublicHostname } from "../lib/safe-url";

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
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (!isSafePublicHostname(host) || SKIP_PROBE_HOSTS.has(host)) {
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
function checkSslDaysRemaining(
  connectHost: string,
  port = 443,
  sniServername?: string,
): Promise<number | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val: number | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const socket = tls.connect(
      {
        host: connectHost,
        port,
        servername: sniServername ?? connectHost,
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
  // Verify DNS resolution strictly targets public unicast IPs before any TLS/HTTP socket opens.
  let safeTarget: Awaited<ReturnType<typeof assertSafePublicUrl>>;
  try {
    safeTarget = await assertSafePublicUrl(url.toString(), {
      allowHttp: true,
      allowIpLiterals: false,
    });
  } catch {
    return {
      statusCode: null,
      ttfbMs: null,
      sslDaysRemaining: null,
      ok: false,
      errorCode: "blocked_private_host",
    };
  }

  const started = Date.now();
  const sslPromise =
    url.protocol === "https:"
      ? checkSslDaysRemaining(safeTarget.resolvedAddress, url.port ? Number(url.port) : 443, url.hostname)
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
      if (
        s.kind === "repo" ||
        s.kind === "database" ||
        s.kind === "db_proxy" ||
        s.kind === "cache" ||
        s.kind === "queue" ||
        s.kind === "worker" ||
        s.kind === "observability" ||
        s.provider === "inngest" ||
        s.provider === "trigger_dev"
      ) {
        return false;
      }
      return Boolean(isProbeablePublicUrl(s.url));
    })
    .slice(0, 20);

  if (targets.length === 0) return { probed: 0, failures: 0 };

  let probed = 0;
  let failures = 0;
  const now = new Date();
  const nowMs = now.getTime();
  const vmPoints: NormalizedMetricPoint[] = [];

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

        const labels = {
          org_id: organizationId,
          project_id: svc.projectId ?? "",
          service_id: svc.id,
          provider: svc.provider as ProviderId,
          service_kind: svc.kind,
        };
        vmPoints.push({
          metric: "sf_synthetic_ok",
          value: result.ok ? 1 : 0,
          timestampMs: nowMs,
          labels,
        });
        if (result.ttfbMs !== null) {
          vmPoints.push({
            metric: "sf_synthetic_ttfb_ms",
            value: result.ttfbMs,
            timestampMs: nowMs,
            labels,
          });
        }
        if (result.sslDaysRemaining !== null) {
          vmPoints.push({
            metric: "sf_synthetic_ssl_days",
            value: result.sslDaysRemaining,
            timestampMs: nowMs,
            labels,
          });
        }
      }),
    );
  }

  if (vmPoints.length > 0 && api.telemetry.vm.isConfigured()) {
    await api.telemetry.vm.writeMetrics(vmPoints).catch(() => 0);
  }

  return { probed, failures };
}
