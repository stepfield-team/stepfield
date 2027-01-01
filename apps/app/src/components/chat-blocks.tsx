import type { AiCreditsBalance, AiModelSpec, AiToolCallPart } from "@stepfield/contracts/ai";
import { Popover, PopoverContent, PopoverTrigger } from "@stepfield/ui/popover";
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronRight,
  Copy,
  FileText,
  Folder,
  Rocket,
  Server,
  Wrench,
} from "lucide-react";
import { memo, useState, type CSSProperties, type ReactNode } from "react";

type MatrixDot = {
  cx: number;
  cy: number;
  orbitD: number;
  waveD: number;
  core?: boolean;
  check?: boolean;
  cross?: boolean;
};

const MATRIX_DOTS: ReadonlyArray<MatrixDot> = [
  { cx: 2, cy: 2, orbitD: 0, waveD: 0, cross: true },
  { cx: 6, cy: 2, orbitD: 1, waveD: 1 },
  { cx: 10, cy: 2, orbitD: 2, waveD: 2 },
  { cx: 14, cy: 2, orbitD: 3, waveD: 3, cross: true },
  { cx: 2, cy: 6, orbitD: 11, waveD: 1 },
  { cx: 6, cy: 6, orbitD: 0, waveD: 2, core: true, cross: true },
  { cx: 10, cy: 6, orbitD: 0, waveD: 3, core: true, cross: true },
  { cx: 14, cy: 6, orbitD: 4, waveD: 4, check: true },
  { cx: 2, cy: 10, orbitD: 10, waveD: 2, check: true },
  { cx: 6, cy: 10, orbitD: 0, waveD: 3, core: true, cross: true },
  { cx: 10, cy: 10, orbitD: 0, waveD: 4, core: true, check: true, cross: true },
  { cx: 14, cy: 10, orbitD: 5, waveD: 5 },
  { cx: 2, cy: 14, orbitD: 9, waveD: 3, cross: true },
  { cx: 6, cy: 14, orbitD: 8, waveD: 4, check: true },
  { cx: 10, cy: 14, orbitD: 7, waveD: 5 },
  { cx: 14, cy: 14, orbitD: 6, waveD: 6, cross: true },
];

export type MatrixLoaderState = "active" | "done" | "error" | "idle";

/**
 * Dynamic 4x4 dot-matrix glyph matching the reference Agent Console:
 * - `active` + `orbit`: perimeter orbit while thinking/orchestrating
 * - `active` + `wave`: diagonal wave while querying tools or submitting
 * - `done`: settles smoothly into the 4-dot checkmark glyph
 * - `error`: settles into the diagonal cross glyph
 * - `idle`: calm 2x2 inner core square
 */
export function MatrixLoader({
  pattern = "orbit",
  state,
  active = true,
  size = 15,
  className = "",
}: {
  pattern?: "orbit" | "wave";
  state?: MatrixLoaderState;
  active?: boolean;
  size?: number;
  className?: string;
}) {
  const resolvedState: MatrixLoaderState = state ?? (active ? "active" : "idle");
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      data-state={resolvedState}
      data-pattern={pattern}
      className={`sf-matrix-glyph shrink-0 ${className}`}
    >
      {MATRIX_DOTS.map((dot, idx) => (
        <circle
          key={idx}
          cx={dot.cx}
          cy={dot.cy}
          r="1.25"
          data-core={dot.core ? "true" : undefined}
          data-check={dot.check ? "true" : undefined}
          data-cross={dot.cross ? "true" : undefined}
          style={{ "--d": pattern === "orbit" ? dot.orbitD : dot.waveD } as CSSProperties}
        />
      ))}
    </svg>
  );
}

