import type { Metadata } from "next";
import { IntegrationsView } from "@/components/integrations-view";

export const metadata: Metadata = {
  title: "Integrations",
  description:
    "Connect Vercel, Render, Railway, Fly.io, Netlify, Cloudflare DNS, GitHub, Supabase, Neon, Upstash, Inngest, Trigger.dev, Sentry, Better Stack, PostHog, Google Analytics, Resend, and MCP coding agents with strictly read-only scopes and zero migration.",
};

export default function IntegrationsPage() {
  return <IntegrationsView />;
}
