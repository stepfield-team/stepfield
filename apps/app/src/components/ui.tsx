import { Badge, Skeleton } from "@stepfield/ui";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Minus,
} from "lucide-react";
import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
      <div className="min-w-0">
        <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 max-w-[78ch] text-[13px]/relaxed text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function StatusPill({
  status,
  label,
}: {
  status: string;
  label?: string;
}) {
  const normalized = status.toLowerCase();
  const isOk =
    normalized === "healthy" ||
    normalized === "ready" ||
    normalized === "deployed" ||
    normalized === "active" ||
    normalized === "executed" ||
    normalized === "resolved" ||
    normalized === "ok";
  const isWarn =
    normalized === "degraded" ||
    normalized === "building" ||
    normalized === "queued" ||
    normalized === "pending" ||
    normalized === "investigating" ||
    normalized === "warning";
  const isAlert =
    normalized === "down" ||
    normalized === "error" ||
    normalized === "failed" ||
    normalized === "critical" ||
    normalized === "open" ||
    normalized === "rejected" ||
    normalized === "check failed";

  const variant = isOk ? "ok" : isWarn ? "warn" : isAlert ? "alert" : "neutral";
  const isBuilding = normalized === "building";
  const Icon = isOk
    ? CheckCircle2
    : isBuilding
      ? Loader2
      : isWarn
        ? normalized === "queued" || normalized === "pending"
          ? Clock
          : AlertTriangle
        : isAlert
          ? AlertCircle
          : Minus;

  const text = label ?? status.replaceAll("_", " ");
  const display = text.charAt(0).toUpperCase() + text.slice(1);

  return (
    <Badge variant={variant} size="sm" radius="md">
      <Icon
        className={`size-3 shrink-0${isBuilding ? " animate-spin" : ""}`}
        strokeWidth={2}
        aria-hidden="true"
      />
      <span>{display}</span>
    </Badge>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-sf-line-strong bg-sf-panel/60 px-6 py-12 text-center">
      <h2 className="text-[14px] font-medium text-foreground">{title}</h2>
      <p className="mt-1.5 max-w-[46ch] text-[13px] text-muted-foreground">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex items-center gap-4 border-b border-sf-line px-4 py-3.5 last:border-b-0"
        >
          <Skeleton className="h-3.5 w-32 rounded-full" delayMs={i * 70} />
          <Skeleton className="h-3.5 w-48 rounded-full" delayMs={i * 70 + 35} />
          <Skeleton className="ml-auto h-5 w-16 rounded-full" delayMs={i * 70 + 65} />
        </div>
      ))}
    </div>
  );
}

export const primaryButtonClass =
  "inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-accent px-3.5 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export const secondaryButtonClass =
  "inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3.5 text-sm font-medium text-foreground transition-colors hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export const inputClass =
  "h-9.5 w-full rounded-lg border border-border bg-muted/70 px-3 text-sm text-foreground placeholder:text-muted-foreground/70 transition-colors focus:border-accent focus:bg-card focus:outline-none";

export function formatRelative(iso: string | null | undefined): string {
  if (!iso) return "—";
  const diffSec = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}
