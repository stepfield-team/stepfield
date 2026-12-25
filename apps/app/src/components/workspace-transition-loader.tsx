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
      {/* Skeleton sidebar matching AppShell navigation groups */}
      <div className="hidden w-60 shrink-0 flex-col gap-3 p-3.5 lg:flex">
        {/* Workspace switcher */}
        <div className="flex items-center justify-between rounded-lg border border-sf-line/70 bg-sf-panel/60 px-2.5 py-2">
          <div className="flex items-center gap-2">
            <div className="size-5 rounded-md bg-sf-chip" />
            <div className="h-2.5 w-24 rounded-full bg-sf-hover" />
          </div>
          <div className="size-3 rounded bg-sf-hover" />
        </div>

        {/* Search shortcut bar */}
        <div className="h-7 w-full rounded-lg bg-sf-hover/70" />

        {/* Workspace group */}
        <div className="mt-1 space-y-2">
          <div className="h-2 w-14 rounded-full bg-sf-hover/60" />
          <div className="h-7 w-full rounded-lg bg-sf-chip/80" />
          <div className="h-2.5 w-24 rounded-full bg-sf-hover" />
        </div>

        {/* Operations group */}
        <div className="mt-3 space-y-2.5">
          <div className="h-2 w-16 rounded-full bg-sf-hover/60" />
          <div className="h-2.5 w-28 rounded-full bg-sf-hover" />
          <div className="h-2.5 w-22 rounded-full bg-sf-hover" />
          <div className="h-2.5 w-20 rounded-full bg-sf-hover" />
        </div>

        {/* Control group */}
        <div className="mt-3 space-y-2.5">
          <div className="h-2 w-14 rounded-full bg-sf-hover/60" />
          <div className="h-2.5 w-26 rounded-full bg-sf-hover" />
          <div className="h-2.5 w-24 rounded-full bg-sf-hover" />
        </div>

        {/* Secondary links + user footer */}
        <div className="mt-4 space-y-2.5 border-t border-sf-line/50 pt-3">
          <div className="h-2.5 w-18 rounded-full bg-sf-hover" />
          <div className="h-2.5 w-24 rounded-full bg-sf-hover" />
        </div>

        <div className="mt-auto space-y-2.5 border-t border-sf-line/50 pt-3">
          <div className="h-7 w-full rounded-lg bg-sf-hover/60" />
          <div className="flex items-center gap-2">
            <div className="size-7 rounded-full bg-sf-chip" />
            <div className="space-y-1">
              <div className="h-2 w-22 rounded-full bg-sf-hover" />
              <div className="h-1.5 w-16 rounded-full bg-sf-hover/60" />
            </div>
          </div>
        </div>
      </div>

      {/* Skeleton inset main canvas mirroring OverviewSkeleton */}
      <div className="flex flex-1 p-2 lg:pl-0">
        <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-sf-line bg-sf-canvas/70">
          {/* Top console breadcrumb bar */}
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-sf-line/70 px-5">
            <div className="h-3 w-24 rounded-full bg-sf-hover" />
            <div className="flex items-center gap-2">
              <div className="h-6 w-20 rounded-md bg-sf-hover/70" />
              <div className="size-6 rounded-md bg-sf-hover/70" />
            </div>
          </div>

          <div className="flex flex-1 flex-col gap-5 overflow-hidden p-5 sm:p-6">
            {/* Operational header */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line/70 pb-4">
              <div className="space-y-2">
                <div className="flex items-center gap-2.5">
                  <div className="h-5 w-44 rounded-md bg-sf-chip" />
                  <div className="h-4 w-28 rounded-full bg-sf-hover" />
                </div>
                <div className="h-2.5 w-72 max-w-full rounded-full bg-sf-hover/80" />
              </div>
              <div className="flex items-center gap-2">
                <div className="h-7 w-24 rounded-lg bg-sf-hover" />
                <div className="h-7 w-18 rounded-lg bg-sf-hover" />
                <div className="h-7 w-24 rounded-lg bg-sf-chip" />
              </div>
            </div>

            {/* 5-column KPI strip */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {[0, 1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="rounded-xl border border-sf-line/80 bg-sf-panel/70 p-3.5"
                >
                  <div className="flex items-center justify-between">
                    <div className="h-2.5 w-18 rounded-full bg-sf-hover" />
                    <div className="size-6 rounded-md bg-sf-hover/80" />
                  </div>
                  <div className="mt-3 h-6 w-14 rounded-md bg-sf-chip" />
                  <div className="mt-2 h-2 w-24 rounded-full bg-sf-hover/70" />
                </div>
              ))}
            </div>

            {/* 2-column analytics charts */}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-xl border border-sf-line/80 bg-sf-panel/70 p-4">
                <div className="flex items-center justify-between">
                  <div className="h-3.5 w-36 rounded-md bg-sf-chip" />
                  <div className="h-4 w-16 rounded-full bg-sf-hover" />
                </div>
                <div className="mt-4 flex h-34 items-end gap-3 border-b border-sf-line/60 px-2 pb-2">
                  {["h-12", "h-22", "h-16", "h-28", "h-18", "h-24", "h-14"].map((h, idx) => (
                    <div key={idx} className={`${h} flex-1 rounded-t-md bg-sf-hover/80`} />
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-sf-line/80 bg-sf-panel/70 p-4">
                <div className="flex items-center justify-between">
                  <div className="h-3.5 w-32 rounded-md bg-sf-chip" />
                  <div className="h-4 w-14 rounded-full bg-sf-hover" />
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2.5">
                  {[0, 1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-sf-line/60 bg-sf-inset/50 p-3"
                    >
                      <div className="h-2.5 w-14 rounded-full bg-sf-hover" />
                      <div className="mt-2 h-4 w-12 rounded-md bg-sf-chip" />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Projects strip + bottom operational split */}
            <div className="grid flex-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <div className="rounded-xl border border-sf-line/80 bg-sf-panel/70 p-4">
                <div className="h-3.5 w-36 rounded-md bg-sf-chip" />
                <div className="mt-4 space-y-3">
                  {[0, 1, 2].map((idx) => (
                    <div key={idx} className="flex items-center justify-between gap-3">
                      <div className="h-3 w-48 max-w-full rounded-full bg-sf-hover" />
                      <div className="h-4 w-14 rounded-full bg-sf-hover/80" />
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-sf-line/80 bg-sf-panel/70 p-4">
                <div className="flex items-center justify-between">
                  <div className="h-3.5 w-32 rounded-md bg-sf-chip" />
                  <div className="h-4 w-16 rounded-full bg-sf-hover" />
                </div>
                <div className="mt-3.5 space-y-2.5">
                  <div className="h-10 w-full rounded-lg bg-sf-inset/60" />
                  <div className="h-10 w-full rounded-lg bg-sf-inset/60" />
                </div>
              </div>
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
