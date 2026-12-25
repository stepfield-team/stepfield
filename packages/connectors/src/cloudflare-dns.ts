import type {
  ConnectorCredentials,
  ConnectorDryRunResult,
  ConnectorExecuteResult,
  ConnectorLogEntry,
  ConnectorVerifyResult,
  ProviderConnector,
  SyncedDeployment,
  SyncedService,
} from "./types";

const CF_API = "https://api.cloudflare.com/client/v4";

/**
 * Strictly DNS-only Cloudflare connector.
 * Never requests or invokes Workers, R2, Pages, or Billing endpoints.
 */
export function createCloudflareDnsConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "cloudflare_dns",
    fetchImpl,
    capabilities: {
      canProvision: true,
      canDeploy: true,
      canSyncEnv: false,
      canDestroy: true,
      canRollback: false,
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
      // Zone-less tokens: attempt read-only account lookup (never Workers/R2/Billing).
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
        result?: Array<{ id: string; name: string; status: string }>;
      };

      return (data.result ?? []).map((zone) => ({
        externalId: zone.id,
        name: zone.name,
        kind: "dns",
        url: `https://${zone.name}`,
        region: "global-dns",
        status: zone.status === "active" ? "healthy" : "degraded",
        metadata: { scope: "dns_only", zoneStatus: zone.status },
      }));
    },

    async listDeployments(): Promise<SyncedDeployment[]> {
      return [];
    },

    async tailLogs(): Promise<ConnectorLogEntry[]> {
      return [];
    },

    async dryRun(
      _creds: ConnectorCredentials,
      action: string,
      payload: Record<string, unknown>,
    ): Promise<ConnectorDryRunResult> {
      return {
        ok: true,
        action,
        summary: "Cloudflare DNS-only connector produced a reviewable record patch.",
        diff: payload,
        warnings: ["Scope strictly limited to DNS records (A, AAAA, CNAME, TXT)."],
      };
    },

    async provision(creds, input) {
      const dns = input.dnsRecord;
      if (!dns?.name || !dns?.content) {
        return {
          ok: false,
          message: "Cloudflare DNS requires a record name (hostname) and target content.",
        };
      }

      let zoneId = dns.zoneId?.trim();
      if (!zoneId) {
        const zonesRes = await fetchImpl(`${CF_API}/zones?per_page=50`, {
          headers: { Authorization: `Bearer ${creds.token}` },
        });
        if (!zonesRes.ok) {
          return {
            ok: false,
            message: `Cloudflare zone lookup failed (${zonesRes.status}).`,
          };
        }
        const zData = (await zonesRes.json()) as {
          result?: Array<{ id: string; name: string }>;
        };
        const host = dns.name.toLowerCase();
        const matchedZone = (zData.result ?? []).find(
          (z) => host === z.name.toLowerCase() || host.endsWith(`.${z.name.toLowerCase()}`),
        );
        zoneId = matchedZone?.id;
      }

      if (!zoneId) {
        return {
          ok: false,
          message: `No Cloudflare DNS zone matched "${dns.name}". Confirm the domain exists in your Cloudflare account.`,
        };
      }

      const cleanContent = dns.content.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
      // Check if an identical record name + type already exists to upsert cleanly
      const listRes = await fetchImpl(
        `${CF_API}/zones/${encodeURIComponent(zoneId)}/dns_records?type=${encodeURIComponent(dns.type)}&name=${encodeURIComponent(dns.name)}`,
        { headers: { Authorization: `Bearer ${creds.token}` } },
      );
      let existingRecordId: string | null = null;
      if (listRes.ok) {
        const existingData = (await listRes.json()) as {
          result?: Array<{ id: string }>;
        };
        existingRecordId = existingData.result?.[0]?.id ?? null;
      }

      const targetUrl = existingRecordId
        ? `${CF_API}/zones/${encodeURIComponent(zoneId)}/dns_records/${encodeURIComponent(existingRecordId)}`
        : `${CF_API}/zones/${encodeURIComponent(zoneId)}/dns_records`;
      const method = existingRecordId ? "PATCH" : "POST";

      const writeRes = await fetchImpl(targetUrl, {
        method,
        headers: {
          Authorization: `Bearer ${creds.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          type: dns.type,
          name: dns.name,
          content: cleanContent,
          proxied: dns.type === "TXT" ? false : Boolean(dns.proxied ?? true),
          ttl: 1,
        }),
      });
      if (!writeRes.ok) {
        const text = await writeRes.text().catch(() => "");
        return {
          ok: false,
          message: `Cloudflare DNS write failed (${writeRes.status}): ${text.slice(0, 180)}`,
        };
      }
      const written = (await writeRes.json()) as {
        success?: boolean;
        result?: { id: string; name: string; content: string; type: string };
      };
      if (!written.success || !written.result?.id) {
        return {
          ok: false,
          message: "Cloudflare DNS API rejected the record patch.",
        };
      }

      const publicUrl = `https://${written.result.name}`;
      return {
        ok: true,
        externalId: `${zoneId}:${written.result.id}`,
        name: written.result.name,
        url: publicUrl,
        region: "global-dns",
        outputs: {
          CUSTOM_DOMAIN_URL: publicUrl,
          PUBLIC_URL: publicUrl,
        },
        metadata: {
          scope: "dns_only",
          zoneId,
          recordId: written.result.id,
          recordType: written.result.type,
          content: written.result.content,
        },
      };
    },

    async execute(creds, action, payload): Promise<ConnectorExecuteResult> {
      if (action === "dns:upsert" && this.provision) {
        const res = await this.provision(creds, {
          name: String(payload.name ?? "dns"),
          kind: "dns",
          dnsRecord: {
            zoneId: typeof payload.zoneId === "string" ? payload.zoneId : undefined,
            type: (payload.type === "A" || payload.type === "TXT" ? payload.type : "CNAME"),
            name: String(payload.name ?? ""),
            content: String(payload.content ?? ""),
            proxied: payload.proxied !== false,
          },
        });
        return {
          ok: res.ok,
          summary: res.ok
            ? `Upserted Cloudflare DNS record ${res.name}.`
            : (res.message ?? "Cloudflare DNS write failed."),
          externalActionId: res.externalId,
        };
      }
      return {
        ok: false,
        summary: `Unsupported Cloudflare DNS action "${action}". Scope is strictly DNS records only.`,
      };
    },

    async destroy(creds, externalId, metadata) {
      let zoneId = typeof metadata?.zoneId === "string" ? metadata.zoneId : "";
      let recordId = typeof metadata?.recordId === "string" ? metadata.recordId : "";
      if ((!zoneId || !recordId) && externalId.includes(":")) {
        const [z, r] = externalId.split(":");
        zoneId ||= z ?? "";
        recordId ||= r ?? "";
      }
      if (!zoneId || !recordId) {
        return {
          ok: false,
          summary:
            "Cannot delete an entire Cloudflare DNS zone from a service card. Only Stepfield-managed DNS records can be deleted remotely.",
        };
      }
      const res = await fetchImpl(
        `${CF_API}/zones/${encodeURIComponent(zoneId)}/dns_records/${encodeURIComponent(recordId)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${creds.token}` },
        },
      );
      if (!res.ok && res.status !== 404) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          summary: `Cloudflare DNS record deletion failed (${res.status}): ${text.slice(0, 180)}`,
        };
      }
      return { ok: true, summary: `Deleted Cloudflare DNS record ${recordId}.` };
    },

    verifyWebhook(): boolean {
      return false;
    },
  };
}
