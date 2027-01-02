import { basicAuthHeaders, bearerHeaders, providerFetch, safeIsoDate } from "../http";
import type {
  ConnectorAnalyticsSample,
  ConnectorCredentials,
  ConnectorLogEntry,
  ConnectorSpendSample,
  ConnectorVerifyResult,
  ProviderConnector,
  SyncedDeployment,
  SyncedService,
} from "../types";

const SUPABASE_API = "https://api.supabase.com/v1";
const NEON_API = "https://console.neon.tech/api/v2";
const UPSTASH_API = "https://api.upstash.com/v2";
const INNGEST_API = "https://api.inngest.com/v2";
const TRIGGER_API = "https://api.trigger.dev/api/v1";

export function createSupabaseConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "supabase",
    fetchImpl,
    capabilities: {
      canFetchAnalytics: true,
      canFetchSpend: true,
      canTailLogs: true,
    },

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const res = await providerFetch(fetchImpl, `${SUPABASE_API}/projects`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) {
        return { ok: false, message: `Supabase Management API returned ${res.status}` };
      }
      const projects = (await res.json()) as Array<{
        id?: string;
        name?: string;
        organization_id?: string;
      }>;
      const first = projects[0];
      let externalAccountId = first?.organization_id ?? first?.id;
      let label = `${projects.length} project${projects.length === 1 ? "" : "s"}`;
      try {
        const orgRes = await providerFetch(fetchImpl, `${SUPABASE_API}/organizations`, {
          headers: bearerHeaders(creds.token),
        });
        if (orgRes.ok) {
          const orgs = (await orgRes.json()) as Array<{ id?: string; slug?: string; name?: string }>;
          const matchedOrg =
            (first?.organization_id
              ? orgs.find((o) => o.id === first.organization_id || o.slug === first.organization_id)
              : undefined) ?? orgs[0];
          if (!externalAccountId) {
            externalAccountId = matchedOrg?.id ?? matchedOrg?.slug;
          }
          if (matchedOrg?.name?.trim()) {
            label = matchedOrg.name.trim();
          }
        }
      } catch {
        // Non-fatal: keep project count label if /organizations scope isn't granted.
      }
      return {
        ok: true,
        externalAccountId: externalAccountId ?? undefined,
        accountLabel: label,
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const res = await providerFetch(fetchImpl, `${SUPABASE_API}/projects`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) throw new Error(`Supabase listResources failed (${res.status})`);
      const projects = (await res.json()) as Array<{
        id: string;
        name: string;
        region?: string;
        status?: string;
        organization_id?: string;
        database?: { version?: string };
      }>;
      return projects.map((proj) => {
        const raw = (proj.status ?? "").toUpperCase();
        let status: SyncedService["status"] = "unknown";
        let healthCode: string | null = null;
        let healthReason: string | null = null;

        if (raw === "ACTIVE_HEALTHY") {
          status = "healthy";
        } else if (
          raw === "INACTIVE" ||
          raw === "PAUSED" ||
          raw === "PAUSED_HEALTHY" ||
          raw === "PAUSING"
        ) {
          status = "down";
          healthCode = "paused";
          healthReason = "Supabase project paused (inactivity or plan limit)";
        } else if (
          raw === "RESTORE_FAILED" ||
          raw === "PAUSE_FAILED" ||
          raw === "INIT_FAILED" ||
          raw === "GOING_DOWN" ||
          raw === "REMOVED"
        ) {
          status = "down";
          healthCode = "stopped";
          healthReason = `Supabase project ${raw.toLowerCase().replaceAll("_", " ")}`;
        } else if (
          raw === "ACTIVE_UNHEALTHY" ||
          raw === "COMING_UP" ||
          raw === "RESTORING" ||
          raw === "UPGRADING" ||
          raw === "RESIZING"
        ) {
          status = "degraded";
          healthCode = "degraded";
          healthReason = `Supabase project ${raw.toLowerCase().replaceAll("_", " ")}`;
        }

        return {
          externalId: proj.id,
          name: proj.name,
          kind: "database",
          url: `https://supabase.com/dashboard/project/${proj.id}`,
          region: proj.region ?? null,
          status,
          metadata: {
            status: proj.status ?? null,
            healthCode,
            healthReason,
            organizationId: proj.organization_id ?? null,
            pgVersion: proj.database?.version ?? null,
          },
        };
      });
    },

    async listDeployments() {
      return [];
    },
    async tailLogs(creds, options): Promise<ConnectorLogEntry[]> {
      const ref = options?.resourceId ?? creds.projectRef;
      if (!ref) return [];
      const limit = Math.min(options?.limit ?? 60, 150);
      try {
        const sinceClause =
          options?.since && !Number.isNaN(options.since.getTime())
            ? ` AND timestamp >= ${Math.floor(options.since.getTime() * 1000)}`
            : "";
        const sql = `SELECT id, timestamp, event_message, metadata FROM logs WHERE source_name IN ('postgres_logs', 'edge_logs')${sinceClause} ORDER BY timestamp DESC LIMIT ${limit}`;
        const qs = new URLSearchParams({ sql });
        const res = await providerFetch(
          fetchImpl,
          `${SUPABASE_API}/projects/${encodeURIComponent(ref)}/analytics/endpoints/logs?${qs.toString()}`,
          { headers: bearerHeaders(creds.token) },
        );
        if (!res.ok) return [];
        const body = (await res.json().catch(() => null)) as {
          result?: Array<{
            id?: string;
            timestamp?: number | string;
            event_message?: string;
            metadata?: unknown;
          }>;
        } | null;
        return (body?.result ?? []).map((row, idx) => {
          let msg = row.event_message ?? "";
          const metaObj = Array.isArray(row.metadata)
            ? (row.metadata[0] as Record<string, unknown> | undefined)
            : row.metadata && typeof row.metadata === "object"
              ? (row.metadata as Record<string, unknown>)
              : undefined;
          if (metaObj && !msg.trimStart().startsWith("{")) {
            const reqArr = Array.isArray(metaObj.request) ? metaObj.request[0] : metaObj.request;
            const resArr = Array.isArray(metaObj.response) ? metaObj.response[0] : metaObj.response;
            const req = reqArr && typeof reqArr === "object" ? (reqArr as Record<string, unknown>) : null;
            const resp = resArr && typeof resArr === "object" ? (resArr as Record<string, unknown>) : null;
            const method = typeof req?.method === "string" ? req.method : null;
            const path = typeof req?.path === "string" ? req.path : typeof req?.url === "string" ? req.url : null;
            const status = Number(resp?.status_code ?? resp?.status ?? NaN);
            if (method && path && Number.isInteger(status) && status >= 100 && status <= 599) {
              const dur =
                typeof resp?.origin_time === "number"
                  ? resp.origin_time
                  : typeof metaObj.duration_ms === "number"
                    ? metaObj.duration_ms
                    : null;
              msg = JSON.stringify({
                method,
                path,
                status,
                durationMs: dur,
                message: msg,
              });
            }
          }

          const lower = msg.toLowerCase();
          let tsMs: number = NaN;
          if (typeof row.timestamp === "number" || (typeof row.timestamp === "string" && /^\d+(?:\.\d+)?$/.test(row.timestamp))) {
            const n = Number(row.timestamp);
            tsMs = n > 1e17 ? n / 1e6 : n > 1e14 ? n / 1e3 : n > 1e11 ? n : n > 1e9 ? n * 1000 : NaN;
          } else if (typeof row.timestamp === "string") {
            tsMs = Date.parse(row.timestamp);
          }
          const tsVal = Number.isFinite(tsMs) ? new Date(tsMs) : new Date();
          return {
            id: row.id ?? `supa-log-${ref}-${idx}`,
            timestamp: Number.isNaN(tsVal.getTime()) ? new Date().toISOString() : tsVal.toISOString(),
            level: /\b(error|fatal|panic)\b/.test(lower)
              ? "error"
              : /\bwarn/.test(lower)
                ? "warn"
                : "info",
            serviceName: ref,
            deploymentId: null,
            message: msg,
          };
        });
      } catch {
        return [];
      }
    },

    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const refs = (options.resourceIds ?? []).slice(0, 6);
      if (refs.length === 0) return [];
      const out: ConnectorAnalyticsSample[] = [];
      const now = new Date();
      const bucketStart = new Date(Math.floor(now.getTime() / 300_000) * 300_000);
      const bucketEnd = new Date(bucketStart.getTime() + 300_000);

      for (const ref of refs) {
        try {
          const [promRes, advRes] = await Promise.allSettled([
            providerFetch(
              fetchImpl,
              `${SUPABASE_API}/projects/${encodeURIComponent(ref)}/analytics/metrics`,
              { headers: bearerHeaders(creds.token) },
            ),
            providerFetch(
              fetchImpl,
              `${SUPABASE_API}/projects/${encodeURIComponent(ref)}/advisors/performance`,
              { headers: bearerHeaders(creds.token) },
            ),
          ]);

          const metrics: Record<string, number> = {};

          if (promRes.status === "fulfilled" && promRes.value.ok) {
            const text = await promRes.value.text();
            if (text) {
              const readMetricSum = (name: string, labelFilter?: string): number | null => {
                const re = new RegExp(`^${name}(?:\\{([^}]*)\\})?\\s+([0-9eE.+\\-]+)`, "gm");
                let total = 0;
                let hits = 0;
                let m: RegExpExecArray | null;
                while ((m = re.exec(text)) !== null) {
                  if (labelFilter && !(m[1] ?? "").includes(labelFilter)) continue;
                  const v = Number(m[2]);
                  if (Number.isFinite(v)) {
                    total += v;
                    hits++;
                  }
                }
                return hits > 0 ? total : null;
              };

              const activeConnections = readMetricSum("pg_stat_database_numbackends");
              const maxConnections = readMetricSum("pg_settings_max_connections");
              const blksHit = readMetricSum("pg_stat_database_blks_hit");
              const blksRead = readMetricSum("pg_stat_database_blks_read");
              const dbSizeBytes = readMetricSum("pg_database_size_bytes");
              const deadlocks = readMetricSum("pg_stat_database_deadlocks");
              const seqScans = readMetricSum("pg_stat_user_tables_seq_scan");
              const memTotal = readMetricSum("node_memory_MemTotal_bytes");
              const memAvail = readMetricSum("node_memory_MemAvailable_bytes");
              const fsTotal = readMetricSum("node_filesystem_size_bytes");
              const fsAvail = readMetricSum("node_filesystem_avail_bytes");
              const cpuIdle = readMetricSum("node_cpu_seconds_total", 'mode="idle"');
              const cpuAll = readMetricSum("node_cpu_seconds_total");
              const diskIops =
                (readMetricSum("node_disk_reads_completed_total") ?? 0) +
                (readMetricSum("node_disk_writes_completed_total") ?? 0);

              const cacheHitRatioPct =
                blksHit !== null && blksRead !== null && blksHit + blksRead > 0
                  ? Number(((blksHit / (blksHit + blksRead)) * 100).toFixed(1))
                  : null;

              if (activeConnections !== null) metrics.activeConnections = Math.round(activeConnections);
              if (maxConnections !== null && maxConnections > 0) metrics.maxConnections = Math.round(maxConnections);
              if (cacheHitRatioPct !== null) metrics.cacheHitRatioPct = cacheHitRatioPct;
              if (dbSizeBytes !== null) {
                metrics.storageBytes = Math.round(dbSizeBytes);
                metrics.storageMb = Math.round(dbSizeBytes / (1024 * 1024));
              }
              if (deadlocks !== null) metrics.deadlocks = Math.round(deadlocks);
              if (seqScans !== null) metrics.seqScans = Math.round(seqScans);
              if (memTotal !== null && memTotal > 0 && memAvail !== null) {
                metrics.memoryPct = Number((((memTotal - memAvail) / memTotal) * 100).toFixed(1));
                metrics.memoryBytes = Math.round(memTotal - memAvail);
              }
              if (fsTotal !== null && fsTotal > 0 && fsAvail !== null) {
                metrics.diskPct = Number((((fsTotal - fsAvail) / fsTotal) * 100).toFixed(1));
              }
              if (cpuAll !== null && cpuAll > 0 && cpuIdle !== null) {
                metrics.cpuPct = Number(
                  Math.max(0, Math.min(100, ((cpuAll - cpuIdle) / cpuAll) * 100)).toFixed(1),
                );
              }
              if (diskIops > 0) metrics.diskIops = Math.round(diskIops);
            }
          }

          if (advRes.status === "fulfilled" && advRes.value.ok) {
            const advBody = (await advRes.value.json().catch(() => null)) as {
              lints?: unknown[];
            } | null;
            if (Array.isArray(advBody?.lints)) {
              metrics.advisorsCount = advBody.lints.length;
            }
          }

          if (Object.keys(metrics).length > 0) {
            out.push({
              serviceExternalId: ref,
              category: "database",
              bucketStart,
              bucketEnd,
              metrics,
            });
          }
        } catch {
          // Gracefully skip if token lacks Prometheus/advisor access.
        }
      }
      return out;
    },

    async fetchSpend(creds, options): Promise<ConnectorSpendSample[]> {
      try {
        const res = await providerFetch(fetchImpl, `${SUPABASE_API}/organizations`, {
          headers: bearerHeaders(creds.token),
        });
        if (!res.ok) return [];
        const orgs = (await res.json().catch(() => [])) as Array<{
          id?: string;
          name?: string;
          plan?: string;
        }>;
        const org = orgs[0];
        const rawPlan = (org?.plan ?? "free").toLowerCase();
        const baseMap: Record<string, { name: string; cents: number; tier: "free" | "paid" }> = {
          free: { name: "Free", cents: 0, tier: "free" },
          pro: { name: "Pro", cents: 2500, tier: "paid" },
          team: { name: "Team", cents: 59900, tier: "paid" },
          enterprise: { name: "Enterprise", cents: 0, tier: "paid" },
        };
        const info = baseMap[rawPlan] ?? {
          name: rawPlan.charAt(0).toUpperCase() + rawPlan.slice(1),
          cents: 0,
          tier: rawPlan === "free" ? "free" : "paid",
        };
        return [
          {
            serviceExternalId: null,
            periodStart: options.since,
            periodEnd: options.until,
            currency: "USD",
            amountCents: info.cents,
            breakdown: {
              planName: info.name,
              planTier: info.tier,
              baseMonthlyCents: info.cents,
              usageCents: 0,
              overageCents: 0,
              billingCycle: "monthly",
              statusNote:
                info.tier === "free"
                  ? "Free tier — projects pause on inactivity or quota cap"
                  : "Base plan fee (compute/storage add-ons billed by Supabase)",
              source: "plan_detected",
            },
          },
        ];
      } catch {
        return [];
      }
    },

    verifyWebhook() {
      return false;
    },
  };
}

