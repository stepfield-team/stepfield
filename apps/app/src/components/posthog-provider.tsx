import { useRouterState } from "@tanstack/react-router";
import { PostHogProvider as PHProvider } from "posthog-js/react";
import { useEffect, useRef, type ReactNode } from "react";
import { authClient } from "~/lib/auth-client";
import {
  identifyConsoleUser,
  initConsolePostHog,
  isPostHogConfigured,
  posthog,
  setConsoleOrganizationGroup,
} from "~/lib/posthog";

function ConsolePostHogTracker() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });
  const { data: session } = authClient.useSession();
  const { data: orgs } = authClient.useListOrganizations();

  const lastUrlRef = useRef<string | null>(null);
  const lastUserKeyRef = useRef<string | null>(null);
  const lastOrgKeyRef = useRef<string | null>(null);

  useEffect(() => {
    initConsolePostHog();
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !posthog.__loaded) return;
    const url = `${window.location.origin}${pathname}${searchStr ?? ""}`;
    if (lastUrlRef.current === url) return;
    lastUrlRef.current = url;
    posthog.capture("$pageview", {
      $current_url: url,
      pathname,
      app_surface: "console",
    });
  }, [pathname, searchStr]);

  useEffect(() => {
    const u = session?.user;
    if (!u?.id) return;
    const key = `${u.id}:${u.email ?? ""}:${u.name ?? ""}`;
    if (lastUserKeyRef.current === key) return;
    lastUserKeyRef.current = key;
    identifyConsoleUser({
      id: u.id,
      email: u.email,
      name: u.name,
      emailVerified: u.emailVerified,
      createdAt: u.createdAt,
    });
  }, [session?.user]);

  useEffect(() => {
    const activeOrgId = session?.session?.activeOrganizationId;
    if (!activeOrgId || !orgs?.length) return;
    const activeOrg = orgs.find((o) => o.id === activeOrgId);
    if (!activeOrg) return;
    const key = `${activeOrg.id}:${activeOrg.slug}:${activeOrg.name}`;
    if (lastOrgKeyRef.current === key) return;
    lastOrgKeyRef.current = key;
    setConsoleOrganizationGroup({
      id: activeOrg.id,
      name: activeOrg.name,
      slug: activeOrg.slug,
    });
  }, [session?.session?.activeOrganizationId, orgs]);

  return null;
}

export function ConsolePostHogProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    initConsolePostHog();
  }, []);

  if (!isPostHogConfigured()) {
    return <>{children}</>;
  }

  return (
    <PHProvider client={posthog}>
      <ConsolePostHogTracker />
      {children}
    </PHProvider>
  );
}
