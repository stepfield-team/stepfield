import type {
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
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "cloudflare_dns",
    fetchImpl,
    capabilities: {
      canFetchAnalytics: false,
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

    verifyWebhook(): boolean {
      return false;
    },
  };
}
