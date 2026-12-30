import type { AnalyticsGranularity, AnalyticsRange } from "@stepfield/contracts";
import type { DateRangeSelection } from "~/components/date-range-picker";

const STORAGE_PREFIX = "sf-analytics-window:";
const VALID_RANGES = new Set<AnalyticsRange>(["24h", "7d", "14d", "30d", "90d", "custom"]);
const VALID_GRANULARITIES = new Set<AnalyticsGranularity>(["hour", "day", "week"]);

export interface SavedAnalyticsWindow {
  selection: DateRangeSelection;
  granularity: AnalyticsGranularity;
}

export function loadSavedAnalyticsWindow(scopeKey: string): SavedAnalyticsWindow | null {
  if (typeof window === "undefined" || !scopeKey) return null;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${scopeKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedAnalyticsWindow> | null;
    if (!parsed?.selection || !parsed.granularity) return null;
    if (!VALID_RANGES.has(parsed.selection.range)) return null;
    if (!VALID_GRANULARITIES.has(parsed.granularity)) return null;
    if (
      parsed.selection.range === "custom" &&
      (!parsed.selection.from || !parsed.selection.to)
    ) {
      return null;
    }
    return {
      selection: {
        range: parsed.selection.range,
        ...(parsed.selection.from ? { from: parsed.selection.from } : {}),
        ...(parsed.selection.to ? { to: parsed.selection.to } : {}),
      },
      granularity: parsed.granularity,
    };
  } catch {
    return null;
  }
}

export function saveAnalyticsWindow(
  scopeKey: string,
  selection: DateRangeSelection,
  granularity: AnalyticsGranularity,
): void {
  if (typeof window === "undefined" || !scopeKey) return;
  try {
    window.localStorage.setItem(
      `${STORAGE_PREFIX}${scopeKey}`,
      JSON.stringify({ selection, granularity } satisfies SavedAnalyticsWindow),
    );
  } catch {
    // Ignore quota/private-mode storage errors
  }
}

export function clearSavedAnalyticsWindow(scopeKey: string): void {
  if (typeof window === "undefined" || !scopeKey) return;
  try {
    window.localStorage.removeItem(`${STORAGE_PREFIX}${scopeKey}`);
  } catch {
    // Ignore storage errors
  }
}
