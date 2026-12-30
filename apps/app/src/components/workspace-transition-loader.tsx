import { Skeleton } from "@stepfield/ui";
import { StepfieldMark } from "@stepfield/ui/logo";
import Globe from "reicon-react/icons/Globe";

/** Formats a workspace slug as the console host/path identifier shown in the loading pill. */
export function formatWorkspaceTarget(slug: string): string {
  const clean = slug.replace(/^\/+|\/+$/g, "");
  return clean ? `console.stepfield.dev/${clean}` : "console.stepfield.dev";
}

/**
 * Theme-aware console silhouette backdrop mirroring the new All-Projects Overview
 * dashboard, used behind `/workspace-setup` and workspace transition screens.
 */
export function ConsoleBackdropSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 flex overflow-hidden bg-background"
    >
      {/* Skeleton sidebar matching AppShell navigation groups with CodeRabbit-style matrix shimmer */}
      <div className="hidden w-60 shrink-0 flex-col gap-3 p-3.5 lg:flex">
        {/* Workspace switcher */}
        <div className="flex items-center justify-between rounded-xl border border-sf-line/70 bg-sf-panel/60 px-2.5 py-2">
          <div className="flex items-center gap-2">
            <Skeleton className="size-5 rounded-full" />
            <Skeleton className="h-3.5 w-24 rounded-full" delayMs={40} />
          </div>
          <Skeleton className="size-3.5 rounded-sm" delayMs={80} />
        </div>

        {/* Search shortcut bar */}
        <Skeleton className="h-8 w-full rounded-xl" delayMs={60} />

        {/* Nav rows matching CodeRabbit's crisp icon dot + pill bar rhythm */}
        <div className="mt-1 space-y-2.5">
          <div className="space-y-2">
            <Skeleton className="h-2.5 w-16 rounded-full" delayMs={80} />
            {["w-32", "w-26"].map((w, i) => (
              <div key={w} className="flex h-7 items-center gap-2.5 px-1">
                <Skeleton className="size-4 shrink-0 rounded-full" delayMs={i * 65} />
                <Skeleton className={`h-3.5 rounded-full ${w}`} delayMs={i * 65 + 30} />
              </div>
            ))}
          </div>

          <div className="pt-2 space-y-2">
            <Skeleton className="h-2.5 w-18 rounded-full" delayMs={140} />
            {["w-30", "w-24", "w-28"].map((w, i) => (
              <div key={w} className="flex h-7 items-center gap-2.5 px-1">
                <Skeleton className="size-4 shrink-0 rounded-full" delayMs={140 + i * 65} />
                <Skeleton className={`h-3.5 rounded-full ${w}`} delayMs={170 + i * 65} />
              </div>
            ))}
          </div>

          <div className="pt-2 space-y-2">
            <Skeleton className="h-2.5 w-14 rounded-full" delayMs={320} />
            {["w-28", "w-26", "w-22"].map((w, i) => (
              <div key={w} className="flex h-7 items-center gap-2.5 px-1">
                <Skeleton className="size-4 shrink-0 rounded-full" delayMs={320 + i * 65} />
                <Skeleton className={`h-3.5 rounded-full ${w}`} delayMs={350 + i * 65} />
              </div>
            ))}
          </div>
        </div>

        {/* User footer */}
        <div className="mt-auto space-y-2.5 border-t border-sf-line/50 pt-3">
          <Skeleton className="h-7 w-full rounded-xl" delayMs={260} />
          <div className="flex items-center gap-2.5">
            <Skeleton className="size-7 rounded-full" delayMs={300} />
            <div className="space-y-1.5">
              <Skeleton className="h-2.5 w-22 rounded-full" delayMs={330} />
              <Skeleton className="h-2 w-16 rounded-full" delayMs={360} />
            </div>
          </div>
        </div>
      </div>

      {/* Skeleton inset main canvas mirroring OverviewSkeleton */}
      <div className="flex flex-1 p-2 lg:pl-0">
        <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-sf-line bg-sf-canvas/70">
          {/* Top console breadcrumb bar */}
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-sf-line/70 px-5">
            <div className="flex items-center gap-2.5">
              <Skeleton className="h-8 w-36 rounded-xl" />
              <Skeleton className="h-3 w-20 rounded-full" delayMs={50} />
            </div>
            <div className="flex items-center gap-2">
              <Skeleton className="h-3 w-12 rounded-full" delayMs={90} />
              <Skeleton className="h-8 w-16 rounded-xl" delayMs={130} />
            </div>
          </div>

          <div className="flex flex-1 flex-col gap-4 overflow-hidden p-5 sm:p-6">
            {/* Compact header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sf-line/70 pb-3">
              <div className="space-y-1.5">
                <Skeleton className="h-5 w-40 rounded-lg" />
                <Skeleton className="h-2.5 w-52 max-w-full rounded-full" delayMs={50} />
              </div>
              <div className="flex items-center gap-2">
                <Skeleton className="h-8 w-32 rounded-xl" delayMs={60} />
                <Skeleton className="size-8 rounded-xl" delayMs={100} />
                <Skeleton className="h-8 w-26 rounded-xl" delayMs={140} />
              </div>
            </div>

            {/* 4-card KPI strip */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className={`rounded-xl border p-3.5 ${
                    i === 0
                      ? "border-accent/25 bg-accent/10"
                      : "border-sf-line/80 bg-sf-panel/70"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <Skeleton className="h-2.5 w-18 rounded-full" delayMs={i * 65} />
                    <Skeleton className="h-3.5 w-10 rounded-md" delayMs={i * 65 + 30} />
                  </div>
                  <Skeleton className="mt-3 h-6 w-16 rounded-md" delayMs={i * 65 + 55} />
                  <Skeleton className="mt-2 h-2 w-24 rounded-full" delayMs={i * 65 + 85} />
                </div>
              ))}
            </div>

            {/* 8 / 4 focal chart + rail */}
            <div className="grid gap-3 lg:grid-cols-12">
              <div className="rounded-xl border border-sf-line/80 bg-sf-panel/70 p-4 lg:col-span-8">
                <div className="flex items-center justify-between">
                  <Skeleton className="h-3.5 w-36 rounded-full" />
                  <Skeleton className="h-6 w-36 rounded-lg" delayMs={70} />
                </div>
                <div className="mt-4 flex h-40 items-end gap-3 border-b border-sf-line/60 px-2 pb-2">
                  {["h-14", "h-24", "h-18", "h-32", "h-22", "h-28", "h-16", "h-24"].map(
                    (h, idx) => (
                      <Skeleton
                        key={idx}
                        className={`${h} flex-1 rounded-t-md`}
                        delayMs={idx * 50}
                      />
                    ),
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-3 lg:col-span-4">
                <div className="flex-1 rounded-xl border border-sf-line-strong/80 bg-sf-elevated/80 p-4">
                  <Skeleton className="h-3.5 w-24 rounded-full" />
                  <div className="mt-3 space-y-2.5">
                    <Skeleton className="h-3 w-full rounded-full" delayMs={60} />
                    <Skeleton className="h-3 w-5/6 rounded-full" delayMs={120} />
                    <Skeleton className="h-3 w-3/4 rounded-full" delayMs={180} />
                  </div>
                </div>
                <div className="h-24 rounded-xl border border-sf-line/80 bg-sf-panel/70 p-4">
                  <Skeleton className="h-3 w-28 rounded-full" delayMs={80} />
                  <Skeleton className="mt-3 h-7 w-full rounded-xl" delayMs={135} />
                </div>
              </div>
            </div>

            {/* 3-card bento row */}
            <div className="grid flex-1 gap-3 lg:grid-cols-3">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-sf-line/80 bg-sf-panel/70 p-4"
                >
                  <Skeleton className="h-3.5 w-28 rounded-full" delayMs={idx * 70} />
                  <div className="mt-3 space-y-2.5">
                    <Skeleton className="h-3 w-full rounded-full" delayMs={idx * 70 + 40} />
                    <Skeleton className="h-3 w-4/5 rounded-full" delayMs={idx * 70 + 80} />
                    <Skeleton className="h-3 w-3/5 rounded-full" delayMs={idx * 70 + 120} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Full-screen transition loader supporting two states:
 * 1. General state (no `workspaceTarget`): logo badge, title, and spinner status line.
 * 2. Target workspace state (`workspaceTarget` provided): adds a sleek hairline globe + identifier pill.
 */
export function WorkspaceTransitionLoader({
  title = "Opening your workspace",
  description = "This takes a few seconds",
  workspaceTarget,
}: {
  title?: string;
  description?: string;
  /** Optional host/workspace identifier (e.g. `console.stepfield.dev/acme-prod`). */
  workspaceTarget?: string | null;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-100 flex items-center justify-center bg-background text-foreground"
    >
      <ConsoleBackdropSkeleton />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-background/70 backdrop-blur-[1px]"
      />

      <div className="sf-scene-in relative z-10 flex flex-col items-center px-6 text-center">
        <div className="flex size-11 items-center justify-center rounded-full border border-sf-line bg-sf-elevated text-foreground shadow-[0_12px_32px_-16px_rgba(0,0,0,0.4)]">
          <StepfieldMark size={18} />
        </div>

        <h1 className="mt-4 text-[19px]/7 font-medium tracking-[-0.02em] text-foreground">
          {title}
        </h1>

        {workspaceTarget ? (
          <div className="mt-2.5 inline-flex h-7 max-w-[90vw] items-center gap-1.5 rounded-full border border-sf-line bg-sf-control px-2.5 font-mono text-xs text-muted-foreground">
            <Globe size={13} weight="Outline" className="shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate">{workspaceTarget}</span>
          </div>
        ) : null}

        <p className="mt-3 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <span
            aria-hidden="true"
            className="sf-spin-ring inline-block size-3 rounded-full border-[1.5px] border-sf-line-strong border-t-foreground"
          />
          <span>{description}</span>
        </p>
      </div>
    </div>
  );
}
