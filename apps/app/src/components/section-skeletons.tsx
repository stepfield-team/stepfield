import { Skeleton } from "@stepfield/ui";
import { parseConsolePath } from "~/lib/workspace-routes";

function Bar({ className, delayMs }: { className: string; delayMs?: number }) {
  return <Skeleton className={className} delayMs={delayMs} />;
}

/** Skeleton matching the Project Overview page (header + 4 KPI cards + trend/health row + signal strip + service cards + deployments). */
export function ProjectOverviewSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading project overview"
      className="@container mx-auto w-full max-w-280 space-y-4 pb-3"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Bar className="h-6 w-36 rounded-lg" />
          <Bar className="h-5.5 w-20 rounded-md" delayMs={40} />
          <Bar className="h-5.5 w-24 rounded-md" delayMs={70} />
        </div>
        <div className="flex items-center gap-2">
          <Bar className="hidden h-3.5 w-24 rounded-full sm:block" delayMs={60} />
          <Bar className="size-8 rounded-lg" delayMs={90} />
          <Bar className="h-8 w-22 rounded-lg" delayMs={120} />
        </div>
      </div>

      {/* 4 KPI cards (first card matches accent Services Online hero) */}
      <div className="grid grid-cols-2 gap-2.5 @2xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className={`flex min-h-26 flex-col justify-between rounded-xl border p-3.5 ${
              i === 0 ? "border-accent/25 bg-accent/12" : "border-sf-line bg-sf-panel"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Bar className="size-5 rounded-md" delayMs={i * 55} />
                <Bar className="h-3 w-20 rounded-full" delayMs={i * 55 + 25} />
              </div>
              <Bar className="size-3.5 rounded-sm" delayMs={i * 55 + 40} />
            </div>
            <Bar className="h-6 w-16 rounded-md" delayMs={i * 55 + 55} />
            <Bar className="h-3.5 w-24 rounded-full" delayMs={i * 55 + 80} />
          </div>
        ))}
      </div>

      {/* 7:5 Telemetry + Health Row */}
      <div className="grid gap-2.5 @3xl:grid-cols-12">
        <div className="flex h-56 flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4 @3xl:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <Bar className="h-4 w-44 rounded-full" />
            <Bar className="h-7 w-32 rounded-lg" delayMs={60} />
          </div>
          <div className="mt-3 flex flex-1 items-end gap-2 border-b border-sf-line px-1 pb-2">
            {["h-12", "h-22", "h-16", "h-28", "h-20", "h-24", "h-14", "h-20"].map((h, idx) => (
              <Bar key={idx} className={`${h} flex-1 rounded-t-md`} delayMs={idx * 45} />
            ))}
          </div>
        </div>
        <div className="flex h-56 flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4 @3xl:col-span-5">
          <div className="space-y-2.5">
            <Bar className="h-4 w-28 rounded-md" />
            <Bar className="h-5 w-4/5 rounded-md" delayMs={50} />
            <Bar className="h-3.5 w-2/3 rounded-full" delayMs={85} />
            <div className="flex items-center gap-2 pt-2">
              <Bar className="h-8 w-28 rounded-lg" delayMs={120} />
              <Bar className="h-4 w-20 rounded-full" delayMs={150} />
            </div>
          </div>
          <div className="flex items-center gap-4 border-t border-sf-line pt-3">
            <Bar className="h-3 w-20 rounded-full" delayMs={160} />
            <Bar className="h-3 w-20 rounded-full" delayMs={190} />
          </div>
        </div>
      </div>

      {/* Service Cards Grid (card-only) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <Bar className="h-4 w-24 rounded-full" />
          <Bar className="h-3.5 w-20 rounded-full" delayMs={40} />
        </div>
        <div className="grid gap-3 @lg:grid-cols-2 @3xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-3 rounded-xl border border-sf-line bg-sf-panel p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Bar className="size-8 rounded-lg" delayMs={i * 60} />
                  <div className="space-y-1.5">
                    <Bar className="h-3.5 w-24 rounded-full" delayMs={i * 60 + 25} />
                    <Bar className="h-3 w-20 rounded-full" delayMs={i * 60 + 45} />
                  </div>
                </div>
                <Bar className="h-5.5 w-18 rounded-md" delayMs={i * 60 + 60} />
              </div>
              <div className="grid grid-cols-2 gap-3 border-t border-sf-line pt-3">
                <div className="space-y-1.5">
                  <Bar className="h-3 w-14 rounded-full" delayMs={i * 60 + 80} />
                  <Bar className="h-3.5 w-20 rounded-full" delayMs={i * 60 + 95} />
                </div>
                <div className="space-y-1.5">
                  <Bar className="h-3 w-10 rounded-full" delayMs={i * 60 + 80} />
                  <Bar className="h-3.5 w-16 rounded-full" delayMs={i * 60 + 95} />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Recent Deployments */}
      <DeploymentsListSkeleton rows={3} />
    </div>
  );
}

