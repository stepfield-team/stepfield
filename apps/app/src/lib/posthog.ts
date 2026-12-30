import posthog from "posthog-js";
import { CONSOLE_CONFIG } from "./config";

const DEFAULT_EU_UI_HOST = "https://eu.posthog.com";

let initialized = false;

function resolveUiHost(apiHost: string): string {
  if (apiHost.includes("us.i.posthog.com") || apiHost.includes("us.posthog.com")) {
    return "https://us.posthog.com";
  }
  return DEFAULT_EU_UI_HOST;
}

export function isPostHogConfigured(): boolean {
  return Boolean(CONSOLE_CONFIG.posthogKey);
}

export function initConsolePostHog(): typeof posthog | null {
  if (typeof window === "undefined") return null;
  if (!CONSOLE_CONFIG.posthogKey) return null;
  if (initialized || posthog.__loaded) {
    initialized = true;
    return posthog;
  }

  posthog.init(CONSOLE_CONFIG.posthogKey, {
    api_host: CONSOLE_CONFIG.posthogHost,
    ui_host: resolveUiHost(CONSOLE_CONFIG.posthogHost),
    person_profiles: "identified_only",
    cross_subdomain_cookie: true,
    capture_pageview: false,
    capture_pageleave: true,
    autocapture: true,
    capture_exceptions: true,
    enable_heatmaps: true,
    session_recording: {
      // Never record API tokens, passwords, webhook secrets, or customer log snippets.
      maskAllInputs: true,
      maskTextSelector: "[data-ph-mask], pre, code, [data-secret]",
    },
    loaded: (client) => {
      client.register({ app_surface: "console" });
    },
  });

  initialized = true;
  return posthog;
}

export function captureConsoleEvent(
  event: string,
  properties?: Record<string, unknown>,
): void {
  if (typeof window === "undefined") return;
  if (!posthog.__loaded) return;
  posthog.capture(event, {
    app_surface: "console",
    ...properties,
  });
}

export function identifyConsoleUser(user: {
  id: string;
  email?: string | null;
  name?: string | null;
  emailVerified?: boolean | null;
  createdAt?: string | Date | null;
}): void {
  if (typeof window === "undefined" || !posthog.__loaded) return;
  posthog.identify(user.id, {
    ...(user.email ? { email: user.email } : {}),
    ...(user.name ? { name: user.name } : {}),
    ...(typeof user.emailVerified === "boolean" ? { email_verified: user.emailVerified } : {}),
    ...(user.createdAt
      ? {
          created_at:
            user.createdAt instanceof Date
              ? user.createdAt.toISOString()
              : String(user.createdAt),
        }
      : {}),
  });
}

export function setConsoleOrganizationGroup(org: {
  id: string;
  name?: string | null;
  slug?: string | null;
  plan?: string | null;
}): void {
  if (typeof window === "undefined" || !posthog.__loaded) return;
  posthog.group("organization", org.id, {
    ...(org.name ? { name: org.name } : {}),
    ...(org.slug ? { slug: org.slug } : {}),
    ...(org.plan ? { plan: org.plan } : {}),
  });
}

export function resetConsoleAnalytics(): void {
  if (typeof window === "undefined" || !posthog.__loaded) return;
  posthog.reset();
}

export { posthog };
