import type { AnalyticsGranularity, AnalyticsRange } from "@stepfield/contracts";
import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@stepfield/ui";
import { Calendar, Check, ChevronDown } from "lucide-react";
import { useState } from "react";

export interface DateRangeSelection {
  range: AnalyticsRange;
  /** YYYY-MM-DD (UTC) when range === "custom" */
  from?: string;
  /** YYYY-MM-DD (UTC) when range === "custom" */
  to?: string;
}

const PRESETS: ReadonlyArray<{ id: Exclude<AnalyticsRange, "custom">; label: string; short: string }> = [
  { id: "24h", label: "Last 24 hours", short: "24h" },
  { id: "7d", label: "Last 7 days", short: "7d" },
  { id: "14d", label: "Last 14 days", short: "14d" },
  { id: "30d", label: "Last 30 days", short: "30d" },
  { id: "90d", label: "Last 90 days", short: "90d" },
];

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function formatShortDate(iso: string): string {
  const dt = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function formatDateRangeLabel(sel: DateRangeSelection): string {
  if (sel.range === "custom" && sel.from && sel.to) {
    return `${formatShortDate(sel.from)} – ${formatShortDate(sel.to)}`;
  }
  const preset = PRESETS.find((p) => p.id === sel.range);
  return preset?.label ?? "Last 14 days";
}

export function formatDateRangePhrase(sel: DateRangeSelection): string {
  if (sel.range === "custom" && sel.from && sel.to) {
    return `${formatShortDate(sel.from)} – ${formatShortDate(sel.to)}`;
  }
  switch (sel.range) {
    case "24h":
      return "last 24 hours";
    case "7d":
      return "last 7 days";
    case "14d":
      return "last 14 days";
    case "30d":
      return "last 30 days";
    case "90d":
      return "last 90 days";
    default:
      return "selected window";
  }
}

export function defaultGranularityForSelection(sel: DateRangeSelection): AnalyticsGranularity {
  if (sel.range === "24h") return "hour";
  if (sel.range === "90d") return "week";
  if (sel.range === "custom" && sel.from && sel.to) {
    const start = new Date(`${sel.from}T00:00:00Z`).getTime();
    const end = new Date(`${sel.to}T23:59:59Z`).getTime();
    const days = (end - start) / 86_400_000;
    if (days <= 2) return "hour";
    if (days >= 45) return "week";
  }
  return "day";
}

export function DateRangePicker({
  value,
  onChange,
  align = "end",
}: {
  value: DateRangeSelection;
  onChange: (next: DateRangeSelection) => void;
  align?: "start" | "center" | "end";
}) {
  const todayIso = toIsoDate(new Date());
  const defaultFromIso = toIsoDate(new Date(Date.now() - 13 * 86_400_000));

  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(value.from ?? defaultFromIso);
  const [draftTo, setDraftTo] = useState(value.to ?? todayIso);
  const [rangeError, setRangeError] = useState<string | null>(null);

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) {
      setDraftFrom(value.from ?? defaultFromIso);
      setDraftTo(value.to ?? todayIso);
      setRangeError(null);
    }
  };

  const applyCustom = () => {
    if (!draftFrom || !draftTo) {
      setRangeError("Choose both a start and end date.");
      return;
    }
    if (draftFrom > draftTo) {
      setRangeError("Start date must be on or before end date.");
      return;
    }
    const diffDays =
      (new Date(`${draftTo}T00:00:00Z`).getTime() - new Date(`${draftFrom}T00:00:00Z`).getTime()) /
      86_400_000;
    if (diffDays > 90) {
      setRangeError("Custom range can span at most 90 days.");
      return;
    }
    setRangeError(null);
    onChange({ range: "custom", from: draftFrom, to: draftTo });
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Select date range"
          className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-sf-line-strong bg-sf-control px-3 text-xs font-medium text-foreground transition-colors hover:bg-sf-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <Calendar className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
          <span className="whitespace-nowrap">{formatDateRangeLabel(value)}</span>
          <ChevronDown
            className={`size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ${
              open ? "rotate-180" : ""
            }`}
            strokeWidth={1.75}
            aria-hidden
          />
        </button>
      </PopoverTrigger>
      <PopoverContent align={align} side="bottom" className="w-76 p-2">
        <div className="space-y-0.5">
          {PRESETS.map((preset) => {
            const active = value.range === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  onChange({ range: preset.id });
                  setOpen(false);
                }}
                className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                  active
                    ? "bg-sf-active font-medium text-foreground"
                    : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                }`}
              >
                <span>{preset.label}</span>
                {active ? <Check className="size-3.5 text-accent" strokeWidth={2.2} aria-hidden /> : null}
              </button>
            );
          })}
        </div>

        <div className="mt-2 border-t border-sf-line pt-2.5">
          <p className="px-1 text-xs font-medium text-foreground">Custom range</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="sf-range-from" className="mb-1 block px-0.5 text-xs text-muted-foreground">
                From
              </label>
              <Input
                id="sf-range-from"
                type="date"
                size="sm"
                max={draftTo || todayIso}
                value={draftFrom}
                onChange={(e) => {
                  setDraftFrom(e.target.value);
                  setRangeError(null);
                }}
                className="font-mono text-xs"
              />
            </div>
            <div>
              <label htmlFor="sf-range-to" className="mb-1 block px-0.5 text-xs text-muted-foreground">
                To
              </label>
              <Input
                id="sf-range-to"
                type="date"
                size="sm"
                min={draftFrom || undefined}
                max={todayIso}
                value={draftTo}
                onChange={(e) => {
                  setDraftTo(e.target.value);
                  setRangeError(null);
                }}
                className="font-mono text-xs"
              />
            </div>
          </div>

          {rangeError ? (
            <p className="mt-1.5 px-0.5 text-xs text-status-alert">{rangeError}</p>
          ) : null}

          <div className="mt-2.5 flex items-center justify-end gap-1.5">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="xs"
              onClick={applyCustom}
            >
              Apply range
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