export function createNeonConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  function neonUrl(path: string, creds: ConnectorCredentials): string {
    const orgId = creds.orgSlug ?? creds.teamId;
    if (!orgId) return `${NEON_API}${path}`;
    const sep = path.includes("?") ? "&" : "?";
    return `${NEON_API}${path}${sep}org_id=${encodeURIComponent(orgId)}`;
  }

  return {
    provider: "neon",
    fetchImpl,
    capabilities: {
      canFetchAnalytics: true,
      canFetchSpend: true,
    },

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const res = await providerFetch(fetchImpl, neonUrl("/projects?limit=5", creds), {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) {
        return { ok: false, message: `Neon API returned ${res.status}` };
      }
      const data = (await res.json()) as {
        projects?: Array<{ id?: string; name?: string; org_id?: string }>;
      };
      const first = data.projects?.[0];
      let externalAccountId = creds.orgSlug ?? first?.org_id ?? first?.id;
      let label = first?.name
        ? `${first.name} (+${Math.max(0, (data.projects?.length ?? 1) - 1)})`
        : "Neon workspace";
      try {
        const meRes = await providerFetch(fetchImpl, `${NEON_API}/users/me`, {
          headers: bearerHeaders(creds.token),
        });
        if (meRes.ok) {
          const me = (await meRes.json()) as {
            id?: string;
            name?: string;
            email?: string;
            login?: string;
          };
          if (!externalAccountId && me.id) externalAccountId = me.id;
          const fullName = me.name?.trim() || me.login?.trim() || me.email?.trim();
          if (fullName) label = fullName;
        }
      } catch {
        // Non-fatal: fall back to project name label.
      }
      return {
        ok: true,
        externalAccountId: externalAccountId ?? undefined,
        accountLabel: label,
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const res = await providerFetch(fetchImpl, neonUrl("/projects?limit=50", creds), {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) throw new Error(`Neon listResources failed (${res.status})`);
      type NeonProjectQuota = {
        active_time_seconds?: number;
        compute_time_seconds?: number;
        written_data_bytes?: number;
        data_transfer_bytes?: number;
        logical_size_bytes?: number;
      };
      type NeonProjectPayload = {
        id: string;
        name: string;
        region_id?: string;
        pg_version?: number;
        platform_id?: string;
        state?: string;
        suspended?: boolean;
        quota_exceeded?: boolean;
        quota_reset_at?: string | null;
        consumption_period_end?: string | null;
        active_time_seconds?: number;
        compute_time_seconds?: number;
        written_data_bytes?: number;
        data_transfer_bytes?: number;
        synthetic_storage_size?: number;
        settings?: { quota?: NeonProjectQuota };
      };
      const data = (await res.json()) as { projects?: NeonProjectPayload[] };
      const projects = data.projects ?? [];

      // Inspect project endpoints & full project details in bounded parallel batches to catch
      // disabled/suspended endpoints and exhausted Free/Pro compute, storage, or transfer quotas.
      const inspectProject = async (proj: NeonProjectPayload): Promise<SyncedService> => {
        let fullProj: NeonProjectPayload = proj;
        let endpoints: Array<{
          id?: string;
          type?: string;
          current_state?: string;
          disabled?: boolean;
          suspended?: boolean;
          autoscaling_limit_min_cu?: number;
          autoscaling_limit_max_cu?: number;
        }> = [];
        let branchLogicalBytes = 0;

        const [detailRes, epRes, brRes] = await Promise.allSettled([
          providerFetch(fetchImpl, neonUrl(`/projects/${encodeURIComponent(proj.id)}`, creds), {
            headers: bearerHeaders(creds.token),
          }),
          providerFetch(
            fetchImpl,
            neonUrl(`/projects/${encodeURIComponent(proj.id)}/endpoints`, creds),
            { headers: bearerHeaders(creds.token) },
          ),
          providerFetch(
            fetchImpl,
            neonUrl(`/projects/${encodeURIComponent(proj.id)}/branches`, creds),
            { headers: bearerHeaders(creds.token) },
          ),
        ]);

        if (detailRes.status === "fulfilled" && detailRes.value.ok) {
          const detailBody = (await detailRes.value.json().catch(() => null)) as {
            project?: NeonProjectPayload;
          } | null;
          if (detailBody?.project) {
            fullProj = { ...proj, ...detailBody.project };
          }
        }

        if (epRes.status === "fulfilled" && epRes.value.ok) {
          const epBody = (await epRes.value.json().catch(() => null)) as {
            endpoints?: typeof endpoints;
          } | null;
          if (Array.isArray(epBody?.endpoints)) {
            endpoints = epBody.endpoints;
          }
        }

        if (brRes.status === "fulfilled" && brRes.value.ok) {
          const brBody = (await brRes.value.json().catch(() => null)) as {
            branches?: Array<{ logical_size?: number }>;
          } | null;
          for (const br of brBody?.branches ?? []) {
            if (typeof br.logical_size === "number" && br.logical_size > 0) {
              branchLogicalBytes += br.logical_size;
            }
          }
        }

        const effectiveStorageBytes =
          (fullProj.synthetic_storage_size ?? 0) > 0
            ? fullProj.synthetic_storage_size!
            : branchLogicalBytes > 0
              ? branchLogicalBytes
              : (fullProj.written_data_bytes ?? 0);

        const quota = fullProj.settings?.quota ?? {};
        const checks: Array<{ label: string; used: number; limit: number }> = [
          {
            label: "compute time",
            used: fullProj.compute_time_seconds ?? 0,
            limit: quota.compute_time_seconds ?? 0,
          },
          {
            label: "active compute hours",
            used: fullProj.active_time_seconds ?? 0,
            limit: quota.active_time_seconds ?? 0,
          },
          {
            label: "written data",
            used: fullProj.written_data_bytes ?? 0,
            limit: quota.written_data_bytes ?? 0,
          },
          {
            label: "data transfer",
            used: fullProj.data_transfer_bytes ?? 0,
            limit: quota.data_transfer_bytes ?? 0,
          },
          {
            label: "storage",
            used: fullProj.synthetic_storage_size ?? 0,
            limit: quota.logical_size_bytes ?? 0,
          },
        ];

        const exceeded = checks.find((c) => c.limit > 0 && c.used >= c.limit);
        const nearLimit = checks.find((c) => c.limit > 0 && c.used / c.limit >= 0.85);
        const rwEndpoints = endpoints.filter((e) => (e.type ?? "read_write") === "read_write");
        const primaryDisabled =
          rwEndpoints.length > 0 && rwEndpoints.every((e) => Boolean(e.disabled));
        const anyDisabled = endpoints.some((e) => Boolean(e.disabled));
        const allSuspendedExplicit =
          endpoints.length > 0 &&
          endpoints.every(
            (e) =>
              Boolean(e.suspended) ||
              (e.current_state ?? "").toLowerCase() === "suspended",
          );
        const rawState = (fullProj.state ?? "").toLowerCase();

        let status: SyncedService["status"] = "healthy";
        let healthCode: string | null = null;
        let healthReason: string | null = null;

        if (exceeded) {
          status = "down";
          healthCode = "quota_exceeded";
          healthReason = `Neon ${exceeded.label} quota exceeded — computes suspended`;
        } else if (fullProj.quota_exceeded) {
          status = "down";
          healthCode = "quota_exceeded";
          healthReason = "Neon project quota exceeded — database stopped";
        } else if (primaryDisabled) {
          status = "down";
          healthCode = "disabled";
          healthReason = "Neon compute endpoint disabled (quota limit or manual stop)";
        } else if (
          fullProj.suspended ||
          rawState === "suspended" ||
          rawState === "quota_exceeded" ||
          allSuspendedExplicit
        ) {
          status = "down";
          healthCode = "suspended";
          healthReason = "Neon database suspended (free limit or quota reached)";
        } else if (anyDisabled) {
          status = "degraded";
          healthCode = "disabled";
          healthReason = "One or more Neon compute endpoints are disabled";
        } else if (nearLimit) {
          const pct = Math.round((nearLimit.used / nearLimit.limit) * 100);
          status = "degraded";
          healthCode = "near_limit";
          healthReason = `Approaching Neon ${nearLimit.label} limit (${pct}%)`;
        }

        return {
          externalId: fullProj.id,
          name: fullProj.name,
          kind: "database",
          url: `https://console.neon.tech/app/projects/${fullProj.id}`,
          region: fullProj.region_id ?? null,
          status,
          metadata: {
            pgVersion: fullProj.pg_version ?? null,
            platform: fullProj.platform_id ?? null,
            state: fullProj.state ?? null,
            endpointsDisabled: primaryDisabled || anyDisabled,
            quotaResetAt: fullProj.consumption_period_end ?? fullProj.quota_reset_at ?? null,
            computeTimeSeconds: fullProj.compute_time_seconds ?? null,
            computeLimitSeconds: quota.compute_time_seconds ?? null,
            activeTimeSeconds: fullProj.active_time_seconds ?? null,
            activeTimeLimitSeconds: quota.active_time_seconds ?? null,
            storageBytes: effectiveStorageBytes > 0 ? effectiveStorageBytes : (fullProj.synthetic_storage_size ?? null),
            storageLimitBytes: quota.logical_size_bytes ?? null,
            dataTransferBytes: fullProj.data_transfer_bytes ?? null,
            dataTransferLimitBytes: quota.data_transfer_bytes ?? null,
            healthCode,
            healthReason,
          },
        };
      };

      const inspected: SyncedService[] = [];
      for (let i = 0; i < projects.length; i += 6) {
        const batch = projects.slice(i, i + 6);
        inspected.push(...(await Promise.all(batch.map(inspectProject))));
      }
      return inspected;
    },

    async listDeployments() {
      return [];
    },
    async tailLogs() {
      return [];
    },

    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const spanHours = (options.until.getTime() - options.since.getTime()) / 3_600_000;
      const granularity = spanHours <= 48 ? "hourly" : "daily";
      const headers = bearerHeaders(creds.token);

      // Neon v2 consumption_history endpoints require explicit `org_id` AND `metrics`.
      let resolvedOrgId = creds.orgSlug ?? creds.teamId ?? null;
      if (!resolvedOrgId) {
        try {
          const orgsRes = await providerFetch(fetchImpl, `${NEON_API}/users/me/organizations`, {
            headers,
          });
          if (orgsRes.ok) {
            const orgsBody = (await orgsRes.json().catch(() => null)) as {
              organizations?: Array<{ id?: string }>;
            } | null;
            resolvedOrgId = orgsBody?.organizations?.[0]?.id ?? null;
          }
        } catch {
          // Fall through to project inspection fallback
        }
      }

      const v2Params = new URLSearchParams({
        from: options.since.toISOString(),
        to: options.until.toISOString(),
        granularity,
        metrics: "compute_unit_seconds,synthetic_storage_size_bytes,public_network_transfer_bytes",
      });
      if (resolvedOrgId) v2Params.set("org_id", resolvedOrgId);
      if (options.resourceIds?.length) {
        v2Params.set("project_ids", options.resourceIds.slice(0, 100).join(","));
      }

      const legacyParams = new URLSearchParams({
        from: options.since.toISOString(),
        to: options.until.toISOString(),
        granularity,
      });
      if (resolvedOrgId) legacyParams.set("org_id", resolvedOrgId);
      if (options.resourceIds?.length) {
        legacyParams.set("project_ids", options.resourceIds.slice(0, 100).join(","));
      }

      const out: ConnectorAnalyticsSample[] = [];
      let res = await providerFetch(
        fetchImpl,
        `${NEON_API}/consumption_history/v2/projects?${v2Params.toString()}`,
        { headers },
      );
      if (!res.ok) {
        res = await providerFetch(
          fetchImpl,
          `${NEON_API}/consumption_history/projects?${legacyParams.toString()}`,
          { headers },
        );
      }

      if (res.ok) {
        const data = (await res.json().catch(() => null)) as {
          projects?: Array<{
            project_id: string;
            periods?: Array<{
              consumption?: Array<{
                timeframe_start?: string;
                timeframe_end?: string;
                compute_time_seconds?: number;
                compute_unit_seconds?: number;
                synthetic_storage_size_bytes?: number;
                root_branch_bytes_month?: number;
                data_transfer_bytes?: number;
                public_network_transfer_bytes?: number;
                metrics?: Array<{ metric_name?: string; value?: number }>;
              }>;
            }>;
          }>;
        } | null;

        for (const p of data?.projects ?? []) {
          if (options.resourceIds?.length && !options.resourceIds.includes(p.project_id)) {
            continue;
          }
          for (const period of p.periods ?? []) {
            for (const c of period.consumption ?? []) {
              if (!c.timeframe_start) continue;
              const start = safeIsoDate(c.timeframe_start);
              const end = c.timeframe_end
                ? safeIsoDate(c.timeframe_end)
                : new Date(
                    start.getTime() + (granularity === "hourly" ? 3_600_000 : 86_400_000),
                  );
              const metricMap = new Map<string, number>();
              for (const entry of c.metrics ?? []) {
                if (entry.metric_name && typeof entry.value === "number") {
                  metricMap.set(entry.metric_name, entry.value);
                }
              }
              const computeSeconds =
                metricMap.get("compute_unit_seconds") ??
                c.compute_unit_seconds ??
                c.compute_time_seconds ??
                0;
              const storageBytes =
                metricMap.get("synthetic_storage_size_bytes") ??
                c.synthetic_storage_size_bytes ??
                c.root_branch_bytes_month ??
                0;
              const transferBytes =
                metricMap.get("public_network_transfer_bytes") ??
                c.public_network_transfer_bytes ??
                c.data_transfer_bytes ??
                0;
              out.push({
                serviceExternalId: p.project_id,
                category: "database",
                bucketStart: start,
                bucketEnd: end,
                metrics: {
                  computeSeconds,
                  storageBytes,
                  storageMb: Math.round(storageBytes / (1024 * 1024)),
                  transferBytes,
                  transferMb: Number((transferBytes / (1024 * 1024)).toFixed(2)),
                },
              });
            }
          }
        }
      }

      if (out.length > 0) return out;

      // Fallback for Neon Free / Launch plans where /consumption_history/* returns 403/400:
      // pull live per-project compute, storage (including branch logical_size), and transfer
      // directly from /projects/{id} and /projects/{id}/branches which work on every plan.
      const targetIds = (options.resourceIds ?? []).slice(0, 12);
      if (targetIds.length === 0) return [];

      const now = new Date();
      const bucketStart = new Date(Math.floor(now.getTime() / 300_000) * 300_000);
      const bucketEnd = new Date(bucketStart.getTime() + 300_000);

      await Promise.allSettled(
        targetIds.map(async (projectId) => {
          const [projRes, brRes] = await Promise.allSettled([
            providerFetch(fetchImpl, neonUrl(`/projects/${encodeURIComponent(projectId)}`, creds), {
              headers,
            }),
            providerFetch(
              fetchImpl,
              neonUrl(`/projects/${encodeURIComponent(projectId)}/branches`, creds),
              { headers },
            ),
          ]);
          if (projRes.status !== "fulfilled" || !projRes.value.ok) return;
          const projBody = (await projRes.value.json().catch(() => null)) as {
            project?: {
              id?: string;
              compute_time_seconds?: number;
              active_time_seconds?: number;
              data_transfer_bytes?: number;
              written_data_bytes?: number;
              synthetic_storage_size?: number;
            };
          } | null;
          const p = projBody?.project;
          if (!p) return;

          let branchLogicalBytes = 0;
          if (brRes.status === "fulfilled" && brRes.value.ok) {
            const brBody = (await brRes.value.json().catch(() => null)) as {
              branches?: Array<{ logical_size?: number }>;
            } | null;
            for (const br of brBody?.branches ?? []) {
              if (typeof br.logical_size === "number" && br.logical_size > 0) {
                branchLogicalBytes += br.logical_size;
              }
            }
          }

          const computeSeconds = p.compute_time_seconds ?? p.active_time_seconds ?? 0;
          const storageBytes =
            (p.synthetic_storage_size ?? 0) > 0
              ? p.synthetic_storage_size!
              : branchLogicalBytes > 0
                ? branchLogicalBytes
                : (p.written_data_bytes ?? 0);
          const transferBytes = p.data_transfer_bytes ?? 0;

          if (computeSeconds > 0 || storageBytes > 0 || transferBytes > 0) {
            out.push({
              serviceExternalId: projectId,
              category: "database",
              bucketStart,
              bucketEnd,
              metrics: {
                computeSeconds,
                storageBytes,
                storageMb: Math.round(storageBytes / (1024 * 1024)),
                transferBytes,
                transferMb: Number((transferBytes / (1024 * 1024)).toFixed(2)),
              },
            });
          }
        }),
      );

      return out;
    },

    async fetchSpend(creds, options): Promise<ConnectorSpendSample[]> {
      const headers = bearerHeaders(creds.token);
      let rawPlan = "free";
      try {
        const orgsRes = await providerFetch(fetchImpl, `${NEON_API}/users/me/organizations`, {
          headers,
        });
        if (orgsRes.ok) {
          const body = (await orgsRes.json().catch(() => null)) as {
            organizations?: Array<{ id?: string; plan?: string; subscription_type?: string }>;
          } | null;
          const first = body?.organizations?.[0];
          rawPlan = (first?.plan ?? first?.subscription_type ?? "free").toLowerCase();
        }
      } catch {
        // Non-fatal
      }

      const isFree = rawPlan.includes("free");
      const isLaunch = rawPlan.includes("launch");
      const isScale = rawPlan.includes("scale");
      const isBusiness = rawPlan.includes("business");
      const planName = isFree
        ? "Free"
        : isLaunch
          ? "Launch"
          : isScale
            ? "Scale"
            : isBusiness
              ? "Business"
              : rawPlan.charAt(0).toUpperCase() + rawPlan.slice(1);
      const baseMonthlyCents = isLaunch ? 1900 : isScale ? 6900 : isBusiness ? 70000 : 0;

      // Also inspect project-level compute hours to estimate usage / overage reliably
      let totalComputeSec = 0;
      let totalTransferBytes = 0;
      let quotaHit = false;
      try {
        const projRes = await providerFetch(fetchImpl, neonUrl("/projects?limit=50", creds), {
          headers,
        });
        if (projRes.ok) {
          const pData = (await projRes.json().catch(() => null)) as {
            projects?: Array<{
              compute_time_seconds?: number;
              data_transfer_bytes?: number;
              quota_exceeded?: boolean;
            }>;
          } | null;
          for (const p of pData?.projects ?? []) {
            totalComputeSec += p.compute_time_seconds ?? 0;
            totalTransferBytes += p.data_transfer_bytes ?? 0;
            if (p.quota_exceeded) quotaHit = true;
          }
        }
      } catch {
        // Non-fatal
      }

      const computeHours = Number((totalComputeSec / 3600).toFixed(2));
      const includedCuHours = isFree ? 191.9 : isLaunch ? 300 : isScale ? 750 : 0;
      const excessHours = !isFree && includedCuHours > 0 ? Math.max(0, computeHours - includedCuHours) : 0;
      const overageCents = Math.round(excessHours * 16);
      const amountCents = isFree ? 0 : baseMonthlyCents + overageCents;

      return [
        {
          serviceExternalId: null,
          periodStart: options.since,
          periodEnd: options.until,
          currency: "USD",
          amountCents,
          breakdown: {
            planName,
            planTier: isFree ? "free" : "paid",
            baseMonthlyCents,
            usageCents: overageCents,
            overageCents,
            computeHours,
            transferMb: Number((totalTransferBytes / (1024 * 1024)).toFixed(1)),
            billingCycle: "monthly",
            statusNote: quotaHit
              ? "Free tier quota exceeded — compute suspended"
              : isFree
                ? `${computeHours} / 191.9 free CU-hrs used this period`
                : overageCents > 0
                  ? `${excessHours.toFixed(1)} CU-hrs above included allowance`
                  : "Within included compute allowance",
            source: "provider_api",
            meters: [
              {
                label: "Compute",
                used: `${computeHours} CU-hrs`,
                limit: includedCuHours > 0 ? `${includedCuHours} CU-hrs` : undefined,
                overage: quotaHit || overageCents > 0,
              },
            ],
          },
        },
      ];
    },

    verifyWebhook() {
      return false;
    },
  };
}