function formatCompactTokens(tokens: number): string {
  const n = Math.max(0, Math.round(tokens));
  if (n >= 1_000_000) {
    const val = n / 1_000_000;
    return `${val % 1 === 0 ? val.toFixed(0) : val.toFixed(1)}M`;
  }
  if (n >= 10_000) {
    const val = n / 1_000;
    return `${val >= 100 ? Math.round(val) : val.toFixed(1)}K`;
  }
  if (n >= 1_000) {
    return `${(n / 1_000).toFixed(1)}K`;
  }
  return n.toLocaleString();
}

function formatTimeUntil(iso: string | null | undefined): string {
  if (!iso) return "next month";
  const diffMs = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return "soon";
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

function planDisplayName(plan: string | undefined): string {
  if (plan === "team") return "Team";
  if (plan === "pro") return "Pro";
  return "Starter";
}

function RingGauge({
  percent,
  size = 16,
  strokeWidth = 2.1,
  className = "text-foreground/75",
}: {
  percent: number;
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden="true"
      className={`shrink-0 -rotate-90 ${className}`}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.2}
        strokeWidth={strokeWidth}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={dashOffset}
        className="transition-[stroke-dashoffset] duration-300 ease-sf"
      />
    </svg>
  );
}

/**
 * Compact circular ring trigger + Context Window & Usage popover
 * tailored to Stepfield's read-only AI context window, credits, and rate limits.
 */
