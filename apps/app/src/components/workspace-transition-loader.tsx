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
      <div className="hidden w-60 shrink-0 flex-col gap-3.5 p-4 lg:flex">
        <div className="h-3.5 w-20 rounded-full bg-sf-chip" />
        <div className="h-9 w-full rounded-xl bg-sf-hover" />
        <div className="mt-2 space-y-3">
          {["w-24", "w-36", "w-28", "w-20", "w-32", "w-24", "w-28", "w-20"].map((w, i) => (
            <div key={i} className={`h-2.5 ${w} rounded-full bg-sf-hover`} />
          ))}
        </div>
        <div className="mt-6 space-y-3">
          <div className="h-2 w-14 rounded-full bg-sf-hover" />
          <div className="h-2.5 w-28 rounded-full bg-sf-hover" />
          <div className="h-2.5 w-36 rounded-full bg-sf-hover" />
          <div className="h-2.5 w-24 rounded-full bg-sf-hover" />
        </div>
        <div className="mt-auto flex items-center gap-2.5">
          <div className="size-8 rounded-full bg-sf-chip" />
          <div className="h-2.5 w-24 rounded-full bg-sf-hover" />
        </div>
      </div>

      {/* Skeleton inset main canvas */}
      <div className="flex flex-1 p-2 pl-0">
        <div className="flex flex-1 flex-col rounded-2xl border border-sf-line bg-sf-canvas/70 p-6">
          <div className="h-9 w-full rounded-xl bg-sf-hover" />
          <div className="mt-10 space-y-3">
            <div className="h-3.5 w-64 rounded-full bg-sf-hover" />
            <div className="h-3.5 w-96 max-w-full rounded-full bg-sf-hover" />
            <div className="h-3.5 w-72 rounded-full bg-sf-hover" />
          </div>
          <div className="mt-10 space-y-3">
            <div className="h-3.5 w-52 rounded-full bg-sf-hover" />
            <div className="h-3.5 w-88 max-w-full rounded-full bg-sf-hover" />
            <div className="h-3.5 w-60 rounded-full bg-sf-hover" />
          </div>
          <div className="mt-auto h-20 w-full rounded-2xl border border-sf-line bg-sf-hover/40" />
        </div>
      </div>
    </div>
  );
}

/**
 * Full-screen transition loader supporting two states:
 * 1. General state (no `workspaceTarget`): logo badge, title, and spinner status line.
 * 2. Target workspace state (`workspaceTarget` provided): adds a subtle globe + identifier pill.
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
        className="pointer-events-none fixed inset-0 bg-background/65 backdrop-blur-[1px]"
      />

      <div className="sf-scene-in relative z-10 flex flex-col items-center px-6 text-center">
        <div className="flex size-14 items-center justify-center rounded-full border border-sf-line-strong bg-sf-elevated text-foreground shadow-[0_16px_40px_-16px_rgba(0,0,0,0.45)]">
          <StepfieldMark size={22} />
        </div>

        <h1 className="mt-5 text-[24px]/8 font-semibold tracking-[-0.025em] text-foreground">
          {title}
        </h1>

        {workspaceTarget ? (
          <div className="mt-3.5 inline-flex max-w-[90vw] items-center gap-2 rounded-full border border-sf-line-strong bg-sf-elevated px-3.5 py-1.5 font-mono text-[13px] text-muted-foreground">
            <Globe size={14} weight="Outline" className="shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate">{workspaceTarget}</span>
          </div>
        ) : null}

        <p
          className={`inline-flex items-center gap-2 text-[13px] text-muted-foreground ${
            workspaceTarget ? "mt-3.5" : "mt-2.5"
          }`}
        >
          <span
            aria-hidden="true"
            className="sf-spin-ring inline-block size-3.5 rounded-full border-[1.75px] border-sf-line-strong border-t-foreground"
          />
          <span>{description}</span>
        </p>
      </div>
    </div>
  );
}