export function createUpstashConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "upstash",
    fetchImpl,
    capabilities: {
      canFetchAnalytics: true,
      canFetchSpend: true,
    },

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      if (!creds.email?.trim()) {
        return {
          ok: false,
          message: "Upstash Developer API requires your account email alongside the API key.",
        };
      }
      const res = await providerFetch(fetchImpl, `${UPSTASH_API}/redis/databases`, {
        headers: basicAuthHeaders(creds.email.trim(), creds.token),
      });
      if (!res.ok) {
        return { ok: false, message: `Upstash API returned ${res.status}` };
      }
      const dbs = (await res.json()) as Array<{ database_id?: string; database_name?: string }>;
      return {
        ok: true,
        externalAccountId: creds.email.trim().toLowerCase(),
        accountLabel: `${dbs.length} Redis database${dbs.length === 1 ? "" : "s"}`,
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      if (!creds.email?.trim()) {
        throw new Error("Upstash credentials missing account email.");
      }
      const res = await providerFetch(fetchImpl, `${UPSTASH_API}/redis/databases`, {
        headers: basicAuthHeaders(creds.email.trim(), creds.token),
      });
      if (!res.ok) throw new Error(`Upstash listResources failed (${res.status})`);
      const dbs = (await res.json()) as Array<{
        database_id: string;
        database_name: string;
        region?: string;
        primary_region?: string;
        endpoint?: string;
        state?: string;
        type?: string;
        tls?: boolean;
        budget?: number;
        monthly_billing?: number;
        current_storage?: number;
        db_max_data_size?: number;
        db_max_commands_per_second?: number;
        db_request_limit?: number;
        db_daily_bandwidth_limit?: number;
        db_resource_size?: string;
        replicas?: number;
        eviction?: boolean;
        db_eviction?: boolean;
      }>;
      return dbs.map((db) => {
        const state = (db.state ?? "active").toLowerCase();
        const eviction = Boolean(db.eviction ?? db.db_eviction);
        let status: SyncedService["status"] = "healthy";
        let healthCode: string | null = null;
        let healthReason: string | null = null;

        if (state === "suspended" || state === "disabled" || state === "deleted") {
          status = "down";
          healthCode = "suspended";
          healthReason = `Upstash Redis ${state} (limit or billing cap reached)`;
        } else if (
          typeof db.budget === "number" &&
          db.budget > 0 &&
          typeof db.monthly_billing === "number" &&
          db.monthly_billing >= db.budget
        ) {
          status = "down";
          healthCode = "budget_exceeded";
          healthReason = `Upstash monthly budget limit reached ($${db.monthly_billing}/$${db.budget})`;
        } else if (
          typeof db.db_max_data_size === "number" &&
          db.db_max_data_size > 0 &&
          typeof db.current_storage === "number" &&
          db.current_storage >= db.db_max_data_size &&
          !eviction
        ) {
          status = "down";
          healthCode = "quota_exceeded";
          healthReason = "Upstash Redis max storage limit reached";
        } else if (state !== "active") {
          status = "degraded";
          healthCode = "degraded";
          healthReason = `Upstash Redis state: ${state}`;
        } else if (
          typeof db.db_max_data_size === "number" &&
          db.db_max_data_size > 0 &&
          typeof db.current_storage === "number" &&
          db.current_storage / db.db_max_data_size >= 0.85
        ) {
          const pct = Math.round((db.current_storage / db.db_max_data_size) * 100);
          status = "degraded";
          healthCode = "near_limit";
          healthReason = `Upstash Redis storage at ${pct}% of limit`;
        }

        return {
          externalId: db.database_id,
          name: db.database_name,
          kind: "cache",
          url: db.endpoint ? `https://${db.endpoint}` : null,
          region: db.region ?? db.primary_region ?? null,
          status,
          metadata: {
            state,
            planType: db.type ?? null,
            budget: db.budget ?? null,
            monthlyBilling: db.monthly_billing ?? null,
            currentStorage: db.current_storage ?? null,
            maxDataSize: db.db_max_data_size ?? null,
            maxCommandsPerSec: db.db_max_commands_per_second ?? null,
            requestLimit: db.db_request_limit ?? null,
            dailyBandwidthLimitBytes: db.db_daily_bandwidth_limit ?? null,
            resourceSize: db.db_resource_size ?? null,
            replicas: typeof db.replicas === "number" ? db.replicas : null,
            tlsEnabled: typeof db.tls === "boolean" ? db.tls : null,
            eviction,
            healthCode,
            healthReason,
          },
        };
      });
    },

    async listDeployments() {
      return [];
    },
    async tailLogs() {
      return [];
    },

    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      if (!creds.email?.trim()) return [];
      const ids = options.resourceIds ?? [];
      const spanHours = (options.until.getTime() - options.since.getTime()) / 3_600_000;
      const period = spanHours <= 3 ? "1h" : spanHours <= 24 ? "1d" : "7d";
      const out: ConnectorAnalyticsSample[] = [];

      type XYPoint = { x?: string; y?: number };
      for (const dbId of ids.slice(0, 10)) {
        const res = await providerFetch(
          fetchImpl,
          `${UPSTASH_API}/redis/stats/${encodeURIComponent(dbId)}?period=${period}`,
          { headers: basicAuthHeaders(creds.email.trim(), creds.token) },
        );
        if (!res.ok) continue;
        const stats = (await res.json()) as {
          total_monthly_requests?: number;
          total_monthly_read_requests?: number;
          total_monthly_write_requests?: number;
          total_monthly_script_requests?: number;
          total_monthly_bandwidth?: number;
          daily_net_commands?: number;
          daily_read_requests?: number;
          daily_write_requests?: number;
          dailybandwidth?: number;
          hit_rate?: number;
          current_storage?: number;
          keyspace?: number | XYPoint[];
          total_keys?: number;
          connections?: number;
          connection_count?: number | XYPoint[];
          rest_conn_count?: XYPoint[];
          throughput?: XYPoint[];
          hits?: XYPoint[];
          misses?: XYPoint[];
          read?: XYPoint[];
          write?: XYPoint[];
          bandwidths?: XYPoint[];
          latency_p50?: XYPoint[];
          latencymean?: XYPoint[];
          latency_p90?: XYPoint[];
          latency_99?: XYPoint[];
          read_latency_p50?: XYPoint[];
          read_latency_99?: XYPoint[];
          write_latency_p50?: XYPoint[];
          write_latency_99?: XYPoint[];
          diskusage?: XYPoint[];
          slow_commands?: Array<{ command?: string; count?: number; max_ms?: number }>;
          lua_scripts?: Array<{
            script_name?: string;
            sha?: string;
            count?: number;
            failures?: number;
            timeouts?: number;
            avg_duration_ns?: number;
          }>;
          command_counts?: Array<{
            metric_identifier?: string;
            data_points?: XYPoint[];
          }>;
        };

        const latestVal = (pts: XYPoint[] | undefined): number | null => {
          if (!Array.isArray(pts) || pts.length === 0) return null;
          for (let i = pts.length - 1; i >= 0; i--) {
            if (typeof pts[i]?.y === "number" && Number.isFinite(pts[i]!.y)) {
              return pts[i]!.y!;
            }
          }
          return null;
        };

        const avgPositive = (pts: XYPoint[] | undefined): number | null => {
          if (!Array.isArray(pts) || pts.length === 0) return null;
          const vals = pts
            .map((p) => p.y)
            .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
          if (vals.length === 0) return null;
          return Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
        };

        const topCommands = (Array.isArray(stats.command_counts) ? stats.command_counts : [])
          .map((entry) => {
            const cmd = (entry.metric_identifier ?? "").trim().toUpperCase();
            const sum = (Array.isArray(entry.data_points) ? entry.data_points : []).reduce(
              (acc, pt) => acc + (typeof pt.y === "number" && Number.isFinite(pt.y) ? pt.y : 0),
              0,
            );
            return { command: cmd, count: Math.round(sum) };
          })
          .filter((entry) => entry.command && entry.count > 0)
          .sort((a, b) => b.count - a.count)
          .slice(0, 12);

        const slowCommands = (Array.isArray(stats.slow_commands) ? stats.slow_commands : [])
          .map((entry) => ({
            command: String(entry.command ?? "UNKNOWN").toUpperCase(),
            count: Math.round(Number(entry.count ?? 0)),
            maxMs: Number(Number(entry.max_ms ?? 0).toFixed(2)),
          }))
          .filter((entry) => entry.count > 0)
          .sort((a, b) => b.maxMs - a.maxMs || b.count - a.count)
          .slice(0, 10);

        const luaScripts = (Array.isArray(stats.lua_scripts) ? stats.lua_scripts : [])
          .map((entry) => ({
            name: String(entry.script_name || entry.sha?.slice(0, 10) || "script"),
            count: Math.round(Number(entry.count ?? 0)),
            failures: Math.round(Number(entry.failures ?? 0)),
            timeouts: Math.round(Number(entry.timeouts ?? 0)),
            avgDurationMs: Number(((Number(entry.avg_duration_ns ?? 0)) / 1_000_000).toFixed(2)),
          }))
          .filter((entry) => entry.count > 0)
          .sort((a, b) => b.failures - a.failures || b.count - a.count)
          .slice(0, 8);

        const windowSec = Math.max(60, spanHours * 3600);
        const seriesThroughputTotal = (stats.throughput ?? []).reduce(
          (acc, pt) => acc + (typeof pt.y === "number" && Number.isFinite(pt.y) ? pt.y : 0),
          0,
        );
        const latestOpsPerSec =
          typeof stats.daily_net_commands === "number" && stats.daily_net_commands > 0
            ? Number((stats.daily_net_commands / 86_400).toFixed(2))
            : seriesThroughputTotal > 0
              ? Number((seriesThroughputTotal / windowSec).toFixed(2))
              : 0;

        const cacheTelemetrySnapshot: Record<string, unknown> = {
          updatedAt: new Date().toISOString(),
          opsPerSec: latestOpsPerSec,
          dailyCommands: stats.daily_net_commands ?? null,
          dailyReadCommands: stats.daily_read_requests ?? null,
          dailyWriteCommands: stats.daily_write_requests ?? null,
          monthlyRequests: stats.total_monthly_requests ?? null,
          monthlyReadRequests: stats.total_monthly_read_requests ?? null,
          monthlyWriteRequests: stats.total_monthly_write_requests ?? null,
          monthlyScriptRequests: stats.total_monthly_script_requests ?? null,
          dailyBandwidthBytes: stats.dailybandwidth ?? null,
          monthlyBandwidthBytes: stats.total_monthly_bandwidth ?? null,
          restConnections:
            latestVal(stats.rest_conn_count) !== null
              ? Math.round(latestVal(stats.rest_conn_count)!)
              : null,
          latencyMeanMs: avgPositive(stats.latencymean),
          latencyP90Ms: avgPositive(stats.latency_p90),
          readLatencyP50Ms: avgPositive(stats.read_latency_p50),
          readLatencyP99Ms: avgPositive(stats.read_latency_99),
          writeLatencyP50Ms: avgPositive(stats.write_latency_p50),
          writeLatencyP99Ms: avgPositive(stats.write_latency_99),
          topCommands,
          slowCommands,
          luaScripts,
        };

        const byBucket = new Map<
          string,
          {
            start: Date;
            throughput: number;
            hits: number;
            misses: number;
            reads: number;
            writes: number;
            bandwidthBytes: number;
            latP50Sum: number;
            latP50Count: number;
            latP99Max: number;
            readLatP99Max: number;
            writeLatP99Max: number;
            storageBytes: number;
            connectionsMax: number | null;
            keysMax: number | null;
          }
        >();

        const ensureBucket = (rawX: string | undefined) => {
          if (!rawX) return null;
          const dt = new Date(rawX.replace(" +0000 UTC", "Z").replace(" ", "T"));
          if (Number.isNaN(dt.getTime())) return null;
          const start =
            spanHours <= 48
              ? new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate(), dt.getUTCHours()))
              : new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
          const key = start.toISOString();
          let cur = byBucket.get(key);
          if (!cur) {
            cur = {
              start,
              throughput: 0,
              hits: 0,
              misses: 0,
              reads: 0,
              writes: 0,
              bandwidthBytes: 0,
              latP50Sum: 0,
              latP50Count: 0,
              latP99Max: 0,
              readLatP99Max: 0,
              writeLatP99Max: 0,
              storageBytes: 0,
              connectionsMax: null,
              keysMax: null,
            };
            byBucket.set(key, cur);
          }
          return cur;
        };

        for (const pt of stats.throughput ?? []) {
          const b = ensureBucket(pt.x);
          if (b && typeof pt.y === "number") b.throughput += pt.y;
        }
        for (const pt of stats.hits ?? []) {
          const b = ensureBucket(pt.x);
          if (b && typeof pt.y === "number") b.hits += pt.y;
        }
        for (const pt of stats.misses ?? []) {
          const b = ensureBucket(pt.x);
          if (b && typeof pt.y === "number") b.misses += pt.y;
        }
        for (const pt of stats.read ?? []) {
          const b = ensureBucket(pt.x);
          if (b && typeof pt.y === "number") b.reads += pt.y;
        }
        for (const pt of stats.write ?? []) {
          const b = ensureBucket(pt.x);
          if (b && typeof pt.y === "number") b.writes += pt.y;
        }
        for (const pt of stats.bandwidths ?? []) {
          const b = ensureBucket(pt.x);
          if (b && typeof pt.y === "number") b.bandwidthBytes += pt.y;
        }
        for (const pt of stats.latency_p50 ?? []) {
          const b = ensureBucket(pt.x);
          if (b && typeof pt.y === "number" && pt.y > 0) {
            b.latP50Sum += pt.y;
            b.latP50Count++;
          }
        }
        for (const pt of stats.latency_99 ?? []) {
          const b = ensureBucket(pt.x);
          if (b && typeof pt.y === "number" && pt.y > b.latP99Max) {
            b.latP99Max = pt.y;
          }
        }
        for (const pt of stats.read_latency_99 ?? []) {
          const b = ensureBucket(pt.x);
          if (b && typeof pt.y === "number" && pt.y > b.readLatP99Max) {
            b.readLatP99Max = pt.y;
          }
        }
        for (const pt of stats.write_latency_99 ?? []) {
          const b = ensureBucket(pt.x);
          if (b && typeof pt.y === "number" && pt.y > b.writeLatP99Max) {
            b.writeLatP99Max = pt.y;
          }
        }
        for (const pt of stats.diskusage ?? []) {
          const b = ensureBucket(pt.x);
          if (b && typeof pt.y === "number" && pt.y > b.storageBytes) {
            b.storageBytes = pt.y;
          }
        }
        if (Array.isArray(stats.connection_count)) {
          for (const pt of stats.connection_count) {
            const b = ensureBucket(pt.x);
            if (b && typeof pt.y === "number") {
              b.connectionsMax = Math.max(b.connectionsMax ?? 0, pt.y);
            }
          }
        }
        if (Array.isArray(stats.keyspace)) {
          for (const pt of stats.keyspace) {
            const b = ensureBucket(pt.x);
            if (b && typeof pt.y === "number") {
              b.keysMax = Math.max(b.keysMax ?? 0, pt.y);
            }
          }
        }

        const scalarConnections =
          typeof stats.connection_count === "number"
            ? stats.connection_count
            : typeof stats.connections === "number"
              ? stats.connections
              : undefined;
        const scalarKeys =
          typeof stats.keyspace === "number"
            ? stats.keyspace
            : typeof stats.total_keys === "number"
              ? stats.total_keys
              : undefined;
        const totalRequestsFallback = stats.total_monthly_requests ?? stats.daily_net_commands ?? 0;
        const readRequestsFallback =
          stats.total_monthly_read_requests ?? stats.daily_read_requests;
        const writeRequestsFallback =
          stats.total_monthly_write_requests ?? stats.daily_write_requests;

        if (byBucket.size > 0) {
          const stepMs = spanHours <= 48 ? 3_600_000 : 86_400_000;
          const bucketList = Array.from(byBucket.values()).sort(
            (a, b) => a.start.getTime() - b.start.getTime(),
          );
          bucketList.forEach((b, idx) => {
            const hitTotal = b.hits + b.misses;
            const hitRatePct =
              hitTotal > 0
                ? Number(((b.hits / hitTotal) * 100).toFixed(1))
                : Number(((stats.hit_rate ?? 0) * 100).toFixed(1));
            const conns = b.connectionsMax ?? scalarConnections;
            const keys = b.keysMax ?? scalarKeys;
            const isLast = idx === bucketList.length - 1;
            const bucketOpsPerSec =
              b.throughput > 0 ? Number((b.throughput / (stepMs / 1000)).toFixed(3)) : latestOpsPerSec;
            out.push({
              serviceExternalId: dbId,
              category: "cache",
              bucketStart: b.start,
              bucketEnd: new Date(b.start.getTime() + stepMs),
              metrics: {
                commands: Math.round(b.throughput || totalRequestsFallback),
                opsPerSec: bucketOpsPerSec,
                hits: Math.round(b.hits),
                misses: Math.round(b.misses),
                hitRatePct,
                latencyP50Ms:
                  b.latP50Count > 0 ? Number((b.latP50Sum / b.latP50Count).toFixed(2)) : 0,
                latencyP99Ms: Number(b.latP99Max.toFixed(2)),
                ...(b.readLatP99Max > 0 ? { readLatencyP99Ms: Number(b.readLatP99Max.toFixed(2)) } : {}),
                ...(b.writeLatP99Max > 0 ? { writeLatencyP99Ms: Number(b.writeLatP99Max.toFixed(2)) } : {}),
                ...(b.bandwidthBytes > 0 ? { bandwidthBytes: Math.round(b.bandwidthBytes) } : {}),
                storageBytes: b.storageBytes || (stats.current_storage ?? 0),
                monthlyRequests: totalRequestsFallback,
                readRequests: b.reads > 0 ? Math.round(b.reads) : (readRequestsFallback ?? 0),
                writeRequests: b.writes > 0 ? Math.round(b.writes) : (writeRequestsFallback ?? 0),
                ...(typeof conns === "number" ? { activeConnections: Math.round(conns) } : {}),
                ...(typeof keys === "number" ? { keysTotal: Math.round(keys) } : {}),
              },
              ...(isLast
                ? {
                    metadataSnapshot: {
                      key: "cacheTelemetry" as const,
                      data: cacheTelemetrySnapshot,
                    },
                  }
                : {}),
            });
          });
        } else {
          const now = new Date();
          const dayStart = new Date(
            Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
          );
          out.push({
            serviceExternalId: dbId,
            category: "cache",
            bucketStart: dayStart,
            bucketEnd: new Date(dayStart.getTime() + 86_400_000),
            metrics: {
              commands: totalRequestsFallback,
              opsPerSec: latestOpsPerSec,
              readRequests: readRequestsFallback ?? 0,
              writeRequests: writeRequestsFallback ?? 0,
              hitRatePct: Number(((stats.hit_rate ?? 0) * 100).toFixed(1)),
              storageBytes: stats.current_storage ?? 0,
              monthlyRequests: totalRequestsFallback,
              ...(typeof stats.dailybandwidth === "number"
                ? { bandwidthBytes: Math.round(stats.dailybandwidth) }
                : {}),
              ...(typeof scalarConnections === "number"
                ? { activeConnections: scalarConnections }
                : {}),
              ...(typeof scalarKeys === "number" ? { keysTotal: scalarKeys } : {}),
            },
            metadataSnapshot: {
              key: "cacheTelemetry",
              data: cacheTelemetrySnapshot,
            },
          });
        }
      }
      return out;
    },

    async fetchSpend(creds, options): Promise<ConnectorSpendSample[]> {
      if (!creds.email?.trim()) return [];
      const res = await providerFetch(fetchImpl, `${UPSTASH_API}/redis/databases`, {
        headers: basicAuthHeaders(creds.email.trim(), creds.token),
      });
      if (!res.ok) return [];
      const dbs = (await res.json()) as Array<{
        database_id?: string;
        database_name?: string;
        type?: string;
        budget?: number;
        monthly_billing?: number;
      }>;
      let totalBillingCents = 0;
      let overageCents = 0;
      let hasPaid = false;
      const meters: Array<{ label: string; used: string; limit?: string; overage?: boolean }> = [];
      for (const db of dbs) {
        const billing = typeof db.monthly_billing === "number" ? db.monthly_billing : 0;
        const budget = typeof db.budget === "number" ? db.budget : 0;
        const typeStr = (db.type ?? "").toLowerCase();
        if (billing > 0 || (typeStr && typeStr !== "free")) hasPaid = true;
        const cents = Math.round(billing * 100);
        totalBillingCents += cents;
        const over = budget > 0 && billing >= budget;
        if (over) {
          overageCents += Math.max(0, Math.round((billing - budget) * 100));
        }
        meters.push({
          label: db.database_name ?? db.database_id ?? "Redis DB",
          used: `$${billing.toFixed(2)}`,
          limit: budget > 0 ? `$${budget} cap` : typeStr === "free" ? "Free tier" : undefined,
          overage: over,
        });
      }
      return [
        {
          serviceExternalId: null,
          periodStart: options.since,
          periodEnd: options.until,
          currency: "USD",
          amountCents: totalBillingCents,
          breakdown: {
            planName: hasPaid ? "Pay as you go" : "Free",
            planTier: hasPaid ? "usage" : "free",
            baseMonthlyCents: 0,
            usageCents: totalBillingCents,
            overageCents,
            billingCycle: "usage",
            statusNote:
              overageCents > 0
                ? "Monthly budget cap reached on one or more Redis databases"
                : hasPaid
                  ? `Metered across ${dbs.length} Upstash Redis database${dbs.length === 1 ? "" : "s"}`
                  : `Free tier (${dbs.length} Redis database${dbs.length === 1 ? "" : "s"})`,
            source: "provider_api",
            meters: meters.slice(0, 5),
          },
        },
      ];
    },

    verifyWebhook() {
      return false;
    },
  };
}