/** Picks the exact matching skeleton for any console pathname so reloads never flash the wrong layout. */
export function WorkspaceRouteSkeleton({ pathname }: { pathname?: string }) {
  const cleanPath = (pathname ?? "").split("?")[0] ?? "";
  const { section, projectSlug, projectTab } = parseConsolePath(cleanPath);

  if (section === "projects" && projectSlug) {
    switch (projectTab) {
      case "board":
        return <TopologySkeleton fullBleed />;
      case "api":
      case "frontend":
      case "database":
      case "cache":
      case "jobs":
        return <ProjectDetailSkeleton />;
      case "deployments":
        return <DeploymentsListSkeleton rows={5} />;
      case "logs":
        return <LogsStreamSkeleton rows={12} />;
      case "incidents":
        return <IncidentsListSkeleton rows={4} />;
      case "connections":
        return <ConnectionsGridSkeleton />;
      case "spend":
        return <SpendChartSkeleton />;
      case "settings":
        return <ProjectSettingsSkeleton />;
      default:
        return <ProjectOverviewSkeleton />;
    }
  }

  switch (section) {
    case "projects":
      return <ProjectsGridSkeleton />;
    case "board":
      return <TopologySkeleton fullBleed />;
    case "deployments":
      return <DeploymentsListSkeleton rows={5} />;
    case "audit":
      return <DataTableSkeleton rows={8} cols={5} />;
    case "incidents":
      return <IncidentsListSkeleton rows={4} />;
    case "logs":
      return <LogsStreamSkeleton rows={12} />;
    case "connections":
      return <ConnectionsGridSkeleton />;
    case "spend":
      return <SpendChartSkeleton />;
    case "billing":
      return <BillingSkeleton />;
    case "mcp":
      return <McpWorkspaceSkeleton />;
    default:
      return <OverviewSkeleton />;
  }
}

/** Skeleton matching the AI Workspace Overview (heading, 2:1 pulse, presets, and bottom composer). */
export function OverviewSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading workspace overview"
      className="flex min-h-full flex-1 flex-col justify-between -mb-2 lg:-mb-3"
    >
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col items-center justify-center sm:hidden">
        <Bar className="mb-4 size-8 rounded-md" />
        <Bar className="h-8 w-32 rounded-lg" delayMs={45} />
        <Bar className="mt-1 h-5 w-48 rounded-lg" delayMs={75} />
        <Bar className="mt-7 h-17 w-full rounded-2xl" delayMs={110} />
        <div className="mt-4 flex w-full gap-2 overflow-hidden">
          <Bar className="h-9 w-44 shrink-0 rounded-full" />
          <Bar className="h-9 w-44 shrink-0 rounded-full" delayMs={80} />
        </div>
      </div>
      <div className="mx-auto hidden w-full max-w-2xl flex-1 flex-col items-center justify-center px-1 py-3 sm:flex">
        <div className="mb-5 flex flex-col items-center space-y-2 text-center">
          <Bar className="h-6 w-68 rounded-lg" />
          <Bar className="h-3.5 w-80 max-w-full rounded-full" delayMs={55} />
        </div>

        {/* 2:1 Bento Row */}
        <div className="grid w-full grid-cols-1 items-stretch gap-2.5 md:grid-cols-3">
          {/* Deployments Graph Skeleton (2 cols) */}
          <div className="flex flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-3.5 md:col-span-2">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1.5">
                <Bar className="h-3 w-32 rounded-full" />
                <div className="flex items-baseline gap-2">
                  <Bar className="h-5 w-10 rounded-md" delayMs={45} />
                  <Bar className="h-3.5 w-16 rounded-full" delayMs={80} />
                </div>
              </div>
              <Bar className="h-3 w-12 rounded-full" delayMs={60} />
            </div>
            <div className="mt-3 flex h-22 items-end gap-2 border-b border-sf-line px-1 pb-1.5">
              {["h-8", "h-14", "h-10", "h-18", "h-12", "h-16", "h-10"].map((h, idx) => (
                <Bar key={idx} className={`${h} flex-1 rounded-t-md`} delayMs={idx * 45} />
              ))}
            </div>
          </div>

          {/* Services Online Hero Skeleton (1 col) */}
          <div className="flex flex-col justify-between rounded-xl border border-accent/25 bg-accent/12 p-3.5">
            <div className="flex items-center gap-1.5">
              <Bar className="size-5.5 rounded-md" delayMs={50} />
              <Bar className="h-3 w-22 rounded-full" delayMs={75} />
            </div>
            <div className="my-2.5 space-y-2">
              <Bar className="h-6 w-18 rounded-md" delayMs={95} />
              <Bar className="h-1.5 w-full rounded-full" delayMs={120} />
            </div>
            <div className="flex items-center gap-1.5">
              <Bar className="h-4 w-16 rounded-full" delayMs={140} />
              <Bar className="h-3 w-16 rounded-full" delayMs={165} />
            </div>
          </div>
        </div>

        {/* Preset Prompt Pills Skeleton */}
        <div className="mt-3.5 flex w-full flex-wrap items-center justify-center gap-1.5">
          {["w-36", "w-34", "w-38", "w-30"].map((w, idx) => (
            <Bar key={w} className={`h-7 rounded-full ${w}`} delayMs={120 + idx * 45} />
          ))}
        </div>
      </div>

      <div className="space-y-3 sm:hidden">
        <Bar className="h-8 w-32 rounded-full" />
        <Bar className="h-23 w-full rounded-3xl" delayMs={60} />
      </div>
      <div className="mx-auto hidden w-full max-w-2xl px-1 sm:block">
        <div className="rounded-[20px] border border-sf-line bg-sf-inset p-1">
          <div className="flex items-center px-1.5 pt-0.5 pb-1">
            <Bar className="h-6 w-26 rounded-full" delayMs={60} />
          </div>
          <div className="rounded-2xl border border-sf-line-strong bg-sf-panel px-2.5 pt-2.5 pb-1.5">
            <Bar className="h-4 w-56 rounded-full" delayMs={95} />
            <div className="mt-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Bar className="size-7 rounded-full" delayMs={120} />
                <Bar className="h-7 w-34 rounded-full" delayMs={150} />
              </div>
              <div className="flex items-center gap-1.5">
                <Bar className="h-7 w-28 rounded-full" delayMs={175} />
                <Bar className="size-7 rounded-full" delayMs={200} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Skeleton matching the redesigned Projects card grid (title/repo, provider icons strip, footer). */
