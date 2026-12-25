import { StepfieldMark } from "@stepfield/ui/logo";
import Globe from "reicon-react/icons/Globe";

/** Formats a workspace slug as the console host/path identifier shown in the loading pill. */
export function formatWorkspaceTarget(slug: string): string {
  const clean = slug.replace(/^\/+|\/+$/g, "");
  return clean ? `console.stepfield.dev/${clean}` : "console.stepfield.dev";
}

/** Theme-aware console silhouette backdrop used behind setup & workspace transitions. */
export function ConsoleBackdropSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 flex overflow-hidden bg-background"
    >
      {/* Skeleton sidebar */}
      <div className="hidden w-60 shrink-0 flex-col gap-2.5 p-3.5 lg:flex">
        <div className="h-3 w-18 rounded-full bg-sf-chip" />
        <div className="h-7 w-full rounded-lg bg-sf-hover" />
        <div className="mt-2 space-y-2.5">
          {["w-24", "w-32", "w-28", "w-20", "w-30", "w-24", "w-26", "w-20"].map((w, i) => (
            <div key={i} className={`h-2 ${w} rounded-full bg-sf-hover`} />
          ))}
        </div>
        <div className="mt-5 space-y-2.5">
          <div className="h-2 w-14 rounded-full bg-sf-hover" />
          <div className="h-2 w-28 rounded-full bg-sf-hover" />
          <div className="h-2 w-32 rounded-full bg-sf-hover" />
          <div className="h-2 w-24 rounded-full bg-sf-hover" />
        </div>
        <div className="mt-auto flex items-center gap-2">
          <div className="size-7 rounded-full bg-sf-chip" />
          <div className="h-2 w-24 rounded-full bg-sf-hover" />
        </div>
      </div>

      {/* Skeleton inset main canvas */}
      <div className="flex flex-1 p-2 pl-0">
        <div className="flex flex-1 flex-col rounded-2xl border border-sf-line bg-sf-canvas/70 p-5">
          <div className="h-7 w-full rounded-lg bg-sf-hover" />
          <div className="mt-8 space-y-2.5">
            <div className="h-2.5 w-56 rounded-full bg-sf-hover" />
            <div className="h-2.5 w-88 max-w-full rounded-full bg-sf-hover" />
            <div className="h-2.5 w-64 rounded-full bg-sf-hover" />
          </div>
          <div className="mt-8 space-y-2.5">
            <div className="h-2.5 w-44 rounded-full bg-sf-hover" />
            <div className="h-2.5 w-80 max-w-full rounded-full bg-sf-hover" />
            <div className="h-2.5 w-52 rounded-full bg-sf-hover" />
          </div>
          <div className="mt-auto h-16 w-full rounded-xl border border-sf-line bg-sf-hover/35" />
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