function mapJobStatus(raw: string | undefined): SyncedDeployment["status"] {
  switch ((raw ?? "").toUpperCase()) {
    case "COMPLETED":
    case "SUCCEEDED":
      return "ready";
    case "FAILED":
    case "CRASHED":
    case "TIMED_OUT":
    case "SYSTEM_FAILURE":
      return "error";
    case "EXECUTING":
    case "RUNNING":
      return "building";
    case "CANCELED":
    case "CANCELLED":
      return "canceled";
    default:
      return "queued";
  }
}

export function createInngestConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  function inngestHeaders(token: string, envName?: string): Record<string, string> {
    const base = bearerHeaders(token);
    return envName ? { ...base, "X-Inngest-Env": envName } : base;
  }

  async function resolveEnvName(creds: ConnectorCredentials): Promise<string | undefined> {
    const explicit = creds.projectRef?.trim() || creds.orgSlug?.trim();
    if (explicit) return explicit;
    try {
      const res = await providerFetch(fetchImpl, `${INNGEST_API}/envs`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) return undefined;
      const payload = (await res.json()) as {
        data?: Array<{
          id?: string;
          name?: string;
          type?: string;
          isArchived?: boolean;
        }>;
      };
      const envs = (Array.isArray(payload.data) ? payload.data : []).filter(
        (env) => !env.isArchived && typeof env.name === "string" && env.name.trim().length > 0,
      );
      if (envs.length === 0) return undefined;
      const prod = envs.find(
        (env) =>
          env.type?.toUpperCase() === "PRODUCTION" ||
          env.name?.toLowerCase() === "production",
      );
      return (prod ?? envs[0])?.name?.trim() || undefined;
    } catch {
      return undefined;
    }
  }

  async function fetchInngestEnvEndpoint(
    creds: ConnectorCredentials,
    path: string,
    resolvedEnv?: string,
  ): Promise<{ res: Response; envName: string | undefined }> {
    const envName = resolvedEnv ?? (await resolveEnvName(creds));
    let res = await providerFetch(fetchImpl, `${INNGEST_API}${path}`, {
      headers: inngestHeaders(creds.token, envName),
    });
    if (!res.ok && res.status === 400 && !envName) {
      res = await providerFetch(fetchImpl, `${INNGEST_API}${path}`, {
        headers: inngestHeaders(creds.token, "production"),
      });
      return { res, envName: "production" };
    }
    return { res, envName };
  }

  return {
    provider: "inngest",
    fetchImpl,
    capabilities: {
      canFetchAnalytics: true,
      canFetchSpend: true,
      canTailLogs: true,
    },

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const { res } = await fetchInngestEnvEndpoint(creds, "/apps");
      if (!res.ok) {
        let detail = "";
        try {
          const errBody = (await res.json()) as {
            errors?: Array<{ message?: string }>;
            error?: string;
          };
          const msg = errBody.errors?.[0]?.message ?? errBody.error;
          if (msg) detail = `: ${msg}`;
        } catch {
          // Non-JSON error response.
        }
        return { ok: false, message: `Inngest API v2 returned ${res.status}${detail}` };
      }
      const payload = (await res.json()) as {
        data?: Array<{ id?: string; name?: string }>;
      };
      const apps = [...(Array.isArray(payload.data) ? payload.data : [])].sort((a, b) =>
        (a.id ?? "").localeCompare(b.id ?? ""),
      );

      let externalAccountId = apps[0]?.id ?? undefined;
      let accountLabel = `${apps.length} app${apps.length === 1 ? "" : "s"}`;

      try {
        const acctRes = await providerFetch(fetchImpl, `${INNGEST_API}/account`, {
          headers: bearerHeaders(creds.token),
        });
        if (acctRes.ok) {
          const acctPayload = (await acctRes.json()) as {
            data?: { id?: string; name?: string; email?: string };
          };
          const acct =
            acctPayload.data && !Array.isArray(acctPayload.data)
              ? acctPayload.data
              : undefined;
          if (acct?.id?.trim()) {
            externalAccountId = acct.id.trim();
          }
          const acctName = acct?.name?.trim() || acct?.email?.trim();
          if (acctName) {
            accountLabel = acctName;
          }
        }
      } catch {
        // Non-fatal: environment-scoped keys may not have /v2/account access.
      }

      return {
        ok: true,
        externalAccountId,
        accountLabel,
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const { res, envName } = await fetchInngestEnvEndpoint(creds, "/apps?limit=100");
      if (!res.ok) throw new Error(`Inngest listResources failed (${res.status})`);
      const payload = (await res.json()) as {
        data?: Array<{
          id: string;
          name: string;
          url?: string;
          isArchived?: boolean;
          is_archived?: boolean;
          sdk_language?: string;
          functionCount?: number;
          method?: string;
          latestSync?: {
            url?: string;
            sdkLanguage?: string;
            sdkVersion?: string;
            framework?: string;
            status?: string;
            error?: string | null;
            syncedAt?: string;
          };
        }>;
      };
      return (Array.isArray(payload.data) ? payload.data : []).map((app) => {
        const archived = app.isArchived ?? app.is_archived ?? false;
        const syncStatus = app.latestSync?.status?.toLowerCase();
        const status: SyncedService["status"] = archived
          ? "down"
          : syncStatus === "error" || syncStatus === "failed"
            ? "degraded"
            : "healthy";
        const healthCode = archived
          ? "stopped"
          : syncStatus === "error" || syncStatus === "failed"
            ? "degraded"
            : null;
        const healthReason = archived
          ? "Inngest app archived"
          : syncStatus === "error" || syncStatus === "failed"
            ? app.latestSync?.error?.trim() || "Latest Inngest app sync failed"
            : null;
        return {
          externalId: app.id,
          name: app.name,
          kind: "queue",
          url: app.latestSync?.url ?? app.url ?? null,
          region: envName ?? null,
          status,
          metadata: {
            sdkLanguage: app.latestSync?.sdkLanguage ?? app.sdk_language ?? null,
            sdkVersion: app.latestSync?.sdkVersion ?? null,
            framework: app.latestSync?.framework ?? null,
            functionCount: app.functionCount ?? null,
            method: app.method ?? null,
            environment: envName ?? "production",
            healthCode,
            healthReason,
          },
        };
      });
    },

    async listDeployments(
      creds: ConnectorCredentials,
      options,
    ): Promise<SyncedDeployment[]> {
      const limit = Math.min(options?.limit ?? 20, 50);
      const params = new URLSearchParams({ limit: String(limit) });
      if (options?.resourceId) {
        params.set("appId", options.resourceId);
      }
      const { res, envName } = await fetchInngestEnvEndpoint(
        creds,
        `/runs?${params.toString()}`,
      );
      if (!res.ok) return [];
      const payload = (await res.json()) as {
        data?: Array<{
          id?: string;
          run_id?: string;
          app?: { id?: string };
          function?: {
            id?: string;
            name?: string;
            slug?: string;
            app?: { id?: string };
          };
          function_id?: string;
          status?: string;
          queuedAt?: string;
          startedAt?: string;
          endedAt?: string;
          durationMs?: string | number;
          run_started_at?: string;
          ended_at?: string;
        }>;
      };
      return (Array.isArray(payload.data) ? payload.data : []).map((run) => {
        const fnLabel = run.function?.name ?? run.function?.slug ?? run.function?.id ?? run.function_id;
        const finishedRaw = run.endedAt ?? run.ended_at;
        return {
          externalDeploymentId: run.id ?? run.run_id ?? "run",
          serviceExternalId:
            run.app?.id ?? run.function?.app?.id ?? run.function?.id ?? run.function_id,
          commitSha: null,
          commitMessage: fnLabel ? `Run ${fnLabel}` : "Inngest run",
          branch: null,
          environment: envName ?? "production",
          status: mapJobStatus(run.status),
          url: null,
          preview: false,
          startedAt: safeIsoDate(run.startedAt ?? run.queuedAt ?? run.run_started_at),
          finishedAt: finishedRaw ? safeIsoDate(finishedRaw) : null,
          metadata: {
            rawStatus: run.status ?? null,
            functionId: run.function?.id ?? run.function_id ?? null,
            durationMs: run.durationMs ?? null,
          },
        };
      });
    },

    async tailLogs(creds, options): Promise<ConnectorLogEntry[]> {
      const limit = Math.min(options?.limit ?? 40, 50);
      const runs = await this.listDeployments(creds, {
        resourceId: options?.resourceId,
        limit,
      });
      return runs.map((run) => {
        const rawStatus =
          typeof run.metadata.rawStatus === "string"
            ? run.metadata.rawStatus
            : run.status.toUpperCase();
        const durMs =
          typeof run.metadata.durationMs === "number"
            ? run.metadata.durationMs
            : run.finishedAt
              ? Math.max(0, run.finishedAt.getTime() - run.startedAt.getTime())
              : null;
        const durSuffix = durMs !== null ? ` · ${Math.round(durMs)}ms` : "";
        return {
          id: `inngest-run-${run.externalDeploymentId}`,
          timestamp: run.startedAt.toISOString(),
          level:
            run.status === "error"
              ? "error"
              : run.status === "canceled"
                ? "warn"
                : "info",
          serviceName: run.serviceExternalId ?? options?.resourceId ?? "inngest",
          deploymentId: run.externalDeploymentId,
          message: `[${rawStatus}] ${run.commitMessage ?? "Inngest run"}${durSuffix} (${run.externalDeploymentId.slice(0, 12)})`,
        };
      });
    },

    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const envName = await resolveEnvName(creds);
      const [runs, fnRes, usageRes] = await Promise.all([
        this.listDeployments(creds, { limit: 100 }),
        fetchInngestEnvEndpoint(creds, "/functions?limit=100", envName).catch(() => null),
        providerFetch(fetchImpl, `${INNGEST_API}/account/usage`, {
          headers: bearerHeaders(creds.token),
        }).catch(() => null),
      ]);

      let registeredFunctions: Array<{
        id: string;
        name: string;
        appId: string | null;
        appName: string | null;
        trigger: string | null;
        paused: boolean;
      }> = [];
      if (fnRes?.res.ok) {
        const fnPayload = (await fnRes.res.json().catch(() => null)) as {
          data?: Array<{
            id?: string;
            name?: string;
            slug?: string;
            paused?: boolean;
            isPaused?: boolean;
            app?: { id?: string; name?: string };
            appId?: string;
            triggers?: Array<{ type?: string; value?: string; event?: string; cron?: string }>;
          }>;
        } | null;
        registeredFunctions = (Array.isArray(fnPayload?.data) ? fnPayload.data : [])
          .filter((f) => Boolean(f.id || f.name))
          .map((f) => {
            const firstTrig = f.triggers?.[0];
            const trigger = firstTrig
              ? firstTrig.cron
                ? `cron: ${firstTrig.cron}`
                : firstTrig.event
                  ? `event: ${firstTrig.event}`
                  : firstTrig.value ?? firstTrig.type ?? null
              : null;
            return {
              id: String(f.id ?? f.slug ?? f.name),
              name: String(f.name ?? f.slug ?? f.id),
              appId: f.app?.id ?? f.appId ?? null,
              appName: f.app?.name ?? null,
              trigger,
              paused: Boolean(f.paused ?? f.isPaused),
            };
          });
      }

      let accountUsage: {
        monthlyExecutions: number;
        monthlyLimit: number | null;
        seatsUsed: number | null;
        seatLimit: number | null;
      } | null = null;
      if (usageRes?.ok) {
        const usageBody = (await usageRes.json().catch(() => null)) as {
          data?: {
            executions?: { used?: number; count?: number; limit?: number | null };
            seats?: { used?: number; limit?: number | null };
            runCount?: number;
            runLimit?: number | null;
          };
        } | null;
        const d = usageBody?.data;
        if (d) {
          const used =
            typeof d.executions?.used === "number"
              ? d.executions.used
              : typeof d.executions?.count === "number"
                ? d.executions.count
                : typeof d.runCount === "number"
                  ? d.runCount
                  : null;
          if (used !== null) {
            accountUsage = {
              monthlyExecutions: Math.round(used),
              monthlyLimit:
                typeof d.executions?.limit === "number"
                  ? Math.round(d.executions.limit)
                  : typeof d.runLimit === "number"
                    ? Math.round(d.runLimit)
                    : null,
              seatsUsed: typeof d.seats?.used === "number" ? Math.round(d.seats.used) : null,
              seatLimit: typeof d.seats?.limit === "number" ? Math.round(d.seats.limit) : null,
            };
          }
        }
      }

      const spanHours = (options.until.getTime() - options.since.getTime()) / 3_600_000;
      const stepMs = spanHours <= 48 ? 3_600_000 : 86_400_000;
      const queuedRuns = runs.filter((r) => r.status === "queued").length;
      const runningRuns = runs.filter((r) => r.status === "building").length;
      const recentRuns = runs.filter((r) => r.startedAt >= options.since);
      const runsPerMin =
        recentRuns.length > 0
          ? Number(
              (recentRuns.length / Math.max(1, (options.until.getTime() - options.since.getTime()) / 60_000)).toFixed(2),
            )
          : 0;

      const jobsTelemetrySnapshot: Record<string, unknown> = {
        updatedAt: new Date().toISOString(),
        queuedRuns,
        runningRuns,
        runsPerMin,
        registeredFunctions: registeredFunctions.slice(0, 60),
        accountUsage,
      };

      const buckets = new Map<
        string,
        {
          serviceExternalId: string | null;
          start: Date;
          completed: number;
          failed: number;
          retried: number;
          queued: number;
          durations: number[];
        }
      >();

      for (const r of recentRuns) {
        const dt = r.startedAt;
        const start =
          spanHours <= 48
            ? new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate(), dt.getUTCHours()))
            : new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
        const key = `${r.serviceExternalId ?? "inngest"}:${start.toISOString()}`;
        let cur = buckets.get(key);
        if (!cur) {
          cur = {
            serviceExternalId: r.serviceExternalId ?? null,
            start,
            completed: 0,
            failed: 0,
            retried: 0,
            queued: 0,
            durations: [],
          };
          buckets.set(key, cur);
        }
        if (r.status === "ready") cur.completed++;
        else if (r.status === "error") cur.failed++;
        else if (r.status === "building") cur.retried++;
        else if (r.status === "queued") cur.queued++;

        const dur =
          typeof r.metadata.durationMs === "number"
            ? r.metadata.durationMs
            : r.finishedAt
              ? Math.max(0, r.finishedAt.getTime() - r.startedAt.getTime())
              : null;
        if (dur !== null && Number.isFinite(dur)) cur.durations.push(dur);
      }

      const fallbackSvcId =
        options.resourceIds?.[0] ?? registeredFunctions[0]?.appId ?? runs[0]?.serviceExternalId ?? null;

      if (buckets.size === 0) {
        if (!fallbackSvcId || (!accountUsage && registeredFunctions.length === 0)) return [];
        const now = new Date();
        const start = new Date(Math.floor(now.getTime() / 300_000) * 300_000);
        return [
          {
            serviceExternalId: fallbackSvcId,
            category: "jobs",
            bucketStart: start,
            bucketEnd: new Date(start.getTime() + 300_000),
            metrics: {
              completed: 0,
              failed: 0,
              retried: 0,
              queued: queuedRuns,
            },
            metadataSnapshot: {
              key: "jobsTelemetry",
              data: jobsTelemetrySnapshot,
            },
          },
        ];
      }

      const list = Array.from(buckets.values()).sort((a, b) => a.start.getTime() - b.start.getTime());
      return list.map((b, idx) => {
        b.durations.sort((a, z) => a - z);
        const p95 =
          b.durations.length > 0
            ? b.durations[Math.min(b.durations.length - 1, Math.ceil(0.95 * b.durations.length) - 1)]!
            : 0;
        const isLast = idx === list.length - 1;
        return {
          serviceExternalId: b.serviceExternalId ?? fallbackSvcId,
          category: "jobs" as const,
          bucketStart: b.start,
          bucketEnd: new Date(b.start.getTime() + stepMs),
          metrics: {
            completed: b.completed,
            failed: b.failed,
            retried: b.retried,
            queued: b.queued,
            p95DurationMs: Math.round(p95),
          },
          ...(isLast
            ? {
                metadataSnapshot: {
                  key: "jobsTelemetry" as const,
                  data: jobsTelemetrySnapshot,
                },
              }
            : {}),
        };
      });
    },

    verifyWebhook() {
      return false;
    },
  };
}

