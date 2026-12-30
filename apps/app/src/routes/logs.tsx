import { createFileRoute } from "@tanstack/react-router";
import { PaginatedLogsTable } from "~/components/paginated-logs-table";
import { authClient } from "~/lib/auth-client";

export const Route = createFileRoute("/logs")({
  component: LogsPage,
});

function readInitialSearchParam(key: string): string {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get(key)?.trim() ?? "";
}

export function LogsPage() {
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;

  return (
    <PaginatedLogsTable
      orgId={orgId}
      initialProjectId={readInitialSearchParam("projectId")}
      initialRoutePattern={readInitialSearchParam("route")}
      title="Logs"
      subtitle="Redacted runtime and build logs indexed continuously in ClickHouse across your workspace."
      showProjectFilter
    />
  );
}
