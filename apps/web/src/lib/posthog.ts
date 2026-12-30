"use client";

import posthog from "posthog-js";

export function captureMarketingEvent(
  event: string,
  properties?: Record<string, unknown>,
): void {
  if (typeof window === "undefined") return;
  if (!posthog.__loaded) return;
  posthog.capture(event, {
    app_surface: "marketing",
    ...properties,
  });
}
