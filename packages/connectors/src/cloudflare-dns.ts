import { withDefaultTimeout } from "./http";
import type {
  ConnectorAnalyticsSample,
  ConnectorCredentials,
  ConnectorLogEntry,
  ConnectorVerifyResult,
  ProviderConnector,
  SyncedDeployment,
  SyncedService,
} from "./types";

const CF_API = "https://api.cloudflare.com/client/v4";

/**
 * Strictly read-only DNS Cloudflare connector.
 * Never requests or invokes DNS writes, Workers, R2, Pages, or Billing endpoints.
 */
export function createCloudflareDnsConnector(
  rawFetchImpl: typeof fetch = fetch,
): ProviderConnector {
  const fetchImpl = withDefaultTimeout(rawFetchImpl);
  return {
    provider: "cloudflare_dns",
    fetchImpl,
    capabilities: {
      canFetchAnalytics: true,
      canFetchSpend: false,
    },

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const res = await fetchImpl(`${CF_API}/zones?per_page=5`, {
        headers: { Authorization: `Bearer ${creds.token}` },
      });
      if (!res.ok) {
        return { ok: false, message: `Cloudflare DNS API returned ${res.status}` };
      }
      const data = (await res.json()) as {
        success?: boolean;
        result?: Array<{
          id: string;
          name: string;
          account?: { id?: string; name?: string };
        }>;
      };
      if (!data.success) {
        return { ok: false, message: "Cloudflare token rejected for DNS zone read." };
      }
      const first = data.result?.[0];
      if (first?.account?.id) {
        return {
          ok: true,
          externalAccountId: `cf:acct:${first.account.id}`,
          accountLabel:
            first.account.name ??
            `${first.name} (+${Math.max(0, (data.result?.length ?? 1) - 1)} zones)`,
        };
      }
      try {
        const acctRes = await fetchImpl(`${CF_API}/accounts?per_page=1`, {
          headers: { Authorization: `Bearer ${creds.token}` },
        });
        if (acctRes.ok) {
          const acctData = (await acctRes.json()) as {
            result?: Array<{ id?: string; name?: string }>;
          };
          const acct = acctData.result?.[0];
          if (acct?.id) {
            return {
              ok: true,
              externalAccountId: `cf:acct:${acct.id}`,
              accountLabel: acct.name ?? "Cloudflare account",
            };
          }
        }
      } catch {
        // Leave externalAccountId undefined so unrelated zone-less tokens never collide.
      }
      return {
        ok: true,
        externalAccountId: undefined,
        accountLabel: first
          ? `${first.name} (+${Math.max(0, (data.result?.length ?? 1) - 1)} zones)`
          : "No zones",
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const res = await fetchImpl(`${CF_API}/zones?per_page=50`, {
        headers: { Authorization: `Bearer ${creds.token}` },
      });
      if (!res.ok) {
        throw new Error(`Cloudflare DNS listResources failed (${res.status})`);
      }
      const data = (await res.json()) as {
        result?: Array<{ id: string; name: string; status: string; paused?: boolean }>;
      };

      return (data.result ?? []).map((zone) => {
        const zStatus = (zone.status ?? "").toLowerCase();
        let status: SyncedService["status"] = "degraded";
        let healthCode: string | null = null;
        let healthReason: string | null = null;

        if (zStatus === "moved" || zStatus === "deactivated" || zStatus === "deleted") {
          status = "down";
          healthCode = "stopped";
          healthReason = `Cloudflare DNS zone ${zStatus}`;
        } else if (zone.paused) {
          status = "degraded";
          healthCode = "paused";
          healthReason = "Cloudflare DNS zone paused (proxy bypassed)";
        } else if (zStatus === "active") {
          status = "healthy";
        } else {
          status = "degraded";
          healthCode = "degraded";
          healthReason = `Cloudflare DNS zone ${zStatus || "pending"}`;
        }

        return {
          externalId: zone.id,
          name: zone.name,
          kind: "dns",
          url: `https://${zone.name}`,
          region: "global-dns",
          status,
          metadata: {
            scope: "dns_read_only",
            zoneStatus: zone.status,
            paused: Boolean(zone.paused),
            healthCode,
            healthReason,
          },
        };
      });
    },

    async listDeployments(): Promise<SyncedDeployment[]> {
      return [];
    },

    async tailLogs(): Promise<ConnectorLogEntry[]> {
      return [];
    },

    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const zoneIds = (options.resourceIds ?? []).slice(0, 8);
      if (zoneIds.length === 0) return [];

      const spanHours = (options.until.getTime() - options.since.getTime()) / 3_600_000;
      const useHourly = spanHours <= 48;
      const sinceIso = options.since.toISOString();
      const untilIso = options.until.toISOString();
      const sinceDate = sinceIso.slice(0, 10);
      const untilDate = untilIso.slice(0, 10);

      const query = useHourly
        ? `query ZoneHttpHourly($zoneTag: String!, $since: Time!, $until: Time!) {
            viewer {
              zones(filter: { zoneTag: $zoneTag }) {
                httpRequests1hGroups(limit: 48, orderBy: [datetime_ASC], filter: { datetime_geq: $since, datetime_leq: $until }) {
                  dimensions { datetime }
                  sum {
                    requests
                    cachedRequests
                    bytes
                    threats
                    responseStatusMap { edgeResponseStatus requests }
                  }
                }
              }
            }
          }`
        : `query ZoneHttpDaily($zoneTag: String!, $since: Date!, $until: Date!) {
            viewer {
              zones(filter: { zoneTag: $zoneTag }) {
                httpRequests1dGroups(limit: 31, orderBy: [date_ASC], filter: { date_geq: $since, date_leq: $until }) {
                  dimensions { date }
                  sum {
                    requests
                    cachedRequests
                    bytes
                    threats
                    responseStatusMap { edgeResponseStatus requests }
                  }
                }
              }
            }
          }`;

      const out: ConnectorAnalyticsSample[] = [];
      for (const zoneId of zoneIds) {
        try {
          const res = await fetchImpl(`${CF_API}/graphql`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${creds.token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              query,
              variables: useHourly
                ? { zoneTag: zoneId, since: sinceIso, until: untilIso }
                : { zoneTag: zoneId, since: sinceDate, until: untilDate },
            }),
          });
          if (!res.ok) continue;
          const payload = (await res.json()) as {
            errors?: unknown[];
            data?: {
              viewer?: {
                zones?: Array<{
                  httpRequests1hGroups?: Array<{
                    dimensions?: { datetime?: string };
                    sum?: {
                      requests?: number;
                      cachedRequests?: number;
                      bytes?: number;
                      threats?: number;
                      responseStatusMap?: Array<{
                        edgeResponseStatus?: number;
                        requests?: number;
                      }>;
                    };
                  }>;
                  httpRequests1dGroups?: Array<{
                    dimensions?: { date?: string };
                    sum?: {
                      requests?: number;
                      cachedRequests?: number;
                      bytes?: number;
                      threats?: number;
                      responseStatusMap?: Array<{
                        edgeResponseStatus?: number;
                        requests?: number;
                      }>;
                    };
                  }>;
                }>;
              };
            };
          };
          if (payload.errors?.length) continue;
          const zone = payload.data?.viewer?.zones?.[0];
          const groups = useHourly
            ? zone?.httpRequests1hGroups ?? []
            : zone?.httpRequests1dGroups ?? [];

          for (const g of groups) {
            const rawDim = useHourly
              ? (g.dimensions as { datetime?: string } | undefined)?.datetime
              : (g.dimensions as { date?: string } | undefined)?.date;
            if (!rawDim) continue;
            const start = new Date(useHourly ? rawDim : `${rawDim}T00:00:00Z`);
            if (Number.isNaN(start.getTime())) continue;
            const end = new Date(start.getTime() + (useHourly ? 3_600_000 : 86_400_000));
            const sum = g.sum ?? {};
            let count2xx = 0;
            let count4xx = 0;
            let count5xx = 0;
            for (const row of sum.responseStatusMap ?? []) {
              const code = row.edgeResponseStatus ?? 0;
              const cnt = row.requests ?? 0;
              if (code >= 200 && code < 400) count2xx += cnt;
              else if (code >= 400 && code < 500) count4xx += cnt;
              else if (code >= 500) count5xx += cnt;
            }
            const totalReq = sum.requests ?? count2xx + count4xx + count5xx;
            if (totalReq <= 0) continue;
            out.push({
              serviceExternalId: zoneId,
              category: "http",
              bucketStart: start,
              bucketEnd: end,
              metrics: {
                requests: totalReq,
                cachedRequests: sum.cachedRequests ?? 0,
                bytes: sum.bytes ?? 0,
                threats: sum.threats ?? 0,
                count2xx,
                count4xx,
                count5xx,
              },
            });
          }
        } catch {
          // Gracefully skip zones when token only has DNS read scope.
        }
      }
      return out;
    },

    verifyWebhook(): boolean {
      return false;
    },
  };
}
