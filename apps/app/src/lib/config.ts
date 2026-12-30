/**
 * Browser-safe runtime origin configuration for `console.stepfield.dev`.
 * Overrides via Vite env vars (`VITE_AUTH_URL`, `VITE_API_URL`, `VITE_MCP_URL`, `VITE_WEB_URL`,
 * `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST`).
 */
export const CONSOLE_CONFIG = {
  authUrl:
    (import.meta.env.VITE_AUTH_URL as string | undefined)?.replace(/\/$/, "") ??
    "https://auth.stepfield.dev",
  apiUrl:
    (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ??
    "https://api.stepfield.dev",
  mcpUrl:
    (import.meta.env.VITE_MCP_URL as string | undefined)?.replace(/\/$/, "") ??
    "https://api.stepfield.dev/mcp",
  webUrl:
    (import.meta.env.VITE_WEB_URL as string | undefined)?.replace(/\/$/, "") ??
    (import.meta.env.DEV ? "http://localhost:3000" : "https://stepfield.dev"),
  posthogKey:
    (import.meta.env.VITE_POSTHOG_KEY as string | undefined)?.trim() ?? "",
  posthogHost:
    (import.meta.env.VITE_POSTHOG_HOST as string | undefined)?.trim().replace(/\/$/, "") ||
    "https://eu.i.posthog.com",
} as const;
