import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ProjectFilter } from "~/components/project-filter";
import { SpendChartSkeleton } from "~/components/section-skeletons";
import { EmptyState } from "~/components/ui";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";

export const Route = createFileRoute("/spend")({
  component: SpendPage,
});

export function SpendPage() {
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const [projectId, setProjectId] = useState("");

  const spend = useQuery({
    queryKey: ["spend", orgId, projectId],
    queryFn: () => api.listSpend(orgId, projectId || null),
    enabled: Boolean(session?.user && orgId),
  });

  const rows = spend.data?.items ?? [];
  const totalUsd = rows.reduce((sum, r) => sum + r.amountCents, 0) / 100;
  const byProvider = new Map<string, number>();
  for (const r of rows) {
    byProvider.set(r.provider, (byProvider.get(r.provider) ?? 0) + r.amountCents);
  }
  const chartData = Array.from(byProvider.entries()).map(([provider, cents]) => ({
    provider,
    usd: Number((cents / 100).toFixed(2)),
  }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
          Spend &amp; Scaling
        </h1>
        <div className="flex items-center gap-3">
          {rows.length > 0 ? (
            <span className="font-mono text-sm font-medium tabular-nums text-foreground">
              ${totalUsd.toFixed(2)}
            </span>
          ) : null}
          <ProjectFilter
            orgId={orgId}
            value={projectId}
            onChange={setProjectId}
            size="sm"
            className="w-46"
          />
        </div>
      </div>

      <p className="max-w-[78ch] text-[13px]/relaxed text-muted-foreground">
        Cross-provider billing snapshots ingested from your own connected infrastructure
        accounts—view all projects combined or filter to a single project.
      </p>

      {spend.isLoading ? (
        <SpendChartSkeleton />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No spend snapshots ingested yet"
          description={
            projectId
              ? "No spend snapshots are attributed to this project yet. Link Neon, Upstash, or billing-enabled services onto this project's Infra Board and refresh analytics."
              : "Stepfield records real billing totals once providers with billing or consumption scopes report metering snapshots."
          }
        />
      ) : (
        <div className="rounded-xl border border-sf-line bg-sf-panel p-5">
          <p className="text-xs text-muted-foreground">
            {projectId ? "Project recorded total" : "Combined total across all projects"}
          </p>
          <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-foreground">
            ${totalUsd.toFixed(2)}
          </p>
          <div className="mt-6 h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid stroke="var(--sf-line)" vertical={false} />
                <XAxis dataKey="provider" stroke="var(--muted-foreground)" fontSize={12} />
                <YAxis
                  stroke="var(--muted-foreground)"
                  fontSize={12}
                  tickFormatter={(v) => `$${v}`}
                />
                <Tooltip
                  contentStyle={{
                    background: "var(--sf-popover)",
                    border: "1px solid var(--sf-line-strong)",
                    borderRadius: 10,
                    color: "var(--foreground)",
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="usd" fill="var(--accent)" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}
