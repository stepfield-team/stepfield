import type { ProviderId } from "@stepfield/contracts";
import { createCloudflareDnsConnector } from "./cloudflare-dns";
import { createGitHubConnector } from "./github";
import {
  createInngestConnector,
  createNeonConnector,
  createSupabaseConnector,
  createTriggerDevConnector,
  createUpstashConnector,
} from "./providers/data-jobs";
import {
  createCoolifyConnector,
  createFlyConnector,
  createNetlifyConnector,
  createRailwayConnector,
  createRenderConnector,
} from "./providers/hosting";
import {
  createBetterStackConnector,
  createGoogleAnalyticsConnector,
  createPostHogConnector,
  createResendConnector,
  createSentryConnector,
} from "./providers/observability";
import type { ProviderConnector } from "./types";
import { createVercelConnector } from "./vercel";

export * from "./catalog";
export * from "./manifests";
export * from "./types";
export * from "./http";
export * from "./oauth";
export * from "./github";
export * from "./log-apm";
export * from "./repo-detector";
export * from "./vercel";
export * from "./cloudflare-dns";
export * from "./providers/hosting";
export * from "./providers/data-jobs";
export * from "./providers/observability";

export function getConnector(
  provider: ProviderId,
  fetchImpl?: typeof fetch,
): ProviderConnector {
  switch (provider) {
    case "github":
      return createGitHubConnector(fetchImpl);
    case "vercel":
      return createVercelConnector(fetchImpl);
    case "cloudflare_dns":
      return createCloudflareDnsConnector(fetchImpl);
    case "render":
      return createRenderConnector(fetchImpl);
    case "railway":
      return createRailwayConnector(fetchImpl);
    case "fly":
      return createFlyConnector(fetchImpl);
    case "netlify":
      return createNetlifyConnector(fetchImpl);
    case "coolify":
      return createCoolifyConnector(fetchImpl);
    case "supabase":
      return createSupabaseConnector(fetchImpl);
    case "neon":
      return createNeonConnector(fetchImpl);
    case "upstash":
      return createUpstashConnector(fetchImpl);
    case "inngest":
      return createInngestConnector(fetchImpl);
    case "trigger_dev":
      return createTriggerDevConnector(fetchImpl);
    case "sentry":
      return createSentryConnector(fetchImpl);
    case "better_stack":
      return createBetterStackConnector(fetchImpl);
    case "posthog":
      return createPostHogConnector(fetchImpl);
    case "google_analytics":
      return createGoogleAnalyticsConnector(fetchImpl);
    case "resend":
      return createResendConnector(fetchImpl);
  }
}
