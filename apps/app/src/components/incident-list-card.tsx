import type { Incident } from "@stepfield/contracts";
import { Button, Card } from "@stepfield/ui";
import { Clock, GitCommitHorizontal, Terminal } from "lucide-react";
import { StatusPill, formatRelative } from "~/components/ui";

export function IncidentListCard({
  incident,
  projectName,
  onUpdateStatus,
  isUpdating = false,
  onInspectLogs,
}: {
  incident: Incident;
  projectName?: string | null;
  onUpdateStatus: (status: "open" | "investigating" | "resolved") => void;
  isUpdating?: boolean;
  onInspectLogs?: () => void;
}) {
  const showFooter = Boolean(
    incident.rootCauseCommitSha ||
      incident.source ||
      incident.resolvedAt ||
      onInspectLogs,
  );

  return (
    <Card
      padding="none"
      className="overflow-hidden border-sf-line bg-sf-panel transition-colors hover:border-sf-line-strong"
    >
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={incident.severity} />
            <StatusPill status={incident.status} />
            {projectName ? (
              <span className="text-xs font-medium text-foreground/80">
                {projectName}
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-muted-foreground">
              <Clock className="size-3 shrink-0" aria-hidden />
              {formatRelative(incident.detectedAt)}
            </span>
          </div>

          <div className="space-y-1">
            <h2 className="text-[14px]/5 font-medium text-foreground">
              {incident.title}
            </h2>
            <p className="max-w-[78ch] text-[13px]/relaxed text-muted-foreground">
              {incident.summary}
            </p>
          </div>
        </div>

        {incident.status !== "resolved" ? (
          <div className="flex shrink-0 items-center gap-2">
            {incident.status !== "investigating" ? (
              <Button
                variant="secondary"
                size="xs"
                disabled={isUpdating}
                onClick={() => onUpdateStatus("investigating")}
              >
                Investigate
              </Button>
            ) : null}
            <Button
              variant="secondary"
              size="xs"
              disabled={isUpdating}
              onClick={() => onUpdateStatus("resolved")}
            >
              Resolve
            </Button>
          </div>
        ) : null}
      </div>

      {showFooter ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-sf-line bg-sf-inset/35 px-4 py-2 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {incident.rootCauseCommitSha ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-sf-line-strong bg-sf-control px-1.5 py-0.5 font-mono text-xs text-accent-ink">
                <GitCommitHorizontal className="size-3 shrink-0" aria-hidden />
                {incident.rootCauseCommitSha.slice(0, 12)}
              </span>
            ) : null}
            {incident.source ? (
              <span className="capitalize">{incident.source.replaceAll("_", " ")}</span>
            ) : null}
            {incident.resolvedAt ? (
              <span className="font-mono tabular-nums">
                Resolved {formatRelative(incident.resolvedAt)}
              </span>
            ) : null}
          </div>

          {onInspectLogs ? (
            <button
              type="button"
              onClick={onInspectLogs}
              className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-foreground/85 transition-colors hover:text-accent-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <Terminal className="size-3.5 shrink-0" aria-hidden />
              <span>Inspect logs</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