export function ContextUsagePopover({
  contextLimit,
  instructionsTokens,
  conversationTokens,
  chatCreditsUsed,
  modelSpec,
  credits,
  streaming = false,
}: {
  contextLimit: number;
  instructionsTokens: number;
  conversationTokens: number;
  chatCreditsUsed: number;
  modelSpec: AiModelSpec;
  credits?: AiCreditsBalance;
  streaming?: boolean;
}) {
  const [open, setOpen] = useState(false);

  const safeLimit = Math.max(1, contextLimit);
  const clampedInstructions = Math.min(safeLimit, Math.max(0, instructionsTokens));
  const clampedConversation = Math.min(
    safeLimit - clampedInstructions,
    Math.max(0, conversationTokens),
  );
  const usedTokens = clampedInstructions + clampedConversation;
  const freeTokens = Math.max(0, safeLimit - usedTokens);
  const usedPct = Math.min(100, Math.round((usedTokens / safeLimit) * 100));
  const instructionsPct = (clampedInstructions / safeLimit) * 100;
  const conversationPct = (clampedConversation / safeLimit) * 100;

  const totalCap = credits ? credits.monthlyLimit + credits.bonusCredits : 0;
  const creditsLeftPct =
    credits && totalCap > 0
      ? Math.max(0, Math.min(100, Math.round((credits.remaining / totalCap) * 100)))
      : 100;

  const contextRingTint =
    usedPct >= 90
      ? "text-status-alert"
      : usedPct >= 75
        ? "text-status-warn"
        : streaming
          ? "text-accent"
          : "text-foreground/75";

  const creditsTint =
    creditsLeftPct <= 15
      ? "text-status-alert"
      : creditsLeftPct <= 35
        ? "text-status-warn"
        : "text-status-ok";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Context window ${usedPct}% used and AI usage`}
          title={`Context window (${usedPct}% used)`}
          className="flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
        >
          <RingGauge
            percent={Math.max(usedPct, usedTokens > 0 ? 6 : 0)}
            size={16}
            strokeWidth={2.2}
            className={contextRingTint}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={10}
        className="w-76 max-w-[calc(100vw-1rem)] rounded-2xl border border-sf-line-strong bg-sf-popover p-4 shadow-[0_20px_50px_-14px_rgba(0,0,0,0.55)]"
      >
        {/* Section 1: Context Window */}
        <div>
          <p className="text-xs font-medium text-muted-foreground">Context Window</p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-[13px] font-medium tabular-nums text-foreground">
              {usedPct}% used
            </span>
            <span className="text-xs tabular-nums text-muted-foreground">
              {formatCompactTokens(usedTokens)} of {formatCompactTokens(safeLimit)} tokens
            </span>
          </div>

          <div
            className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-sf-hover"
            role="progressbar"
            aria-valuenow={usedPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Context window usage"
          >
            <div
              className="h-full bg-foreground/75 transition-[width] duration-300 ease-sf"
              style={{
                width: `${Math.min(100, Math.max(instructionsPct, clampedInstructions > 0 ? 1.5 : 0))}%`,
              }}
            />
            <div
              className={`h-full transition-[width] duration-300 ease-sf ${
                streaming ? "bg-accent" : "bg-foreground/38"
              }`}
              style={{
                width: `${Math.min(100 - instructionsPct, Math.max(conversationPct, clampedConversation > 0 ? 1.2 : 0))}%`,
              }}
            />
          </div>

          <ul className="mt-3 space-y-1.5 text-xs">
            <li className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-foreground/90">
                <span className="size-2 shrink-0 rounded-full bg-foreground/75" aria-hidden />
                <span>Instructions and tools</span>
              </span>
              <span className="font-mono tabular-nums text-foreground/90">
                {formatCompactTokens(clampedInstructions)}
              </span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-foreground/90">
                <span
                  className={`size-2 shrink-0 rounded-full ${
                    streaming ? "bg-accent" : "bg-foreground/38"
                  }`}
                  aria-hidden
                />
                <span>Conversation</span>
              </span>
              <span className="font-mono tabular-nums text-foreground/90">
                {formatCompactTokens(clampedConversation)}
              </span>
            </li>
            <li className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-muted-foreground">
                <span
                  className="size-2 shrink-0 rounded-full border border-muted-foreground/60"
                  aria-hidden
                />
                <span>Free</span>
              </span>
              <span className="font-mono tabular-nums text-muted-foreground">
                {formatCompactTokens(freeTokens)}
              </span>
            </li>
          </ul>
        </div>

        <div className="my-3.5 h-px bg-sf-line" />

        {/* Section 2: Stepfield AI Usage */}
        <div>
          <p className="text-xs font-medium text-muted-foreground">Usage</p>

          <div className="mt-2.5 space-y-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-foreground">AI Credits</span>
                {credits ? (
                  <span className="text-xs text-muted-foreground">
                    {planDisplayName(credits.plan)} plan
                  </span>
                ) : null}
              </div>

              <div className="mt-2 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-muted-foreground">Monthly limit</div>
                    {credits ? (
                      <div className="text-xs text-muted-foreground/75">
                        Resets in {formatTimeUntil(credits.resetsAt)}
                      </div>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className={`text-xs font-medium tabular-nums ${creditsTint}`}>
                      {creditsLeftPct}% left
                    </span>
                    <RingGauge
                      percent={creditsLeftPct}
                      size={15}
                      strokeWidth={2}
                      className={creditsTint}
                    />
                  </div>
                </div>

                {credits ? (
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <span className="text-muted-foreground">Remaining</span>
                      {credits.reserved > 0 ? (
                        <span className="ml-1.5 text-muted-foreground/75">
                          ({credits.reserved} in flight)
                        </span>
                      ) : null}
                    </div>
                    <span className="shrink-0 font-mono tabular-nums text-foreground/90">
                      {credits.remaining.toLocaleString()} / {totalCap.toLocaleString()} cr
                    </span>
                  </div>
                ) : null}
              </div>
            </div>

            <div>
              <div className="text-[13px] font-semibold text-foreground">Processing</div>
              <div className="mt-1.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">
                    {modelSpec.label} mode ({modelSpec.creditMultiplier}×)
                  </span>
                  <span className="font-mono tabular-nums text-foreground/90">
                    ~{modelSpec.reserveCredits} cr / turn
                  </span>
                </div>

                {credits ? (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-muted-foreground">
                      Hourly cap ({credits.requestsThisPeriod} reqs used)
                    </span>
                    <span className="font-mono tabular-nums text-foreground/90">
                      {credits.maxRequestsPerHour}/hr
                    </span>
                  </div>
                ) : null}

                {chatCreditsUsed > 0 ? (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-muted-foreground">This chat</span>
                    <span className="font-mono tabular-nums text-foreground/90">
                      {chatCreditsUsed.toLocaleString()} cr
                    </span>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * ChatGPT-style right-side centered horizontal lines minimap for user prompts.
 * Shows one crisp tick per user prompt; hovering opens a jump list and clicking
 * any line or item smooth-scrolls directly to that prompt.
 */
export function PromptMinimapRail({
  prompts,
  activeId,
  onSelect,
}: {
  prompts: ReadonlyArray<{ id: string; text: string }>;
  activeId: string | null;
  onSelect: (id: string) => void;
}) {
  if (prompts.length === 0) return null;

  return (
    <nav
      aria-label="Conversation prompts"
      className="sf-chat-rail-enter pointer-events-none absolute top-1/2 right-5 z-10 hidden -translate-y-1/2 md:flex lg:right-7"
    >
      <div className="group/rail pointer-events-auto relative flex items-center py-2">
        {/* Hover jump popover positioned seamlessly to the left of the bars */}
        <div className="pointer-events-none absolute top-1/2 right-full -translate-y-1/2 translate-x-1 pr-2 opacity-0 transition-all duration-150 ease-sf group-focus-within/rail:pointer-events-auto group-focus-within/rail:translate-x-0 group-focus-within/rail:opacity-100 group-hover/rail:pointer-events-auto group-hover/rail:translate-x-0 group-hover/rail:opacity-100">
          <div className="max-h-72 w-60 overflow-y-auto rounded-xl border border-sf-line-strong bg-sf-popover p-1.5 shadow-[0_18px_44px_-14px_rgba(0,0,0,0.55)]">
            <ul className="space-y-0.5">
              {prompts.map((item, idx) => {
                const isActive = item.id === activeId;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onSelect(item.id)}
                      className={`flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-sf-hover ${
                        isActive
                          ? "bg-sf-elevated font-medium text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-0.5 shrink-0 rounded-full transition-all ${
                          isActive ? "w-2.5 bg-foreground" : "w-1.5 bg-muted-foreground/45"
                        }`}
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {item.text.replace(/\s+/g, " ").trim() || `Prompt ${idx + 1}`}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

        {/* Stacked right-aligned horizontal lines */}
        <ul className="flex max-h-64 flex-col items-end overflow-y-auto py-1">
          {prompts.map((item, idx) => {
            const isActive = item.id === activeId;
            const snippet = item.text.replace(/\s+/g, " ").trim();
            return (
              <li key={item.id}>
                <button
                  type="button"
                  aria-label={`Jump to prompt ${idx + 1}: ${snippet.slice(0, 60)}`}
                  aria-current={isActive ? "location" : undefined}
                  onClick={() => onSelect(item.id)}
                  className="group/tick flex cursor-pointer items-center justify-end py-1.5 pr-1 pl-3 focus-visible:outline-none"
                >
                  <span
                    className={`block h-0.5 rounded-full transition-all duration-150 ease-sf ${
                      isActive
                        ? "w-4.5 bg-foreground"
                        : "w-2.5 bg-muted-foreground/35 group-hover/tick:w-4 group-hover/tick:bg-foreground/75 group-focus-visible/tick:w-4 group-focus-visible/tick:bg-accent"
                    }`}
                  />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}

/** Subtle scanning accent beam along the top edge while streaming. */
export function StreamingEdgeBeam({ active }: { active: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-x-0 top-0 z-20 h-[1.5px] overflow-hidden transition-opacity duration-300 ${
        active ? "opacity-100" : "opacity-0"
      }`}
    >
      {active ? <div className="sf-stream-edge-beam" /> : null}
    </div>
  );
}