export function ProjectsGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div
      role="status"
      aria-label="Loading projects"
      className="grid gap-3 md:grid-cols-2 xl:grid-cols-3"
    >
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="flex flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4"
        >
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5">
                <Bar className="h-4 w-32 rounded-full" delayMs={i * 65} />
                <Bar className="h-3 w-40 rounded-full" delayMs={i * 65 + 30} />
              </div>
              <Bar className="h-5 w-18 rounded-md" delayMs={i * 65 + 55} />
            </div>
            <div className="flex items-center justify-between gap-3 pt-0.5">
              <div className="flex items-center gap-1.5">
                {[0, 1, 2, 3].map((chip) => (
                  <Bar
                    key={chip}
                    className="size-7 rounded-lg"
                    delayMs={i * 65 + 65 + chip * 20}
                  />
                ))}
              </div>
              <Bar className="h-3 w-16 rounded-full" delayMs={i * 65 + 145} />
            </div>
          </div>
          <div className="mt-4 flex items-center justify-between gap-2 border-t border-sf-line pt-3">
            <div className="flex items-center gap-2">
              <Bar className="h-5 w-16 rounded-md" delayMs={i * 65 + 155} />
              <Bar className="h-3 w-12 rounded-full" delayMs={i * 65 + 170} />
            </div>
            <Bar className="h-3 w-18 rounded-full" delayMs={i * 65 + 185} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Skeleton matching grouped Connections cards. */
