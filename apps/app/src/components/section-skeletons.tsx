function Bar({ className }: { className: string }) {
  return <div className={`animate-pulse rounded-md bg-sf-chip ${className}`} aria-hidden="true" />;
}

/** Skeleton matching the All-Projects Combined Overview & Analytics layout. */
export function OverviewSkeleton() {
  return (
    <div role="status" aria-label="Loading workspace overview" className="space-y-6">
      {/* Operational Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <div className="space-y-2">
          <div className="flex items-center gap-2.5">
            <Bar className="h-6 w-48 rounded-lg" />
            <Bar className="h-5 w-32 rounded-full" />
          </div>
          <Bar className="h-3.5 w-76 max-w-full" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Bar className="h-8 w-28 rounded-lg" />
          <Bar className="h-8 w-22 rounded-lg" />
          <Bar className="h-8 w-28 rounded-lg" />
        </div>
      </div>

      {/* 5-Column Combined KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="flex flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <Bar className="h-3 w-22" />
              <Bar className="size-7 rounded-lg" />
            </div>
            <Bar className="mt-3 h-7 w-18 rounded-md" />
            <div className="mt-2.5 flex items-center justify-between gap-2">
              <Bar className="h-3 w-28" />
              <Bar className="h-3 w-10" />
            </div>
          </div>
        ))}
      </div>

      {/* 2-Column Combined Analytics Charts */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-sf-line bg-sf-panel p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="space-y-1.5">
              <Bar className="h-4 w-44" />
              <Bar className="h-3 w-36" />
            </div>
            <Bar className="h-5 w-20 rounded-full" />
          </div>
          <div className="mt-5 flex h-44 items-end gap-3 border-b border-sf-line px-2 pb-2">
            {["h-16", "h-28", "h-20", "h-34", "h-24", "h-32", "h-18"].map((h, idx) => (
              <Bar key={idx} className={`${h} flex-1 rounded-t-md`} />
            ))}
          </div>
          <div className="mt-3 flex items-center gap-4">
            <Bar className="h-3 w-20" />
            <Bar className="h-3 w-24" />
            <Bar className="h-3 w-18" />
          </div>
        </div>

        <div className="rounded-xl border border-sf-line bg-sf-panel p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="space-y-1.5">
              <Bar className="h-4 w-40" />
              <Bar className="h-3 w-48 max-w-full" />
            </div>
            <Bar className="h-5 w-16 rounded-full" />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="rounded-lg border border-sf-line bg-sf-inset/50 p-3"
              >
                <div className="flex items-center justify-between">
                  <Bar className="h-3 w-16" />
                  <Bar className="size-4 rounded" />
                </div>
                <Bar className="mt-2.5 h-5 w-14" />
                <Bar className="mt-2 h-2.5 w-24" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Projects Portfolio Grid */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-1.5">
            <Bar className="h-4 w-28" />
            <Bar className="h-3 w-72 max-w-full" />
          </div>
          <Bar className="h-3.5 w-24" />
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="flex flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1.5">
                    <Bar className="h-4 w-32" />
                    <Bar className="h-3 w-40" />
                  </div>
                  <Bar className="h-5 w-16 rounded-full" />
                </div>
                <div className="mt-3 flex items-center gap-1.5">
                  <Bar className="size-6 rounded-md" />
                  <Bar className="size-6 rounded-md" />
                  <Bar className="size-6 rounded-md" />
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-sf-line bg-sf-inset/50 p-2.5">
                  <div className="space-y-1.5">
                    <Bar className="h-2.5 w-12" />
                    <Bar className="h-3.5 w-8" />
                  </div>
                  <div className="space-y-1.5">
                    <Bar className="h-2.5 w-12" />
                    <Bar className="h-3.5 w-8" />
                  </div>
                  <div className="space-y-1.5">
                    <Bar className="h-2.5 w-12" />
                    <Bar className="h-3.5 w-10" />
                  </div>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-sf-line pt-3">
                <Bar className="h-5 w-20 rounded-full" />
                <div className="flex items-center gap-1.5">
                  <Bar className="h-7 w-16 rounded-md" />
                  <Bar className="h-7 w-20 rounded-md" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Bottom Operational Split: Recent Deployments + AI Insights / Remote MCP */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
          <div className="flex items-center justify-between border-b border-sf-line px-4 py-3">
            <div className="space-y-1.5">
              <Bar className="h-3.5 w-40" />
              <Bar className="h-3 w-56 max-w-full" />
            </div>
            <Bar className="h-3 w-16" />
          </div>
          <div className="divide-y divide-sf-line">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="space-y-1.5">
                  <Bar className="h-3.5 w-48 max-w-full" />
                  <Bar className="h-2.5 w-36" />
                </div>
                <div className="flex items-center gap-2.5">
                  <Bar className="h-5 w-14 rounded-full" />
                  <Bar className="h-3 w-12" />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <div className="rounded-xl border border-sf-line bg-sf-panel p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Bar className="size-8 rounded-lg" />
                <div className="space-y-1.5">
                  <Bar className="h-3.5 w-36" />
                  <Bar className="h-2.5 w-28" />
                </div>
              </div>
              <Bar className="h-5 w-16 rounded-full" />
            </div>
            <div className="mt-4 space-y-2.5">
              <Bar className="h-11 w-full rounded-lg" />
              <Bar className="h-11 w-full rounded-lg" />
            </div>
          </div>

          <div className="rounded-xl border border-sf-line bg-sf-panel p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Bar className="size-8 rounded-lg" />
                <div className="space-y-1.5">
                  <Bar className="h-3.5 w-40" />
                  <Bar className="h-2.5 w-32" />
                </div>
              </div>
              <Bar className="h-5 w-14 rounded-full" />
            </div>
            <Bar className="mt-3.5 h-9 w-full rounded-lg" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Skeleton matching the Projects card grid. */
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
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Bar className="size-8 rounded-lg" />
                <div className="space-y-1.5">
                  <Bar className="h-3.5 w-28" />
                  <Bar className="h-3 w-20" />
                </div>
              </div>
              <Bar className="h-5 w-18 rounded-full" />
            </div>
            <Bar className="mt-3 h-3 w-4/5" />
            <Bar className="mt-2.5 h-3 w-36" />
          </div>
          <div className="mt-4 space-y-2.5 border-t border-sf-line pt-3">
            <div className="flex items-center justify-between">
              <Bar className="h-5 w-16 rounded-full" />
              <Bar className="h-3 w-12" />
            </div>
            <div className="flex items-center justify-between">
              <Bar className="h-3 w-28" />
              <Bar className="size-3.5 rounded-full" />
            </div>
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
          <Bar className="mb-2.5 h-3.5 w-32" />
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: cards }).map((_, i) => (
              <div
                key={i}
                className="flex items-center justify-between gap-4 rounded-xl border border-sf-line bg-sf-panel px-4 py-4"
              >
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-center gap-2.5">
                    <Bar className="size-5 rounded" />
                    <Bar className="h-4 w-24" />
                  </div>
                  <Bar className="h-3 w-full" />
                  <Bar className="h-3 w-3/4" />
                </div>
                <Bar className="size-4 shrink-0 rounded" />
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
          <Bar className="h-4 w-36" />
          <Bar className="h-5 w-16 rounded-full" />
        </div>
        <div className="divide-y divide-sf-line">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="flex items-center justify-between px-4 py-3">
              <Bar className="h-3.5 w-32" />
              <Bar className="h-3.5 w-28" />
            </div>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
        <div className="border-b border-sf-line px-4 py-3">
          <Bar className="h-3.5 w-40" />
        </div>
        <div className="divide-y divide-sf-line">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center justify-between gap-4 px-4 py-3">
              <Bar className="h-3.5 w-44" />
              <Bar className="h-3.5 w-16" />
              <Bar className="h-3.5 w-20" />
            </div>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between rounded-xl border border-sf-line bg-sf-panel px-4 py-4">
        <div className="space-y-2">
          <Bar className="h-4 w-36" />
          <Bar className="h-3 w-64 max-w-full" />
        </div>
        <Bar className="h-8 w-28 rounded-lg" />
      </div>
    </div>
  );
}

/** Skeleton matching ProjectDetailPage header + tabs + table. */
export function ProjectDetailSkeleton() {
  return (
    <div role="status" aria-label="Loading project" className="space-y-6">
      <div>
        <Bar className="h-3 w-16" />
        <div className="mt-3 flex flex-wrap items-start justify-between gap-4 border-b border-sf-line pb-5">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <Bar className="h-6 w-44 rounded-lg" />
              <Bar className="h-5 w-20 rounded-full" />
            </div>
            <Bar className="h-3 w-60 max-w-full" />
          </div>
          <div className="flex items-center gap-4">
            <div className="space-y-1">
              <Bar className="ml-auto h-4 w-8" />
              <Bar className="h-3 w-16" />
            </div>
            <div className="h-6 w-px bg-sf-chip" />
            <div className="space-y-1">
              <Bar className="ml-auto h-4 w-8" />
              <Bar className="h-3 w-14" />
            </div>
          </div>
        </div>
      </div>
      <Bar className="h-9 w-96 max-w-full rounded-xl" />
      <DataTableSkeleton rows={5} cols={6} />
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
            className={`h-3 ${widths[i % widths.length]} ${i === cols - 1 ? "ml-auto" : ""}`}
          />
        ))}
      </div>
      <div className="divide-y divide-sf-line">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex items-center gap-4 px-4 py-3">
            {Array.from({ length: cols }).map((_, c) => (
              <Bar
                key={c}
                className={`h-3.5 ${widths[c % widths.length]} ${
                  c === cols - 1 ? "ml-auto rounded-full" : ""
                }`}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Skeleton matching stacked Incident / Approval cards. */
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
      className="divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line bg-sf-panel"
    >
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="space-y-2.5 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-center gap-2">
                <Bar className="h-5 w-16 rounded-full" />
                <Bar className="h-5 w-20 rounded-full" />
                <Bar className="h-3 w-14" />
              </div>
              <Bar className="h-4 w-72 max-w-full" />
              {!withPayload ? <Bar className="h-3 w-96 max-w-full" /> : null}
            </div>
            <div className="flex items-center gap-2">
              <Bar className="h-7 w-18 rounded-lg" />
              <Bar className="h-7 w-18 rounded-lg" />
            </div>
          </div>
          {withPayload ? <Bar className="h-18 w-full rounded-lg" /> : null}
        </div>
      ))}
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
            <Bar className="h-3 w-14 shrink-0" />
            <Bar className="h-5 w-12 shrink-0 rounded-full" />
            <Bar className="h-3 w-14 shrink-0" />
            <Bar className={`h-3 ${msgWidths[i % msgWidths.length]}`} />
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
      <Bar className="h-3 w-40" />
      <Bar className="mt-2 h-7 w-28 rounded-lg" />
      <div className="mt-6 flex h-64 items-end gap-6 border-b border-sf-line px-4 pb-2">
        {heights.map((h, i) => (
          <Bar key={i} className={`${h} flex-1 rounded-t-md`} />
        ))}
      </div>
    </div>
  );
}