/** Crisp crossfading Copy -> Check icon button (matching reference iconCell swap). */
export function AnimatedCopyButton({
  text,
  label = "Copy",
  showLabel = false,
  className = "",
}: {
  text: string;
  label?: string;
  showLabel?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <button
      type="button"
      aria-label={copied ? "Copied" : label}
      title={copied ? "Copied" : label}
      onClick={handleCopy}
      className={
        showLabel
          ? `inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground ${className}`
          : `flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground ${className}`
      }
    >
      <span className="relative inline-flex size-3.5 shrink-0 items-center justify-center">
        <Copy
          className={`absolute inset-0 size-3.5 transition-all duration-150 ${
            copied ? "scale-75 opacity-0" : "scale-100 opacity-100"
          }`}
          strokeWidth={1.7}
          aria-hidden
        />
        <Check
          className={`absolute inset-0 size-3.5 text-status-ok transition-all duration-150 ${
            copied ? "scale-100 opacity-100" : "scale-75 opacity-0"
          }`}
          strokeWidth={2}
          aria-hidden
        />
      </span>
      {showLabel ? (
        <span
          key={copied ? "copied" : "copy"}
          className={`sf-phase-swap ${copied ? "text-foreground" : ""}`}
        >
          {copied ? "Copied" : "Copy"}
        </span>
      ) : null}
    </button>
  );
}

