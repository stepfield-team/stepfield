const logTime = new Intl.DateTimeFormat([], {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});
const logDate = new Intl.DateTimeFormat([], { month: "short", day: "numeric" });

export function formatTimestampCompact(iso: string): { time: string; date: string } {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return { time: iso, date: "" };
  return { time: logTime.format(dt), date: logDate.format(dt) };
}

export function formatLogMessagePreview(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return trimmed;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const msg =
      typeof parsed.msg === "string"
        ? parsed.msg
        : typeof parsed.message === "string"
          ? parsed.message
          : null;
    const req =
      parsed.req && typeof parsed.req === "object"
        ? (parsed.req as Record<string, unknown>)
        : null;
    const method =
      typeof parsed.method === "string"
        ? parsed.method
        : typeof req?.method === "string"
          ? req.method
          : null;
    const url =
      typeof parsed.path === "string"
        ? parsed.path
        : typeof req?.url === "string"
          ? req.url
          : null;
    const status =
      typeof parsed.status === "number"
        ? parsed.status
        : typeof parsed.statusCode === "number"
          ? parsed.statusCode
          : null;
    const dur =
      typeof parsed.durationMs === "number"
        ? `${Math.round(parsed.durationMs)}ms`
        : null;
    if (msg && method && url) return `${msg} · ${method} ${url}${status ? ` → ${status}` : ""}`;
    if (msg) return msg;
    if (method && url) {
      return [method, url, status ? `→ ${status}` : null, dur].filter(Boolean).join(" ");
    }
  } catch {
    // Keep raw message if partial/non-JSON
  }
  return trimmed;
}

export function prettyFormatLog(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return trimmed;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return trimmed;
  }
}

export function statusBadgeTone(code: number): string {
  if (code >= 500) return "border-status-alert/35 bg-status-alert/12 text-status-alert";
  if (code >= 400) return "border-status-warn/35 bg-status-warn/12 text-status-warn";
  if (code >= 300) return "border-sf-line-strong bg-sf-chip text-muted-foreground";
  return "border-status-ok/35 bg-status-ok/12 text-status-ok";
}

export function levelBadgeTone(level: "info" | "warn" | "error"): string {
  if (level === "error") return "border-status-alert/35 bg-status-alert/12 text-status-alert";
  if (level === "warn") return "border-status-warn/35 bg-status-warn/12 text-status-warn";
  return "border-sf-line-strong bg-sf-chip text-muted-foreground";
}
