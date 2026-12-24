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

export function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  const candidate = (raw ?? fallback).trim().replace(/\/+$/, "");
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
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