const TOOL_DISPLAY_META: Record<string, { label: string; icon: typeof Rocket; tint: string }> = {
  list_projects: { label: "List projects", icon: Folder, tint: "text-foreground/85" },
  get_topology: { label: "Inspect service topology", icon: Server, tint: "text-status-ok" },
  list_deployments: { label: "List deployments", icon: Rocket, tint: "text-accent" },
  list_incidents: { label: "Check incidents", icon: AlertTriangle, tint: "text-status-warn" },
  get_endpoint_apm: { label: "Analyze route latency", icon: Activity, tint: "text-foreground/85" },
  search_runtime_logs: { label: "Scan runtime logs", icon: FileText, tint: "text-foreground/85" },
};

function formatToolCall(tool: AiToolCallPart) {
  const args = Object.entries(tool.args ?? {})
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
    .join(", ");
  return `${tool.toolName}(${args})`;
}

export function AgentToolTrace({
  tools,
  notes,
}: {
  tools: readonly AiToolCallPart[];
  notes: readonly string[];
}) {
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});
  return (
    <ol aria-label="Investigation activity" className="space-y-0.5">
      {[...tools, null].flatMap((tool, index) => {
        const note = notes[index]?.trim();
        const progress = note && (
          <li
            key={`note-${index}`}
            className="sf-chat-turn-enter pt-2 pb-1 text-[13px]/5 wrap-anywhere whitespace-pre-wrap text-muted-foreground first:pt-0"
          >
            {note}
          </li>
        );
        if (!tool) return [progress];
        const meta = TOOL_DISPLAY_META[tool.toolName];
        const Icon = meta?.icon ?? Wrench;
        const running = tool.status === "running" || tool.status === "pending";
        const failed = tool.status === "error";
        const open = Boolean(openIds[tool.id]);
        return [
          progress,
          <li key={tool.id} data-state={tool.status} className="sf-chat-turn-enter text-xs">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpenIds((prev) => ({ ...prev, [tool.id]: !open }))}
              className={`group/tool flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors duration-200 hover:bg-sf-hover ${
                running ? "bg-sf-hover" : ""
              }`}
            >
              <span className="flex size-4 shrink-0 items-center justify-center">
                {running ? (
                  <MatrixLoader pattern="wave" size={14} className="text-accent" />
                ) : failed ? (
                  <AlertTriangle className="sf-phase-swap size-3.5 text-status-alert" aria-hidden />
                ) : (
                  <Icon
                    className={`sf-phase-swap size-3.5 ${meta?.tint ?? "text-muted-foreground"}`}
                    strokeWidth={1.75}
                    aria-hidden
                  />
                )}
              </span>
              <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <code className="wrap-anywhere text-foreground">{tool.toolName}()</code>
                <span
                  key={tool.status}
                  className={`sf-phase-swap gap-2 wrap-anywhere tabular-nums ${
                    running ? "text-accent" : failed ? "text-status-alert" : "text-muted-foreground"
                  }`}
                >
                  {running ? "Running" : tool.summary || (failed ? "Failed" : "Complete")}
                  {tool.durationMs !== undefined && (
                    <span className="hidden sm:inline">{(tool.durationMs / 1000).toFixed(2)}s</span>
                  )}
                </span>
              </span>
              <ChevronRight
                className={`size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-sf motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
                aria-hidden
              />
            </button>
            <div className="sf-fold" data-open={open} inert={!open}>
              <div className="sf-fold-inner">
                <div className="mx-2 mb-1 space-y-1 rounded-lg bg-sf-inset px-3 py-2 text-xs/5 wrap-anywhere text-muted-foreground">
                  <div>{meta?.label ?? tool.toolName.replace(/_/g, " ")}</div>
                  <code className="block text-foreground">{formatToolCall(tool)}</code>
                  {tool.inputPreview && <div>{tool.inputPreview}</div>}
                  {running ? (
                    <div>Waiting for results…</div>
                  ) : (
                    tool.outputLines?.map((line, i) => (
                      <code key={i} className="sf-chat-turn-enter block whitespace-pre-wrap">
                        {line}
                      </code>
                    ))
                  )}
                </div>
              </div>
            </div>
          </li>,
        ];
      })}
    </ol>
  );
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  return (
    <div className="sf-chat-turn-enter my-3 overflow-hidden rounded-xl border border-sf-line bg-sf-inset">
      <div className="flex items-center justify-between border-b border-sf-line bg-sf-panel/60 px-3 py-1.5">
        <span className="font-mono text-xs text-muted-foreground">{lang || "text"}</span>
        <AnimatedCopyButton text={code} label="Copy code" showLabel />
      </div>
      <pre className="overflow-x-auto px-3.5 py-3 font-mono text-[12.5px]/relaxed text-foreground/90">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderStreamWords(segment: string, keyPrefix: string, animate: boolean): ReactNode {
  if (!animate) return segment;
  const tokens = segment.match(/\S+\s*|\s+/g);
  if (!tokens) return segment;
  return tokens.map((tok, i) => (
    <span key={`${keyPrefix}-w${i}`} className="sf-stream-word">
      {tok}
    </span>
  ));
}

function renderInline(text: string, animateWords = false): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\((https?:\/\/[^\s)]+|\/[^\s)]+)\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      const plain = text.slice(lastIndex, match.index);
      nodes.push(
        <span key={`text-${key++}`}>{renderStreamWords(plain, `p${key}`, animateWords)}</span>,
      );
    }
    const token = match[0]!;
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={key++}
          className={`rounded-md border border-sf-line bg-sf-elevated px-1.5 py-0.5 font-mono text-[12.5px] text-foreground ${
            animateWords ? "sf-stream-word" : ""
          }`}
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={key++} className="font-semibold text-foreground">
          {renderStreamWords(token.slice(2, -2), `b${key}`, animateWords)}
        </strong>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={key++} className="italic">
          {renderStreamWords(token.slice(1, -1), `i${key}`, animateWords)}
        </em>,
      );
    } else if (token.startsWith("[")) {
      const m = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (m) {
        const external = m[2]!.startsWith("http");
        nodes.push(
          <a
            key={key++}
            href={m[2]}
            target={external ? "_blank" : undefined}
            rel={external ? "noreferrer noopener" : undefined}
            className={`font-medium text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground ${
              animateWords ? "sf-stream-word" : ""
            }`}
          >
            {m[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    const tail = text.slice(lastIndex);
    nodes.push(
      <span key={`text-${key++}`}>{renderStreamWords(tail, `p${key}`, animateWords)}</span>,
    );
  }
  return nodes;
}

function tableCells(line: string) {
  return line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((value) => value.trim().replaceAll("\\|", "|"));
}

function startsTable(lines: string[], index: number) {
  const separator = lines[index + 1];
  return (
    lines[index]?.includes("|") &&
    separator?.includes("|") &&
    tableCells(separator).every((cell) => /^:?-+:?$/.test(cell))
  );
}

function ChatTable({
  headers,
  separators,
  rows,
}: {
  headers: string[];
  separators: string[];
  rows: string[][];
}) {
  const alignments = headers.map((_, index) => {
    const spec = separators[index] ?? "";
    if (spec.endsWith(":")) return spec.startsWith(":") ? "text-center" : "text-right";
    if (spec.startsWith(":")) return "text-left";
    const numeric =
      rows.length > 0 &&
      rows.every((row) => /^[-+]?[$€£]?[\d,.]+(?:\s?(?:%|ms|s|MB|GB))?$/.test(row[index] ?? ""));
    return numeric ? "text-right" : "text-left";
  });

  return (
    <div
      role="region"
      aria-label="Response table"
      tabIndex={0}
      className="sf-chat-turn-enter sf-scroll-edges my-4 max-w-full overflow-x-auto overscroll-x-contain rounded-xl border border-sf-line-strong bg-sf-panel focus-visible:outline-2 focus-visible:outline-accent"
    >
      <table className="w-max min-w-full border-collapse text-[13px]/5 tabular-nums">
        <thead className="border-b border-sf-line-strong bg-sf-elevated text-muted-foreground">
          <tr>
            {headers.map((header, index) => (
              <th
                key={index}
                scope="col"
                className={`px-3.5 py-2.5 text-xs/5 font-medium ${alignments[index]}`}
              >
                <div className="inline-block max-w-[min(18rem,72vw)] wrap-anywhere">
                  {renderInline(header)}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-sf-line">
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="transition-colors hover:bg-sf-hover">
              {headers.map((_, index) => (
                <td
                  key={index}
                  className={`px-3.5 py-2.5 align-top first:font-medium ${alignments[index]}`}
                >
                  <div className="inline-block max-w-[min(18rem,72vw)] wrap-anywhere">
                    {renderInline(row[index] ?? "")}
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Clean, zero-dependency Markdown renderer for Stepfield AI responses.
 * Renders headings, paragraphs, inline code, bold/italic, ordered & unordered
 * lists, blockquotes, Markdown tables, and copyable fenced code blocks.
 * When `isStreaming` is true, newly appended words glide in smoothly with a live cursor.
 */
export const ChatMarkdown = memo(function ChatMarkdown({
  content,
  isStreaming = false,
}: {
  content: string;
  isStreaming?: boolean;
}) {
  const blocks: Array<{ node: ReactNode; supportsCursor?: boolean }> = [];
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    // Fenced code block
    if (line.trimStart().startsWith("```")) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trimStart().startsWith("```")) {
        codeLines.push(lines[i]!);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({
        node: <CodeBlock key={blockKey++} lang={lang} code={codeLines.join("\n")} />,
      });
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const text = headingMatch[2]!;
      const cls =
        level === 1
          ? "mt-4 mb-2 text-[17px]/snug font-semibold tracking-[-0.02em] text-foreground first:mt-0"
          : level === 2
            ? "mt-3.5 mb-1.5 text-[15px]/snug font-semibold tracking-[-0.015em] text-foreground first:mt-0"
            : "mt-3 mb-1 text-[14px]/snug font-semibold tracking-[-0.01em] text-foreground first:mt-0";
      const isLast = i >= lines.length - 1;
      blocks.push({
        node: (
          <div key={blockKey++} className={cls}>
            {renderInline(text, isStreaming)}
            {isStreaming && isLast ? (
              <span className="sf-stream-cursor" aria-hidden="true" />
            ) : null}
          </div>
        ),
        supportsCursor: true,
      });
      i++;
      continue;
    }

    // Blockquote
    if (line.trimStart().startsWith("> ")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trimStart().startsWith("> ")) {
        quoteLines.push(lines[i]!.trimStart().slice(2));
        i++;
      }
      const isLast = i >= lines.length;
      blocks.push({
        node: (
          <blockquote
            key={blockKey++}
            className="my-2.5 border-l-2 border-accent/60 pl-3 text-[13px]/relaxed text-muted-foreground"
          >
            {renderInline(quoteLines.join(" "), isStreaming)}
            {isStreaming && isLast ? (
              <span className="sf-stream-cursor" aria-hidden="true" />
            ) : null}
          </blockquote>
        ),
        supportsCursor: true,
      });
      continue;
    }

    if (startsTable(lines, i)) {
      const headers = tableCells(line);
      const separators = tableCells(lines[i + 1]!);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.includes("|")) {
        rows.push(tableCells(lines[i++]!));
      }
      blocks.push({
        node: <ChatTable key={blockKey++} headers={headers} separators={separators} rows={rows} />,
      });
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i]!)) {
        items.push(lines[i]!.replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      const isLastBlock = i >= lines.length;
      blocks.push({
        node: (
          <ol
            key={blockKey++}
            className="my-2 list-decimal space-y-1.5 pl-5 text-[14px]/relaxed text-foreground/95 marker:text-muted-foreground"
          >
            {items.map((item, idx) => (
              <li key={idx}>
                {renderInline(item, isStreaming)}
                {isStreaming && isLastBlock && idx === items.length - 1 ? (
                  <span className="sf-stream-cursor" aria-hidden="true" />
                ) : null}
              </li>
            ))}
          </ol>
        ),
        supportsCursor: true,
      });
      continue;
    }

    // Unordered list (supports 1 level of indented sub-bullets cleanly)
    if (/^\s*[-*]\s+/.test(line)) {
      const items: Array<{ text: string; indented: boolean }> = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i]!)) {
        const raw = lines[i]!;
        const leadingSpaces = raw.length - raw.trimStart().length;
        items.push({
          text: raw.replace(/^\s*[-*]\s+/, ""),
          indented: leadingSpaces >= 2,
        });
        i++;
      }
      const isLastBlock = i >= lines.length;
      blocks.push({
        node: (
          <ul key={blockKey++} className="my-2 space-y-1 text-[14px]/relaxed text-foreground/95">
            {items.map((item, idx) => (
              <li
                key={idx}
                className={`flex items-start gap-2 ${
                  item.indented ? "pl-5 text-[13.5px] text-muted-foreground" : "pl-1"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`mt-2.25 size-1 shrink-0 rounded-full ${
                    item.indented ? "bg-muted-foreground/60" : "bg-foreground/55"
                  }`}
                />
                <span className="min-w-0 flex-1">
                  {renderInline(item.text, isStreaming)}
                  {isStreaming && isLastBlock && idx === items.length - 1 ? (
                    <span className="sf-stream-cursor" aria-hidden="true" />
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ),
        supportsCursor: true,
      });
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() &&
      !lines[i]!.trimStart().startsWith("```") &&
      !lines[i]!.trimStart().startsWith("> ") &&
      !startsTable(lines, i) &&
      !/^#{1,3}\s+/.test(lines[i]!) &&
      !/^\s*[-*]\s+/.test(lines[i]!) &&
      !/^\s*\d+\.\s+/.test(lines[i]!)
    ) {
      paraLines.push(lines[i]!);
      i++;
    }
    const isLastBlock = i >= lines.length;
    blocks.push({
      node: (
        <p key={blockKey++} className="my-2 text-[14px]/relaxed text-foreground/95 first:mt-0">
          {renderInline(paraLines.join(" "), isStreaming)}
          {isStreaming && isLastBlock ? (
            <span className="sf-stream-cursor" aria-hidden="true" />
          ) : null}
        </p>
      ),
      supportsCursor: true,
    });
  }

  return <div className="min-w-0">{blocks.map((b) => b.node)}</div>;
});