export function ConnectionsGridSkeleton() {
  return (
    <div role="status" aria-label="Loading connections" className="space-y-6 pt-1">
      {[2, 3, 3].map((cards, gIdx) => (
        <div key={gIdx}>
          <Bar className="mb-2.5 h-3.5 w-32 rounded-full" delayMs={gIdx * 80} />
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: cards }).map((_, i) => (
              <div
                key={i}
                className="flex items-center justify-between gap-4 rounded-xl border border-sf-line bg-sf-panel px-4 py-4"
              >
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-center gap-2.5">
                    <Bar className="size-5 rounded-full" delayMs={gIdx * 70 + i * 65} />
                    <Bar className="h-4 w-24 rounded-full" delayMs={gIdx * 70 + i * 65 + 25} />
                  </div>
                  <Bar className="h-3 w-full rounded-full" delayMs={gIdx * 70 + i * 65 + 45} />
                  <Bar className="h-3 w-3/4 rounded-full" delayMs={gIdx * 70 + i * 65 + 65} />
                </div>
                <Bar className="size-4 shrink-0 rounded-md" delayMs={gIdx * 70 + i * 65 + 75} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Skeleton matching ConnectionDetailPage account & access card + resource table. */
export function ConnectionDetailSkeleton() {
  return (
    <div role="status" aria-label="Loading connection details" className="max-w-3xl space-y-6">
      <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
        <div className="flex items-center justify-between border-b border-sf-line px-4 py-3.5">
          <Bar className="h-4 w-36 rounded-full" />
          <Bar className="h-5 w-16 rounded-full" delayMs={60} />
        </div>
        <div className="divide-y divide-sf-line">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="flex items-center justify-between px-4 py-3">
              <Bar className="h-3.5 w-32 rounded-full" delayMs={i * 65} />
              <Bar className="h-3.5 w-28 rounded-full" delayMs={i * 65 + 40} />
            </div>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
        <div className="border-b border-sf-line px-4 py-3">
          <Bar className="h-3.5 w-40 rounded-full" />
        </div>
        <div className="divide-y divide-sf-line">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center justify-between gap-4 px-4 py-3">
              <Bar className="h-3.5 w-44 rounded-full" delayMs={i * 65} />
              <Bar className="h-3.5 w-16 rounded-full" delayMs={i * 65 + 35} />
              <Bar className="h-3.5 w-20 rounded-full" delayMs={i * 65 + 60} />
            </div>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between rounded-xl border border-sf-line bg-sf-panel px-4 py-4">
        <div className="space-y-2">
          <Bar className="h-4 w-36 rounded-full" />
          <Bar className="h-3 w-64 max-w-full rounded-full" delayMs={50} />
        </div>
        <Bar className="h-8 w-28 rounded-xl" delayMs={90} />
      </div>
    </div>
  );
}

/** Skeleton matching the revamped Project Overview bento layout (header + tabs + 4-KPI + 8/4 + 3-col). */
export function ProjectDetailSkeleton() {
  return (
    <div role="status" aria-label="Loading project" className="@container space-y-4">
      {/* Single-Row Project Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sf-line pb-3">
        <div className="space-y-1.5">
          <Bar className="h-5 w-40 rounded-lg" />
          <Bar className="h-3 w-20 rounded-full" delayMs={55} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Bar className="h-8 w-64 max-w-full rounded-xl" />
          <Bar className="h-8 w-34 rounded-xl" delayMs={55} />
          <Bar className="size-8 rounded-xl" delayMs={95} />
          <Bar className="h-8 w-28 rounded-xl" delayMs={135} />
        </div>
      </div>

      {/* 4-Card KPI Strip */}
      <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className={`flex h-29 flex-col justify-between rounded-xl border p-4 ${
              i === 0
                ? "border-accent/25 bg-accent/10"
                : "border-sf-line bg-sf-panel"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bar className="size-6 rounded-md" delayMs={i * 65} />
                <Bar className="h-3 w-20 rounded-full" delayMs={i * 65 + 25} />
              </div>
              {i > 0 ? <Bar className="h-4 w-12 rounded-md" delayMs={i * 65 + 45} /> : null}
            </div>
            <Bar className="h-6 w-20 rounded-md" delayMs={i * 65 + 60} />
            <Bar className="h-3.5 w-24 rounded-full" delayMs={i * 65 + 85} />
          </div>
        ))}
      </div>

      {/* 8 / 4 Focal Trend + Stack Rail */}
      <div className="grid grid-cols-1 gap-3 @3xl:grid-cols-12">
        <div className="flex h-80 flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4 @3xl:col-span-8">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1.5">
              <Bar className="h-4 w-36 rounded-full" />
              <Bar className="h-3 w-52 max-w-full rounded-full" delayMs={50} />
            </div>
            <Bar className="h-7 w-40 rounded-lg" delayMs={90} />
          </div>
          <div className="mt-4 flex flex-1 items-end gap-2.5 border-b border-sf-line px-2 pb-2">
            {["h-14", "h-24", "h-18", "h-30", "h-22", "h-34", "h-20", "h-26"].map((h, idx) => (
              <Bar key={idx} className={`${h} flex-1 rounded-t-md`} delayMs={idx * 50} />
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-3 @3xl:col-span-4">
          <div className="flex flex-1 flex-col justify-between rounded-xl border border-sf-line-strong bg-sf-elevated p-4">
            <Bar className="h-4 w-24 rounded-full" />
            <div className="space-y-2.5">
              <Bar className="h-3.5 w-full rounded-full" delayMs={55} />
              <Bar className="h-3.5 w-5/6 rounded-full" delayMs={110} />
              <Bar className="h-3.5 w-4/5 rounded-full" delayMs={165} />
            </div>
            <Bar className="h-3 w-32 rounded-full" delayMs={210} />
          </div>
          <div className="h-30 rounded-xl border border-sf-line bg-sf-panel p-4">
            <Bar className="h-3.5 w-28 rounded-full" delayMs={65} />
            <Bar className="mt-2 h-3 w-44 max-w-full rounded-full" delayMs={110} />
            <Bar className="mt-3 h-8 w-full rounded-xl" delayMs={150} />
          </div>
        </div>
      </div>

      {/* 3-Card Analytical Row */}
      <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-2 @4xl:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="h-52 rounded-xl border border-sf-line bg-sf-panel p-4"
          >
            <Bar className="h-4 w-28 rounded-full" delayMs={i * 65} />
            <Bar className="mt-2 h-3 w-40 rounded-full" delayMs={i * 65 + 40} />
            <Bar className="mt-4 h-28 w-full rounded-lg" delayMs={i * 65 + 75} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Skeleton matching structured data tables (Deployments, Audit, Project Deployments). */
export function DataTableSkeleton({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  const widths = ["w-20", "w-44", "w-24", "w-20", "w-16", "w-14", "w-18"];
  return (
    <div
      role="status"
      aria-label="Loading table"
      className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel"
    >
      <div className="flex items-center gap-4 border-b border-sf-line bg-sf-inset/60 px-4 py-2.5">
        {Array.from({ length: cols }).map((_, i) => (
          <Bar
            key={i}
            className={`h-3 rounded-full ${widths[i % widths.length]} ${
              i === cols - 1 ? "ml-auto" : ""
            }`}
            delayMs={i * 35}
          />
        ))}
      </div>
      <div className="divide-y divide-sf-line">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex items-center gap-4 px-4 py-3">
            {Array.from({ length: cols }).map((_, c) => (
              <Bar
                key={c}
                className={`h-3.5 rounded-full ${widths[c % widths.length]} ${
                  c === cols - 1 ? "ml-auto" : ""
                }`}
                delayMs={r * 65 + c * 30}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Skeleton matching separate ReleaseGroupCard deployment entries. */
export function DeploymentsListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div
      role="status"
      aria-label="Loading deployments"
      className="space-y-2.5"
    >
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel"
        >
          <div className="space-y-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center gap-2">
                  <Bar className="h-5.5 w-18 rounded-md" delayMs={i * 55} />
                  <Bar className="h-4 w-64 max-w-full rounded-full" delayMs={i * 55 + 25} />
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <Bar className="h-3 w-20 rounded-full" delayMs={i * 55 + 45} />
                  <Bar className="h-3 w-16 rounded-full" delayMs={i * 55 + 65} />
                  <Bar className="h-3 w-18 rounded-full" delayMs={i * 55 + 85} />
                </div>
              </div>
              <div className="flex items-center gap-2.5">
                <Bar className="h-5.5 w-16 rounded-md" delayMs={i * 55 + 55} />
                <Bar className="hidden h-3 w-10 rounded-full sm:block" delayMs={i * 55 + 75} />
                <Bar className="h-3 w-12 rounded-full" delayMs={i * 55 + 95} />
                <Bar className="size-4 rounded-sm" delayMs={i * 55 + 110} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 border-t border-sf-line pt-2.5">
              <Bar className="h-7 w-28 rounded-lg" delayMs={i * 55 + 85} />
              <Bar className="h-7 w-26 rounded-lg" delayMs={i * 55 + 110} />
              {i % 2 === 0 ? (
                <Bar className="h-7 w-24 rounded-lg" delayMs={i * 55 + 135} />
              ) : null}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Skeleton matching separate IncidentListCard entries. */
export function IncidentsListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading incidents" className="space-y-2.5">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel"
        >
          <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Bar className="h-5.5 w-18 rounded-md" delayMs={i * 55} />
                <Bar className="h-5.5 w-22 rounded-md" delayMs={i * 55 + 25} />
                <Bar className="h-3 w-16 rounded-full" delayMs={i * 55 + 45} />
              </div>
              <Bar className="h-4 w-72 max-w-full rounded-full" delayMs={i * 55 + 60} />
              <Bar className="h-3.5 w-96 max-w-full rounded-full" delayMs={i * 55 + 85} />
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Bar className="h-7 w-20 rounded-md" delayMs={i * 55 + 75} />
              <Bar className="h-7 w-16 rounded-md" delayMs={i * 55 + 100} />
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-sf-line bg-sf-inset/35 px-4 py-2">
            <div className="flex items-center gap-2.5">
              <Bar className="h-5 w-24 rounded-md" delayMs={i * 55 + 95} />
              <Bar className="h-3 w-20 rounded-full" delayMs={i * 55 + 120} />
            </div>
            <Bar className="h-3 w-20 rounded-full" delayMs={i * 55 + 135} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Skeleton matching separate card-list entries (policies, connections, approvals). */
export function CardListSkeleton({
  rows = 4,
  withPayload = false,
}: {
  rows?: number;
  withPayload?: boolean;
}) {
  return (
    <div
      role="status"
      aria-label="Loading items"
      className="space-y-2.5"
    >
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="space-y-2.5 rounded-xl border border-sf-line bg-sf-panel p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-center gap-2">
                <Bar className="h-5.5 w-16 rounded-md" delayMs={i * 60} />
                <Bar className="h-5.5 w-20 rounded-md" delayMs={i * 60 + 25} />
                <Bar className="h-3 w-14 rounded-full" delayMs={i * 60 + 50} />
              </div>
              <Bar className="h-4 w-72 max-w-full rounded-full" delayMs={i * 60 + 60} />
              {!withPayload ? (
                <Bar className="h-3 w-96 max-w-full rounded-full" delayMs={i * 60 + 85} />
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <Bar className="h-7 w-18 rounded-md" delayMs={i * 60 + 75} />
              <Bar className="h-7 w-18 rounded-md" delayMs={i * 60 + 100} />
            </div>
          </div>
          {withPayload ? <Bar className="h-18 w-full rounded-lg" delayMs={i * 60 + 90} /> : null}
        </div>
      ))}
    </div>
  );
}

/** Skeleton matching ProjectSettingsPanel (header, mobile tabs, left section nav + general card). */
export function ProjectSettingsSkeleton() {
  const navWidths = ["w-16", "w-20", "w-24", "w-24"];
  return (
    <div role="status" aria-label="Loading project settings" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sf-line pb-4">
        <div className="space-y-1.5">
          <Bar className="h-6 w-36 rounded-lg" />
          <Bar className="h-3.5 w-96 max-w-full rounded-full" delayMs={45} />
        </div>
      </div>

      {/* Mobile section navigation */}
      <div className="lg:hidden">
        <Bar className="h-9 w-84 max-w-full rounded-lg" delayMs={60} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[12.5rem_minmax(0,1fr)]">
        {/* Desktop left section nav (General, Telemetry, Notifications, Danger zone) */}
        <div aria-hidden="true" className="hidden space-y-1 lg:block">
          {navWidths.map((w, i) => (
            <div
              key={i}
              className={`flex h-9 items-center rounded-lg px-3 ${
                i === 0 ? "bg-sf-hover" : ""
              }`}
            >
              <Bar className={`h-3.5 rounded-full ${w}`} delayMs={i * 40 + 30} />
            </div>
          ))}
        </div>

        {/* Active section content (General card) */}
        <div className="min-w-0 space-y-5">
          <div className="space-y-4 rounded-xl border border-sf-line bg-sf-panel p-5">
            <div className="space-y-1.5">
              <Bar className="h-4.5 w-32 rounded-full" />
              <Bar className="h-3 w-80 max-w-full rounded-full" delayMs={45} />
            </div>

            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_11rem]">
              <div className="space-y-1.5">
                <Bar className="h-3 w-12 rounded-full" delayMs={60} />
                <Bar className="h-9 w-full rounded-lg" delayMs={85} />
              </div>
              <div className="space-y-1.5">
                <Bar className="h-3 w-20 rounded-full" delayMs={75} />
                <Bar className="h-9 w-full rounded-lg" delayMs={100} />
              </div>
            </div>

            <div className="space-y-2">
              <Bar className="h-3 w-44 rounded-full" delayMs={110} />
              <div className="divide-y divide-sf-line overflow-hidden rounded-lg border border-sf-line bg-sf-inset">
                {[0, 1].map((i) => (
                  <div key={i} className="flex items-center justify-between gap-2 px-3 py-2.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <Bar className="size-3.5 shrink-0 rounded-sm" delayMs={i * 45 + 120} />
                      <Bar className="h-3 w-48 max-w-full rounded-full" delayMs={i * 45 + 145} />
                    </div>
                    <Bar className="size-5 shrink-0 rounded-md" delayMs={i * 45 + 165} />
                  </div>
                ))}
              </div>
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_6.5rem_auto]">
                <Bar className="h-9 w-full rounded-lg" delayMs={180} />
                <Bar className="h-9 w-full rounded-lg" delayMs={200} />
                <Bar className="h-9 w-24 rounded-lg" delayMs={220} />
              </div>
            </div>

            <div className="space-y-1.5">
              <Bar className="h-3 w-20 rounded-full" delayMs={210} />
              <Bar className="h-9 w-full rounded-lg" delayMs={235} />
            </div>

            <div className="pt-1">
              <Bar className="h-9 w-28 rounded-lg" delayMs={260} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Skeleton matching the MCP authorization, client setup, tools availability, and activity view. */
export function McpWorkspaceSkeleton() {
  return (
    <div role="status" aria-label="Loading MCP workspace" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <div className="space-y-1.5">
          <Bar className="h-6 w-52 rounded-lg" />
          <Bar className="h-3.5 w-80 max-w-full rounded-full" delayMs={45} />
        </div>
        <Bar className="h-8 w-32 rounded-lg" delayMs={80} />
      </div>

      <div className="rounded-xl border border-sf-line bg-sf-panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1.5">
            <Bar className="h-4 w-40 rounded-full" />
            <Bar className="h-3.5 w-64 max-w-full rounded-full" delayMs={45} />
          </div>
          <div className="flex items-center gap-2">
            <Bar className="h-6 w-24 rounded-md" delayMs={70} />
            <Bar className="h-8 w-32 rounded-lg" delayMs={100} />
          </div>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-2 rounded-lg border border-sf-line bg-sf-inset/45 p-3.5">
              <div className="flex items-center justify-between">
                <Bar className="h-3.5 w-24 rounded-full" delayMs={i * 50 + 60} />
                <Bar className="h-5 w-16 rounded-md" delayMs={i * 50 + 85} />
              </div>
              <Bar className="h-3 w-full rounded-full" delayMs={i * 50 + 100} />
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <Bar className="h-4 w-36 rounded-full" />
          <Bar className="h-7 w-48 rounded-lg" delayMs={50} />
        </div>
        <div className="grid gap-2.5 md:grid-cols-2">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="space-y-2 rounded-xl border border-sf-line bg-sf-panel p-4">
              <div className="flex items-center justify-between gap-2">
                <Bar className="h-3.5 w-44 rounded-full" delayMs={i * 45} />
                <Bar className="h-5.5 w-18 rounded-md" delayMs={i * 45 + 30} />
              </div>
              <Bar className="h-3 w-full rounded-full" delayMs={i * 45 + 50} />
              <Bar className="h-5 w-24 rounded-md" delayMs={i * 45 + 75} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Skeleton matching virtualized monospace Live Logs stream. */
export function LogsStreamSkeleton({ rows = 12 }: { rows?: number }) {
  const msgWidths = ["w-2/3", "w-1/2", "w-3/4", "w-2/5", "w-3/5"];
  return (
    <div
      role="status"
      aria-label="Loading logs"
      className="min-h-80 flex-1 overflow-hidden rounded-xl border border-sf-line bg-sf-inset"
    >
      <div className="divide-y divide-sf-line">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex h-10 items-center gap-3 px-3">
            <Bar className="h-3 w-14 shrink-0 rounded-full" delayMs={i * 45} />
            <Bar className="h-5 w-12 shrink-0 rounded-full" delayMs={i * 45 + 20} />
            <Bar className="h-3 w-14 shrink-0 rounded-full" delayMs={i * 45 + 35} />
            <Bar
              className={`h-3 rounded-full ${msgWidths[i % msgWidths.length]}`}
              delayMs={i * 45 + 50}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Skeleton matching Spend & Scaling chart panel. */
export function SpendChartSkeleton() {
  const heights = ["h-20", "h-36", "h-28", "h-44", "h-24", "h-32"];
  return (
    <div
      role="status"
      aria-label="Loading spend"
      className="rounded-xl border border-sf-line bg-sf-panel p-5"
    >
      <Bar className="h-3 w-40 rounded-full" />
      <Bar className="mt-2 h-7 w-28 rounded-lg" delayMs={60} />
      <div className="mt-6 flex h-64 items-end gap-6 border-b border-sf-line px-4 pb-2">
        {heights.map((h, i) => (
          <Bar key={i} className={`${h} flex-1 rounded-t-md`} delayMs={i * 65} />
        ))}
      </div>
    </div>
  );
}

/** Skeleton matching the full-bleed dotted Live Infra Board topology canvas with micro tech-box shimmer. */
export function TopologySkeleton({ fullBleed = false }: { fullBleed?: boolean }) {
  const renderCard = (
    titleWidth: string,
    metaWidth: string,
    footerWidth: string,
    delayMs: number,
  ) => (
    <div className="w-60 overflow-hidden rounded-xl border border-sf-line/75 bg-sf-panel/85 sm:w-64">
      <div className="px-4 pt-3.5 pb-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <Skeleton className="size-4.5 shrink-0 rounded-md" delayMs={delayMs} />
            <Skeleton className={`h-3.5 rounded-full ${titleWidth}`} delayMs={delayMs + 30} />
          </div>
          <Skeleton className="h-3 w-10 shrink-0 rounded-full" delayMs={delayMs + 60} />
        </div>
        <div className="mt-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Skeleton className="size-2 shrink-0 rounded-full" delayMs={delayMs + 45} />
            <Skeleton className={`h-3 rounded-full ${metaWidth}`} delayMs={delayMs + 70} />
          </div>
          <Skeleton className="h-3 w-14 rounded-full" delayMs={delayMs + 95} />
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-sf-line/70 bg-sf-inset/45 px-4 py-2">
        <Skeleton className={`h-2.5 rounded-full ${footerWidth}`} delayMs={delayMs + 110} />
        <Skeleton className="h-2.5 w-12 rounded-full" delayMs={delayMs + 135} />
      </div>
    </div>
  );

  return (
    <div
      role="status"
      aria-label="Loading infra board"
      style={{
        backgroundImage:
          "radial-gradient(circle, color-mix(in srgb, var(--foreground) 12%, transparent) 1.2px, transparent 1.2px)",
        backgroundSize: "20px 20px",
      }}
      className={
        fullBleed
          ? "relative flex h-full min-h-0 w-full flex-1 items-center justify-center overflow-hidden bg-sf-inset p-6"
          : "relative flex min-h-136 w-full flex-1 items-center justify-center overflow-hidden rounded-2xl border border-sf-line bg-sf-inset p-6"
      }
    >
      {/* Top-left Project Tree bar skeleton */}
      <div className="pointer-events-none absolute top-4 left-4 z-10 flex h-9 items-center gap-2 rounded-xl border border-sf-line/80 bg-sf-panel/85 px-3">
        <Skeleton className="size-3.5 rounded-full" />
        <Skeleton className="h-3 w-18 rounded-full" delayMs={40} />
        <Skeleton className="h-4 w-14 rounded-md" delayMs={80} />
      </div>

      {/* Top-right floating action bar skeleton */}
      <div className="pointer-events-none absolute top-4 right-4 z-10 flex items-center gap-2">
        <div className="flex h-8 w-18 items-center justify-center rounded-xl border border-sf-line/80 bg-sf-panel/85 px-2.5">
          <Skeleton className="h-3 w-10 rounded-full" delayMs={50} />
        </div>
        <div className="flex h-8 w-28 items-center justify-center rounded-xl border border-sf-line/80 bg-sf-panel/85 px-2.5">
          <Skeleton className="h-3 w-16 rounded-full" delayMs={95} />
        </div>
      </div>

      {/* Bottom-left floating vertical rail skeleton */}
      <div className="pointer-events-none absolute bottom-4 left-4 z-10 hidden flex-col gap-2 sm:flex">
        <div className="flex size-8.5 items-center justify-center rounded-xl border border-sf-line/80 bg-sf-panel/85">
          <Skeleton className="size-3.5 rounded-sm" />
        </div>
        <div className="flex flex-col divide-y divide-sf-line/70 overflow-hidden rounded-xl border border-sf-line/80 bg-sf-panel/85">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex size-8.5 items-center justify-center">
              <Skeleton className="size-3 rounded-sm" delayMs={i * 55} />
            </div>
          ))}
        </div>
        <div className="flex flex-col divide-y divide-sf-line/70 overflow-hidden rounded-xl border border-sf-line/80 bg-sf-panel/85">
          {[0, 1].map((i) => (
            <div key={i} className="flex size-8.5 items-center justify-center">
              <Skeleton className="size-3 rounded-sm" delayMs={160 + i * 55} />
            </div>
          ))}
        </div>
      </div>

      {/* Soft 2-column deployed compute -> data topology silhouette */}
      <div className="relative flex w-full max-w-2xl flex-col items-center justify-center gap-6 lg:flex-row lg:items-center lg:justify-between lg:gap-12">
        <svg
          aria-hidden="true"
          viewBox="0 0 640 260"
          fill="none"
          className="pointer-events-none absolute inset-0 hidden h-full w-full lg:block"
          preserveAspectRatio="none"
        >
          <path
            d="M 245 64 C 310 64, 330 64, 395 64"
            stroke="color-mix(in srgb, var(--foreground) 14%, transparent)"
            strokeWidth="1.75"
            strokeDasharray="2 7"
            strokeLinecap="round"
          />
          <path
            d="M 245 196 C 310 196, 330 196, 395 196"
            stroke="color-mix(in srgb, var(--foreground) 14%, transparent)"
            strokeWidth="1.75"
            strokeDasharray="2 7"
            strokeLinecap="round"
          />
          <path
            d="M 245 64 C 310 64, 330 196, 395 196"
            stroke="color-mix(in srgb, var(--foreground) 10%, transparent)"
            strokeWidth="1.5"
            strokeDasharray="2 7"
            strokeLinecap="round"
          />
        </svg>

        {/* Column 1: Deployed apps */}
        <div className="relative z-10 flex flex-col gap-5">
          {renderCard("w-28", "w-14", "w-28", 0)}
          {renderCard("w-24", "w-16", "w-24", 120)}
        </div>

        {/* Column 2: Data & services */}
        <div className="relative z-10 hidden flex-col gap-5 sm:flex">
          {renderCard("w-24", "w-14", "w-22", 220)}
          {renderCard("w-28", "w-12", "w-20", 320)}
        </div>
      </div>
    </div>
  );
}

/** Skeleton matching Billing summary cards + payment strip + invoice table. */
export function BillingSkeleton() {
  return (
    <div role="status" aria-label="Loading billing" className="space-y-5">
      <Bar className="h-9 w-36 rounded-xl" />
      <div className="grid gap-3.5 md:grid-cols-2">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="flex flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-5"
          >
            <div>
              <Bar className="h-3.5 w-16 rounded-full" delayMs={i * 75} />
              <Bar className="mt-3 h-6 w-32 rounded-lg" delayMs={i * 75 + 35} />
              <Bar className="mt-1.5 h-3 w-44 rounded-full" delayMs={i * 75 + 65} />
              <div className="mt-5 space-y-3">
                <div className="space-y-1.5">
                  <div className="flex justify-between">
                    <Bar className="h-3 w-16 rounded-full" delayMs={i * 75 + 80} />
                    <Bar className="h-3 w-12 rounded-full" delayMs={i * 75 + 100} />
                  </div>
                  <Bar className="h-1.5 w-full rounded-full" delayMs={i * 75 + 110} />
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between">
                    <Bar className="h-3 w-20 rounded-full" delayMs={i * 75 + 125} />
                    <Bar className="h-3 w-12 rounded-full" delayMs={i * 75 + 145} />
                  </div>
                  <Bar className="h-1.5 w-full rounded-full" delayMs={i * 75 + 155} />
                </div>
              </div>
            </div>
            <div className="mt-5 flex gap-2">
              <Bar className="h-8 w-24 rounded-xl" delayMs={i * 75 + 170} />
              <Bar className="h-8 w-28 rounded-xl" delayMs={i * 75 + 195} />
            </div>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between rounded-xl border border-sf-line bg-sf-panel px-5 py-4">
        <div className="flex items-center gap-3">
          <Bar className="size-8 rounded-xl" delayMs={80} />
          <div className="space-y-1.5">
            <Bar className="h-3.5 w-40 rounded-full" delayMs={115} />
            <Bar className="h-3 w-64 max-w-full rounded-full" delayMs={150} />
          </div>
        </div>
        <Bar className="h-8 w-24 rounded-xl" delayMs={180} />
      </div>
    </div>
  );
}