/** Skeleton matching the full-bleed dotted Live Infra Board topology canvas (calm, low-contrast tokens matching the real board). */
export function TopologySkeleton({ fullBleed = false }: { fullBleed?: boolean }) {
  const SoftBar = ({ className }: { className: string }) => (
    <div
      className={`sf-skeleton-soft rounded-md bg-sf-hover ${className}`}
      aria-hidden="true"
    />
  );

  const renderCard = (titleWidth: string, metaWidth: string, footerWidth: string) => (
    <div className="w-60 overflow-hidden rounded-xl border border-sf-line/75 bg-sf-panel/80 sm:w-64">
      <div className="px-4 pt-3.5 pb-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <SoftBar className="size-4.5 shrink-0 rounded" />
            <SoftBar className={`h-3.5 ${titleWidth}`} />
          </div>
          <SoftBar className="h-3 w-10 shrink-0" />
        </div>
        <div className="mt-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SoftBar className="size-2 shrink-0 rounded-full" />
            <SoftBar className={`h-3 ${metaWidth}`} />
          </div>
          <SoftBar className="h-3 w-14" />
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-sf-line/70 bg-sf-inset/45 px-4 py-2">
        <SoftBar className={`h-2.5 ${footerWidth}`} />
        <SoftBar className="h-2.5 w-12" />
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
      <div className="pointer-events-none absolute top-4 left-4 z-10 flex h-9 items-center gap-2 rounded-xl border border-sf-line/80 bg-sf-panel/80 px-3">
        <SoftBar className="size-3.5 rounded" />
        <SoftBar className="h-3 w-18" />
        <SoftBar className="h-4 w-14 rounded-md" />
      </div>

      {/* Top-right floating action bar skeleton */}
      <div className="pointer-events-none absolute top-4 right-4 z-10 flex items-center gap-2">
        <div className="flex h-8 w-18 items-center justify-center rounded-lg border border-sf-line/80 bg-sf-panel/80 px-2.5">
          <SoftBar className="h-3 w-10" />
        </div>
        <div className="flex h-8 w-26 items-center justify-center rounded-lg border border-sf-line/80 bg-sf-panel/80 px-2.5">
          <SoftBar className="h-3 w-16" />
        </div>
      </div>

      {/* Bottom-left floating vertical rail skeleton */}
      <div className="pointer-events-none absolute bottom-4 left-4 z-10 hidden flex-col gap-2 sm:flex">
        <div className="flex size-8.5 items-center justify-center rounded-xl border border-sf-line/80 bg-sf-panel/80">
          <SoftBar className="size-3.5 rounded" />
        </div>
        <div className="flex flex-col divide-y divide-sf-line/70 overflow-hidden rounded-xl border border-sf-line/80 bg-sf-panel/80">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex size-8.5 items-center justify-center">
              <SoftBar className="size-3 rounded" />
            </div>
          ))}
        </div>
        <div className="flex flex-col divide-y divide-sf-line/70 overflow-hidden rounded-xl border border-sf-line/80 bg-sf-panel/80">
          {[0, 1].map((i) => (
            <div key={i} className="flex size-8.5 items-center justify-center">
              <SoftBar className="size-3 rounded" />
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
          {renderCard("w-28", "w-14", "w-28")}
          {renderCard("w-24", "w-16", "w-24")}
        </div>

        {/* Column 2: Data & services */}
        <div className="relative z-10 hidden flex-col gap-5 sm:flex">
          {renderCard("w-24", "w-14", "w-22")}
          {renderCard("w-28", "w-12", "w-20")}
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
              <Bar className="h-3.5 w-16" />
              <Bar className="mt-3 h-6 w-32 rounded-lg" />
              <Bar className="mt-1.5 h-3 w-44" />
              <div className="mt-5 space-y-3">
                <div className="space-y-1.5">
                  <div className="flex justify-between">
                    <Bar className="h-3 w-16" />
                    <Bar className="h-3 w-12" />
                  </div>
                  <Bar className="h-1.5 w-full rounded-full" />
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between">
                    <Bar className="h-3 w-20" />
                    <Bar className="h-3 w-12" />
                  </div>
                  <Bar className="h-1.5 w-full rounded-full" />
                </div>
              </div>
            </div>
            <div className="mt-5 flex gap-2">
              <Bar className="h-8 w-24 rounded-lg" />
              <Bar className="h-8 w-28 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between rounded-xl border border-sf-line bg-sf-panel px-5 py-4">
        <div className="flex items-center gap-3">
          <Bar className="size-8 rounded-lg" />
          <div className="space-y-1.5">
            <Bar className="h-3.5 w-40" />
            <Bar className="h-3 w-64 max-w-full" />
          </div>
        </div>
        <Bar className="h-8 w-24 rounded-lg" />
      </div>
    </div>
  );
}
