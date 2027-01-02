export const DEFAULT_TIMEOUT_MS = 12_000;

export function bearerHeaders(
  token: string,
  extra?: Record<string, string>,
): Record<string, string> {
  return {
    Accept: "application/json",
    Authorization: `Bearer ${token}`,
    "User-Agent": "stepfield-control-plane/1.0",
    ...extra,
  };
}

export function basicAuthHeaders(
  username: string,
  password: string,
  extra?: Record<string, string>,
): Record<string, string> {
  const encoded = Buffer.from(`${username}:${password}`, "utf8").toString("base64");
  return {
    Accept: "application/json",
    Authorization: `Basic ${encoded}`,
    "User-Agent": "stepfield-control-plane/1.0",
    ...extra,
  };
}

export async function providerFetch(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  return fetchImpl(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(timeoutMs),
  });
}

/**
 * Wraps a `fetch` implementation so every outbound provider request that omits
 * an explicit `AbortSignal` is bounded by `timeoutMs` (default 12s).
 */
export function withDefaultTimeout(
  fetchImpl: typeof fetch,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): typeof fetch {
  return ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
    fetchImpl(input, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
    })) as typeof fetch;
}

const PRIVATE_IPV4_RE =
  /^(?:0\.|10\.|127\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|22[4-9]\.|2[3-5]\d\.)/;

/**
 * Synchronous SSRF hostname guard rejecting loopback, RFC 1918 / CGNAT / link-local
 * IP literals, IPv6 loopback/ULA/link-local, cloud metadata hosts, and single-label
 * internal Docker/Kubernetes hostnames (e.g. `stepfield-vm`, `coolify`, `pgbouncer`).
 */
export function isDisallowedBaseUrlHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "::1" ||
    host === "::" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa") ||
    host === "metadata.google.internal" ||
    host === "169.254.169.254"
  ) {
    return true;
  }
  if (PRIVATE_IPV4_RE.test(host)) return true;
  // Block numeric-only / hex / octal IPv4 obfuscations and IPv6 ULA / link-local / mapped IPv4
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) return true;
  if (host.includes(":")) {
    if (
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("fe80") ||
      host.startsWith("::ffff:")
    ) {
      return true;
    }
  }
  // Reject single-label hostnames (Docker Compose / cluster internal DNS)
  if (!host.includes(".") || host.startsWith(".") || host.endsWith(".")) {
    return true;
  }
  return false;
}

export function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  const candidate = (raw ?? fallback).trim().replace(/\/+$/, "");
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return fallback;
    }
    if (parsed.username || parsed.password || isDisallowedBaseUrlHost(parsed.hostname)) {
      return fallback;
    }
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
  } catch {
    return fallback;
  }
}

export function safeIsoDate(value: string | number | null | undefined): Date {
  if (!value) return new Date();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}
