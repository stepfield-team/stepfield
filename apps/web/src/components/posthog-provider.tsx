"use client";

import { usePathname, useSearchParams } from "next/navigation";
import posthog from "posthog-js";
import { PostHogProvider as PHProvider } from "posthog-js/react";
import { Suspense, useEffect, useRef, type ReactNode } from "react";

const DEFAULT_EU_HOST = "https://eu.i.posthog.com";
const DEFAULT_EU_UI_HOST = "https://eu.posthog.com";

function resolveApiHost(configuredHost: string | undefined): string {
  const trimmed = configuredHost?.trim().replace(/\/$/, "");
  if (!trimmed || trimmed === DEFAULT_EU_HOST || trimmed === "https://eu.posthog.com") {
    return "/ingest";
  }
  return trimmed;
}

function resolveUiHost(configuredHost: string | undefined): string {
  const trimmed = configuredHost?.trim().replace(/\/$/, "");
  if (trimmed?.includes("us.i.posthog.com") || trimmed?.includes("us.posthog.com")) {
    return "https://us.posthog.com";
  }
  return DEFAULT_EU_UI_HOST;
}

function PostHogPageView() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const lastUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!pathname || !posthog.__loaded) return;
    const query = searchParams?.toString();
    const url = `${window.location.origin}${pathname}${query ? `?${query}` : ""}`;
    if (lastUrlRef.current === url) return;
    lastUrlRef.current = url;
    posthog.capture("$pageview", {
      $current_url: url,
      app_surface: "marketing",
    });
  }, [pathname, searchParams]);

  return null;
}

export function PostHogProvider({ children }: { children: ReactNode }) {
  const apiKey = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
  const configuredHost = process.env.NEXT_PUBLIC_POSTHOG_HOST;

  useEffect(() => {
    if (!apiKey || posthog.__loaded) return;

    posthog.init(apiKey, {
      api_host: resolveApiHost(configuredHost),
      ui_host: resolveUiHost(configuredHost),
      person_profiles: "identified_only",
      cross_subdomain_cookie: true,
      capture_pageview: false,
      capture_pageleave: true,
      autocapture: true,
      capture_exceptions: true,
      enable_heatmaps: true,
      session_recording: {
        maskAllInputs: true,
      },
      loaded: (client) => {
        client.register({ app_surface: "marketing" });
      },
    });
  }, [apiKey, configuredHost]);

  if (!apiKey) {
    return <>{children}</>;
  }

  return (
    <PHProvider client={posthog}>
      <Suspense fallback={null}>
        <PostHogPageView />
      </Suspense>
      {children}
    </PHProvider>
  );
}
