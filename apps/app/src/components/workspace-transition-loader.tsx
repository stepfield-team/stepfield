import { Skeleton } from "@stepfield/ui";
import { StepfieldMark } from "@stepfield/ui/logo";
import Globe from "reicon-react/icons/Globe";
import { parseConsolePath } from "~/lib/workspace-routes";
import { WorkspaceRouteSkeleton } from "./section-skeletons";

/** Formats a workspace slug as the console host/path identifier shown in the loading pill. */
export function formatWorkspaceTarget(slug: string): string {
  const clean = slug.replace(/^\/+|\/+$/g, "");
  return clean ? `console.stepfield.dev/${clean}` : "console.stepfield.dev";
}

/**
 * Theme-aware console silhouette backdrop matching the active route's real layout
 * (never flashing the old overview skeleton on project, logs, board, or settings pages).
 */
export function ConsoleBackdropSkeleton({ pathname }: { pathname?: string }) {
  const resolvedPath =
    pathname ?? (typeof window !== "undefined" ? window.location.pathname : "");
  const { section, projectSlug, projectTab } = parseConsolePath(resolvedPath);
  const isFullBleed = section === "projects" && Boolean(projectSlug) && projectTab === "board";

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 flex overflow-hidden bg-background"
    >
      {/* Skeleton sidebar matching AppShell navigation groups with matrix shimmer */}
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

        {/* Nav rows */}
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

          <div className="space-y-2 pt-2">
            <Skeleton className="h-2.5 w-18 rounded-full" delayMs={140} />
            {["w-30", "w-24", "w-28"].map((w, i) => (
              <div key={w} className="flex h-7 items-center gap-2.5 px-1">
                <Skeleton className="size-4 shrink-0 rounded-full" delayMs={140 + i * 65} />
                <Skeleton className={`h-3.5 rounded-full ${w}`} delayMs={170 + i * 65} />
              </div>
            ))}
          </div>

          <div className="space-y-2 pt-2">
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

      {/* Skeleton inset main canvas matching the actual target route */}
      <div className="flex flex-1 p-2 lg:pl-0">
        <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-sf-line bg-sf-canvas/70">
          {/* Top console breadcrumb bar */}
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-sf-line/70 px-5 lg:h-12">
            <div className="flex items-center gap-2.5">
              <Skeleton className="h-8 w-36 rounded-xl" />
              <Skeleton className="hidden h-3 w-20 rounded-full sm:block" delayMs={50} />
            </div>
            <div className="flex items-center gap-2">
              <Skeleton className="hidden h-3 w-12 rounded-full sm:block" delayMs={90} />
              <Skeleton className="h-8 w-16 rounded-xl" delayMs={130} />
            </div>
          </div>

          <div
            className={
              isFullBleed
                ? "flex flex-1 overflow-hidden"
                : "flex flex-1 flex-col overflow-hidden px-4 py-4 sm:px-5 lg:px-6 lg:py-5"
            }
          >
            <WorkspaceRouteSkeleton pathname={resolvedPath} />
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
  pathname,
}: {
  title?: string;
  description?: string;
  /** Optional host/workspace identifier (e.g. `console.stepfield.dev/acme-prod`). */
  workspaceTarget?: string | null;
  /** Route pathname used to render the matching backdrop skeleton without layout flash. */
  pathname?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-100 flex items-center justify-center bg-background text-foreground"
    >
      <ConsoleBackdropSkeleton pathname={pathname} />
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
