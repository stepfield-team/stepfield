import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

/**
 * Returns true strictly when `address` is a globally routable public unicast IP
 * (rejecting loopback, RFC 1918 private, link-local / cloud metadata 169.254.0.0/16,
 * CGNAT 100.64.0.0/10, IPv6 ULA fc00::/7, IPv4-mapped private IPv6 ::ffff:127.0.0.1,
 * multicast, unspecified, and reserved ranges).
 */
export function isPublicUnicastIp(address: string): boolean {
  const cleaned = address.trim().replace(/^\[|\]$/g, "");
  if (!cleaned) return false;
  try {
    let parsed = ipaddr.parse(cleaned);
    if (parsed.kind() === "ipv6") {
      const v6 = parsed as ipaddr.IPv6;
      if (v6.isIPv4MappedAddress()) {
        parsed = v6.toIPv4Address();
      }
    }
    return parsed.range() === "unicast";
  } catch {
    return false;
  }
}

/**
 * Synchronous hostname check rejecting loopback, cloud metadata names, single-label
 * Docker/intranet service names (e.g. `stepfield-vm`, `coolify`, `pgbouncer`, `redis`),
 * `.local` / `.internal` / `.localhost` suffixes, and non-unicast IP literals.
 */
export function isSafePublicHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return false;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa") ||
    host === "metadata.google.internal"
  ) {
    return false;
  }

  if (isIP(host)) {
    return isPublicUnicastIp(host);
  }

  // Reject single-label hostnames (Docker Compose / Kubernetes cluster DNS like `stepfield-clickhouse`)
  if (!host.includes(".") || host.startsWith(".") || host.endsWith(".")) {
    return false;
  }

  return true;
}

export interface SafePublicUrlResult {
  url: URL;
  resolvedAddress: string;
  family: 4 | 6;
}

/**
 * Validates that a user-supplied or discovered URL targets a public internet host
 * (never loopback, private RFC 1918, cloud metadata, or internal Docker services).
 * Performs DNS resolution and fails closed if ANY returned A or AAAA record is non-unicast.
 */
export async function assertSafePublicUrl(
  rawUrl: string,
  options: {
    allowHttp?: boolean;
    requireHttps?: boolean;
    allowIpLiterals?: boolean;
    disallowCredentials?: boolean;
  } = {},
): Promise<SafePublicUrlResult> {
  const {
    allowHttp = true,
    requireHttps = false,
    allowIpLiterals = false,
    disallowCredentials = true,
  } = options;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("URL is malformed.");
  }

  if (requireHttps) {
    if (parsed.protocol !== "https:") {
      throw new Error("URL must use https://.");
    }
  } else if (parsed.protocol !== "https:" && !(allowHttp && parsed.protocol === "http:")) {
    throw new Error("URL must use http:// or https://.");
  }

  if (disallowCredentials && (parsed.username || parsed.password)) {
    throw new Error("URL must not contain embedded credentials.");
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!allowIpLiterals && isIP(host)) {
    throw new Error("Direct IP addresses are not permitted.");
  }
  if (!isSafePublicHostname(host)) {
    throw new Error("URL targets a private, local, or internal network host.");
  }

  if (isIP(host)) {
    if (!isPublicUnicastIp(host)) {
      throw new Error("IP address is not publicly routable.");
    }
    return {
      url: parsed,
      resolvedAddress: host,
      family: isIP(host) === 6 ? 6 : 4,
    };
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookup(host, { all: true });
  } catch {
    throw new Error("Could not resolve target hostname.");
  }

  if (records.length === 0) {
    throw new Error("Target hostname returned no DNS records.");
  }

  for (const rec of records) {
    if (!isPublicUnicastIp(rec.address)) {
      throw new Error("Target hostname resolves to a private or non-public IP address.");
    }
  }

  const preferred = records.find((r) => r.family === 4) ?? records[0]!;
  return {
    url: parsed,
    resolvedAddress: preferred.address,
    family: preferred.family === 6 ? 6 : 4,
  };
}