export function createTriggerDevConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  function runsPath(creds: ConnectorCredentials, limit: number): string {
    const params = new URLSearchParams({ "page[size]": String(limit) });
    if (creds.projectRef?.trim()) {
      params.set("filter[projectRef]", creds.projectRef.trim());
    }
    return `${TRIGGER_API}/runs?${params.toString()}`;
  }

  return {
    provider: "trigger_dev",
    fetchImpl,
    capabilities: {
      canFetchAnalytics: true,
      canFetchSpend: true,
      canTailLogs: true,
    },

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const res = await providerFetch(fetchImpl, runsPath(creds, 1), {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) {
        return { ok: false, message: `Trigger.dev API returned ${res.status}` };
      }
      return {
        ok: true,
        externalAccountId: creds.projectRef?.trim() || undefined,
        accountLabel: creds.projectRef?.trim() || "Trigger.dev project",
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const ref = creds.projectRef?.trim() || "default";
      let status: SyncedService["status"] = "healthy";
      let healthCode: string | null = null;
      let healthReason: string | null = null;

      try {
        const res = await providerFetch(fetchImpl, runsPath(creds, 5), {
          headers: bearerHeaders(creds.token),
        });
        if (res.ok) {
          const payload = (await res.json()) as {
            data?: Array<{ status?: string }>;
          };
          const runs = payload.data ?? [];
          if (runs.length >= 3) {
            const recent3 = runs.slice(0, 3);
            const failedCount = recent3.filter(
              (r) => mapJobStatus(r.status) === "error",
            ).length;
            if (failedCount === 3) {
              status = "degraded";
              healthCode = "degraded";
              healthReason = "Last 3 Trigger.dev runs failed";
            }
          }
        }
      } catch {
        // Non-fatal: keep healthy default if /runs probe is unavailable.
      }

      return [
        {
          externalId: `trigger:${ref}`,
          name: `Trigger.dev (${ref})`,
          kind: "worker",
          url: "https://cloud.trigger.dev/",
          region: null,
          status,
          metadata: { projectRef: ref, healthCode, healthReason },
        },
      ];
    },

    async listDeployments(
      creds: ConnectorCredentials,
      options,
    ): Promise<SyncedDeployment[]> {
      const limit = Math.min(options?.limit ?? 20, 50);
      const res = await providerFetch(fetchImpl, runsPath(creds, limit), {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) return [];
      const payload = (await res.json()) as {
        data?: Array<{
          id: string;
          taskIdentifier?: string;
          status?: string;
          createdAt?: string;
          finishedAt?: string;
          env?: { type?: string };
        }>;
      };
      return (payload.data ?? []).map((run) => ({
        externalDeploymentId: run.id,
        serviceExternalId: `trigger:${creds.projectRef?.trim() || "default"}`,
        commitSha: null,
        commitMessage: run.taskIdentifier ?? "Trigger.dev run",
        branch: null,
        environment: (run.env?.type ?? "production").toLowerCase(),
        status: mapJobStatus(run.status),
        url: null,
        preview: false,
        startedAt: safeIsoDate(run.createdAt),
        finishedAt: run.finishedAt ? safeIsoDate(run.finishedAt) : null,
        metadata: { rawStatus: run.status ?? null },
      }));
    },

    async tailLogs(creds, options): Promise<ConnectorLogEntry[]> {
      const limit = Math.min(options?.limit ?? 40, 50);
      const runs = await this.listDeployments(creds, {
        resourceId: options?.resourceId,
        limit,
      });
      return runs.map((run) => {
        const rawStatus =
          typeof run.metadata.rawStatus === "string"
            ? run.metadata.rawStatus
            : run.status.toUpperCase();
        const durMs = run.finishedAt
          ? Math.max(0, run.finishedAt.getTime() - run.startedAt.getTime())
          : null;
        const durSuffix = durMs !== null ? ` · ${Math.round(durMs)}ms` : "";
        return {
          id: `trigger-run-${run.externalDeploymentId}`,
          timestamp: run.startedAt.toISOString(),
          level:
            run.status === "error"
              ? "error"
              : run.status === "canceled"
                ? "warn"
                : "info",
          serviceName: run.serviceExternalId ?? options?.resourceId ?? "trigger_dev",
          deploymentId: run.externalDeploymentId,
          message: `[${rawStatus}] ${run.commitMessage ?? "Trigger.dev run"}${durSuffix} (${run.externalDeploymentId.slice(0, 12)})`,
        };
      });
    },

    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const runs = await this.listDeployments(creds, { limit: 50 });
      if (runs.length === 0) return [];
      const spanHours = (options.until.getTime() - options.since.getTime()) / 3_600_000;
      const stepMs = spanHours <= 48 ? 3_600_000 : 86_400_000;
      const buckets = new Map<
        string,
        {
          serviceExternalId: string | null;
          start: Date;
          completed: number;
          failed: number;
          retried: number;
          durations: number[];
        }
      >();

      for (const r of runs) {
        if (r.startedAt < options.since) continue;
        const dt = r.startedAt;
        const start =
          spanHours <= 48
            ? new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate(), dt.getUTCHours()))
            : new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
        const key = `${r.serviceExternalId ?? "trigger"}:${start.toISOString()}`;
        let cur = buckets.get(key);
        if (!cur) {
          cur = {
            serviceExternalId: r.serviceExternalId ?? null,
            start,
            completed: 0,
            failed: 0,
            retried: 0,
            durations: [],
          };
          buckets.set(key, cur);
        }
        if (r.status === "ready") cur.completed++;
        else if (r.status === "error") cur.failed++;
        else if (r.status === "building" || r.status === "queued") cur.retried++;
        if (r.finishedAt) {
          cur.durations.push(Math.max(0, r.finishedAt.getTime() - r.startedAt.getTime()));
        }
      }

      return Array.from(buckets.values()).map((b) => {
        b.durations.sort((a, z) => a - z);
        const p95 =
          b.durations.length > 0
            ? b.durations[Math.min(b.durations.length - 1, Math.ceil(0.95 * b.durations.length) - 1)]!
            : 0;
        return {
          serviceExternalId: b.serviceExternalId,
          category: "jobs",
          bucketStart: b.start,
          bucketEnd: new Date(b.start.getTime() + stepMs),
          metrics: {
            completed: b.completed,
            failed: b.failed,
            retried: b.retried,
            p95DurationMs: Math.round(p95),
          },
        };
      });
    },

    verifyWebhook() {
      return false;
    },
  };
}
