"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { GitBranch } from "@stepfield/icons/GitBranch";
import { Workflow } from "@stepfield/icons/Workflow";
import ArrowRight from "reicon-react/icons/ArrowRight";
import Bell from "reicon-react/icons/Bell";
import Check from "reicon-react/icons/Check";
import Lock from "reicon-react/icons/Lock";
import Radio from "reicon-react/icons/Radio";
import Server from "reicon-react/icons/Server";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import { BurnHeading } from "./burn-heading";
import { ClosingCtaSection } from "./closing-cta-section";
import { LightField } from "./light-field";
import { OrganicMist } from "./organic-mist";
import { BrandMark, type BrandMarkId } from "./provider-marks";
import { CONSOLE_SIGN_UP_URL } from "@/lib/urls";
import { Reveal } from "./reveal";

const SPRING = { type: "spring" as const, stiffness: 460, damping: 38 };

/* -------------------------------------------------------------------------- */
/*  Bento Tile 1: Interactive Multi-Provider Topology Mini-Board              */
/* -------------------------------------------------------------------------- */

type MiniNodeId = "web" | "api" | "db";

const MINI_NODES: Record<
  MiniNodeId,
  {
    id: MiniNodeId;
    label: string;
    host: string;
    mark: BrandMarkId;
    status: string;
    statusTone: "ok" | "alert";
    detail: string;
  }
> = {
  web: {
    id: "web",
    label: "web-app",
    host: "Vercel",
    mark: "vercel",
    status: "Online",
    statusTone: "ok",
    detail: "main@9c4a12f · edge p95 142ms · 0 failed builds",
  },
  api: {
    id: "api",
    label: "core-api",
    host: "Railway",
    mark: "railway",
    status: "502 Spike",
    statusTone: "alert",
    detail: "PR #418 changed pool_max 64 → 40 · 18 webhook 502s",
  },
  db: {
    id: "db",
    label: "postgres-db",
    host: "Supabase",
    mark: "supabase",
    status: "Pool 96%",
    statusTone: "ok",
    detail: "pg-pool 38/40 slots active · replica lag 12ms",
  },
};

function TopologyBentoStage() {
  const [active, setActive] = useState<MiniNodeId>("api");
  const node = MINI_NODES[active];

  return (
    <div className="sf-board-dots relative isolate flex min-h-68 flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-white/12 p-4 sm:h-72 sm:gap-0 sm:p-5">
      <div className="relative flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-2 font-mono">
          <span className="size-2 rounded-full bg-accent" aria-hidden="true" />
          acme-prod · sample topology
        </span>
        <span className="rounded-full bg-white/8 px-2.5 py-0.5 text-xs text-foreground/80">
          4 clouds
        </span>
      </div>

      {/* Clean horizontal SVG flow matching actual architecture: web → api → redis/inngest → db */}
      <div className="relative my-auto flex flex-col gap-3">
        <svg
          aria-hidden="true"
          viewBox="0 0 560 116"
          className="pointer-events-none absolute inset-0 size-full"
          preserveAspectRatio="none"
        >
          <path
            d="M 148 34 L 210 34"
            fill="none"
            stroke="rgba(246,245,242,0.22)"
            strokeWidth="1.5"
          />
          <path
            d="M 352 34 L 414 34"
            fill="none"
            stroke="rgba(255,125,66,0.75)"
            strokeWidth="1.6"
            className="animate-dash-flow"
          />
          <path
            d="M 280 56 L 280 86 L 222 86"
            fill="none"
            stroke="rgba(246,245,242,0.18)"
            strokeWidth="1.4"
          />
          <path
            d="M 280 56 L 280 86 L 338 86"
            fill="none"
            stroke="rgba(246,245,242,0.18)"
            strokeWidth="1.4"
          />
        </svg>

        <div className="relative z-10 grid grid-cols-3 gap-2 sm:gap-4">
          {(["web", "api", "db"] as const).map((id) => {
            const item = MINI_NODES[id];
            const selected = active === id;
            const alert = item.statusTone === "alert";
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActive(id)}
                className={`group flex cursor-pointer flex-col items-start rounded-xl px-2.5 py-2.5 text-left transition-[background-color,box-shadow,border-color] duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:px-3.5 ${
                  selected
                    ? alert
                      ? "bg-[#221611] shadow-[0_0_0_1px_rgba(255,125,66,0.65)]"
                      : "bg-[#1a1d22] shadow-[0_0_0_1px_rgba(246,245,242,0.45)]"
                    : "bg-[#121316]/95 shadow-[0_0_0_1px_rgba(255,255,255,0.1)] hover:bg-[#191b20]"
                }`}
              >
                <span className="flex w-full items-center justify-between gap-1.5">
                  <BrandMark
                    id={item.mark}
                    className="size-3.5 shrink-0 text-foreground"
                  />
                  <span
                    className={`size-2 shrink-0 rounded-full sm:hidden ${
                      alert ? "bg-accent" : "bg-status-ok"
                    }`}
                    aria-hidden="true"
                  />
                  <span
                    className={`hidden truncate font-mono text-xs sm:inline ${
                      alert ? "text-accent-ink" : "text-status-ok"
                    }`}
                  >
                    {item.status}
                  </span>
                </span>
                <span className="mt-2 truncate font-mono text-xs/tight font-medium text-foreground">
                  {item.label}
                </span>
                <span className="mt-0.5 truncate text-xs/tight text-muted-foreground">
                  {item.host}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative z-10 mx-auto flex flex-wrap items-center justify-center gap-2 sm:gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#121316]/95 px-3 py-1 text-xs text-foreground/85 shadow-[0_0_0_1px_rgba(255,255,255,0.1)]">
            <BrandMark id="upstash" className="size-3.5 text-[#00e9a3]" />
            <span>Upstash Redis</span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#121316]/95 px-3 py-1 text-xs text-foreground/85 shadow-[0_0_0_1px_rgba(255,255,255,0.1)]">
            <BrandMark id="inngest" className="size-3.5 text-foreground" />
            <span>Inngest workers</span>
          </span>
        </div>
      </div>

      <div className="relative flex items-center justify-between gap-3 border-t border-white/8 pt-2.5 font-mono text-xs">
        <span className="truncate text-foreground/90">{node.detail}</span>
        <span className="shrink-0 text-muted-foreground">tap node</span>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Bento Tile 2: Always-On Log Sentinel Stream                               */
/* -------------------------------------------------------------------------- */

const SENTINEL_LOGS = [
  { time: "14:18:19", msg: "boot · pool_max=40 loaded", tone: "muted" },
  { time: "14:21:03", msg: "pg-pool timeout (40/40 busy)", tone: "warn" },
  { time: "14:21:09", msg: "POST /webhooks/stripe → 502", tone: "alert" },
] as const;

function SentinelBentoStage() {
  return (
    <div className="relative isolate flex min-h-68 flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-white/12 p-4 sm:h-72 sm:gap-0 sm:p-5">
      <OrganicMist palette="cobalt-steel" metallic grain={0.07} seed={2.1} />

      <div className="relative z-10 flex items-center justify-between gap-2 text-xs text-white/90">
        <span className="inline-flex items-center gap-2 font-mono">
          <Radio className="size-3.5 text-white" strokeWidth={1.8} aria-hidden="true" />
          live logs · SSE tail
        </span>
        <span className="rounded-full bg-black/50 px-2.5 py-0.5 font-mono text-xs text-white/90 backdrop-blur-sm">
          Read-only
        </span>
      </div>

      <div className="relative z-10 mt-auto rounded-xl bg-[#0c0e12]/92 p-3.5 font-mono text-xs/5 backdrop-blur-md">
        <ul className="space-y-1.5">
          {SENTINEL_LOGS.map((log) => (
            <li key={log.time} className="flex items-baseline gap-2.5">
              <span className="shrink-0 text-muted-foreground tabular-nums">
                {log.time}
              </span>
              <span
                className={`truncate ${
                  log.tone === "alert"
                    ? "text-accent-ink"
                    : log.tone === "warn"
                      ? "text-status-warn"
                      : "text-foreground/70"
                }`}
              >
                {log.msg}
              </span>
            </li>
          ))}
        </ul>

        <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/8 pt-2.5">
          <span className="truncate text-foreground/95">
            Root cause: <span className="text-accent-ink">PR #418</span>
          </span>
          <span className="shrink-0 text-muted-foreground">sample</span>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Bento Tile 3: Remote MCP Agent Matrix                                     */
/* -------------------------------------------------------------------------- */

const MCP_AGENTS: {
  id: BrandMarkId;
  name: string;
  scope: string;
  mode: string;
}[] = [
  {
    id: "claude",
    name: "Claude Code",
    scope: "topology · logs · traces",
    mode: "Read-only",
  },
  {
    id: "codex",
    name: "OpenAI Codex",
    scope: "deploys · analytics · spend",
    mode: "Read-only",
  },
  {
    id: "cursor",
    name: "Cursor",
    scope: "live production telemetry",
    mode: "Read-only",
  },
];

function McpBentoStage() {
  return (
    <div className="relative isolate flex min-h-64 flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-white/12 p-4 sm:h-68 sm:gap-0 sm:p-5">
      <OrganicMist palette="steel-teal" metallic grain={0.07} seed={3.4} />

      <div className="relative z-10 flex items-center justify-between gap-2 text-xs text-white/90">
        <span className="font-mono">api.stepfield.dev/mcp</span>
        <Lock className="size-3.5 text-white/85" strokeWidth={1.75} aria-hidden="true" />
      </div>

      <ul className="relative z-10 divide-y divide-white/8 rounded-xl bg-[#0c0e11]/92 px-3.5 backdrop-blur-md">
        {MCP_AGENTS.map((agent) => (
          <li
            key={agent.id}
            className="flex items-center justify-between gap-3 py-3 text-xs"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-white/8 text-foreground">
                <BrandMark id={agent.id} className="size-3.5" />
              </span>
              <div className="min-w-0">
                <p className="truncate font-medium text-foreground">{agent.name}</p>
                <p className="truncate font-mono text-muted-foreground text-xs/tight">
                  {agent.scope}
                </p>
              </div>
            </div>
            <span className="shrink-0 rounded-full bg-white/8 px-2.5 py-1 text-xs font-medium text-foreground/90">
              {agent.mode}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Bento Tile 4: Readiness Gates & Multi-Provider Spend Bars                 */
/* -------------------------------------------------------------------------- */

const READINESS_GATES = [
  { label: "Cloudflare DNS & TLS", detail: "DNS-only read · valid", ok: true },
  { label: "Read-only OAuth scopes", detail: "0 write grants", ok: true },
  { label: "Env secrets excluded", detail: "Never requested", ok: true },
];

const SPEND_BARS = [
  { name: "Railway", mark: "railway" as const, amount: "$780", pct: 86 },
  { name: "Supabase", mark: "supabase" as const, amount: "$520", pct: 62 },
  { name: "Vercel", mark: "vercel" as const, amount: "$390", pct: 46 },
  { name: "Upstash", mark: "upstash" as const, amount: "$150", pct: 22 },
];

function ReadinessSpendStage() {
  return (
    <div className="relative isolate flex min-h-64 flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-white/12 p-4 sm:h-68 sm:gap-0 sm:p-5">
      <OrganicMist palette="champagne-bronze" metallic grain={0.07} seed={4.2} />

      <div className="relative z-10 flex items-center justify-between gap-2 text-xs text-white/90">
        <span className="font-mono">analytics &amp; health · sample forecast</span>
        <span className="rounded-full bg-black/50 px-2.5 py-0.5 font-mono text-xs text-white/95 backdrop-blur-sm tabular-nums">
          $1,840/mo
        </span>
      </div>

      <div className="relative z-10 grid gap-3 rounded-xl bg-[#0f0e0c]/92 p-4 backdrop-blur-md sm:grid-cols-2 sm:gap-5">
        <ul className="flex flex-col justify-center divide-y divide-white/8 text-xs">
          {READINESS_GATES.map((gate) => (
            <li
              key={gate.label}
              className="flex items-start justify-between gap-2 py-2 first:pt-0 last:pb-0"
            >
              <div className="min-w-0">
                <p className="truncate font-medium text-foreground">{gate.label}</p>
                <p className="truncate font-mono text-muted-foreground text-xs/tight">
                  {gate.detail}
                </p>
              </div>
              <Check
                className="mt-0.5 size-3.5 shrink-0 text-status-ok"
                strokeWidth={2}
                aria-hidden="true"
              />
            </li>
          ))}
        </ul>

        <div className="flex flex-col justify-center gap-2.5 sm:border-l sm:border-white/8 sm:pl-5">
          {SPEND_BARS.map((bar) => (
            <div key={bar.name} className="space-y-1 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-foreground/90">
                  <BrandMark id={bar.mark} className="size-3 shrink-0" />
                  <span>{bar.name}</span>
                </span>
                <span className="font-mono text-muted-foreground tabular-nums">
                  {bar.amount}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-white/8">
                <div
                  className="h-full rounded-full bg-linear-to-r from-[#d4a36a] to-[#ff7d42]"
                  style={{ width: `${bar.pct}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  New Section: Interactive Release-to-Recovery Signal Trace                 */
/* -------------------------------------------------------------------------- */

interface TraceStep {
  id: "detect" | "correlate" | "inspect" | "verify";
  label: string;
  surface: string;
  heading: string;
  description: string;
  payload: string[];
}

const TRACE_STEPS: TraceStep[] = [
  {
    id: "detect",
    label: "Sync",
    surface: "Read-Only Telemetry Sync",
    heading: "Anomaly spotted across every connected cloud",
    description:
      "Deploy status, runtime logs, traffic, errors, and queue depths sync continuously with strictly read-only scopes—never touching live services.",
    payload: [
      `event:     "http.502_spike"`,
      `service:   "core-api (Railway)"`,
      `window:    "18 errors / 90s"`,
      `endpoint:  "POST /webhooks/stripe"`,
      `access:    "read-only · 0 writes"`,
    ],
  },
  {
    id: "correlate",
    label: "Correlate",
    surface: "Release Graph & Insights",
    heading: "Tied straight back to the deployment SHA and bottleneck",
    description:
      "Instead of jumping between six provider dashboards, Stepfield links the spike against recent GitHub deployments, live logs, and database pool saturation.",
    payload: [
      `commit:    "9c4a12f (PR #418)"`,
      `deploy:    "core-api@dpl_9c4a12f"`,
      `upstream:  "web-app (Vercel)"`,
      `storage:   "postgres-db (Supabase · 96%)"`,
      `queue:     "inngest-worker (3 retrying)"`,
    ],
  },
  {
    id: "inspect",
    label: "Inspect via MCP",
    surface: "Read-Only Remote MCP",
    heading: "Coding agents read live context with zero admin keys",
    description:
      "Claude Code, Codex, or Cursor queries topology, redacted logs, analytics, and release traces over api.stepfield.dev/mcp so you fix the bug locally in seconds.",
    payload: [
      `agent:     "claude-code"`,
      `tool:      "stepfield_release_trace"`,
      `target:    "core-api@dpl_9c4a12f"`,
      `logs:      "42 redacted lines returned"`,
      `writes:    "disabled (read-only MCP)"`,
    ],
  },
  {
    id: "verify",
    label: "Verify",
    surface: "Analytics & Audit Trail",
    heading: "Watch the fix recover in one unified timeline",
    description:
      "Push your fix through your normal CI/CD flow. Stepfield immediately confirms healthy deploys, recovering traffic, and records every read in audit.audit_events.",
    payload: [
      `status:    "healthy · 0 errors / 5m"`,
      `traffic:   "PostHog & GA4 recovered"`,
      `dns_tls:   "Cloudflare DNS valid"`,
      `audit_id:  "aud_2026_12_418 (sample)"`,
      `env_reads: "0 (never requested)"`,
    ],
  },
];

/* -------------------------------------------------------------------------- */
/*  New Section: Strictly Read-Only Across Every Environment                  */
/* -------------------------------------------------------------------------- */

type EnvId = "dev" | "preview" | "prod";

const ENV_TABS: { id: EnvId; label: string; summary: string }[] = [
  {
    id: "dev",
    label: "Development",
    summary: "Read-only topology, deploys, and logs across local and dev branches.",
  },
  {
    id: "preview",
    label: "Preview",
    summary: "Inspect PR preview deploys, build logs, and DNS checks without granting write access.",
  },
  {
    id: "prod",
    label: "Production",
    summary: "100% read-only analytical base—zero writes, zero env-var reads, full audit trail.",
  },
];

const ENV_POLICIES: {
  action: string;
  values: Record<EnvId, { label: string; tone: "ok" | "warn" | "gate" | "muted" }>;
}[] = [
  {
    action: "Read runtime logs, deploy status & commit SHAs",
    values: {
      dev: { label: "Read-only", tone: "ok" },
      preview: { label: "Read-only", tone: "ok" },
      prod: { label: "Read-only", tone: "ok" },
    },
  },
  {
    action: "Inspect Cloudflare DNS-only records & TLS expiry",
    values: {
      dev: { label: "Read-only", tone: "ok" },
      preview: { label: "Read-only", tone: "ok" },
      prod: { label: "Read-only", tone: "ok" },
    },
  },
  {
    action: "Query topology, analytics & spend via Remote MCP",
    values: {
      dev: { label: "Read-only", tone: "ok" },
      preview: { label: "Read-only", tone: "ok" },
      prod: { label: "Read-only", tone: "ok" },
    },
  },
  {
    action: "Read environment variables or runtime secrets",
    values: {
      dev: { label: "Never requested", tone: "muted" },
      preview: { label: "Never requested", tone: "muted" },
      prod: { label: "Never requested", tone: "muted" },
    },
  },
  {
    action: "Deploy, restart, delete, or edit DNS / databases",
    values: {
      dev: { label: "Disabled", tone: "gate" },
      preview: { label: "Disabled", tone: "gate" },
      prod: { label: "Disabled", tone: "gate" },
    },
  },
];

/* -------------------------------------------------------------------------- */
/*  Section: Operating Boundaries & Principles                                */
/* -------------------------------------------------------------------------- */

const BOUNDARIES = [
  {
    title: "Read continuously",
    dot: "bg-status-ok",
    body: "Zero-risk analytical visibility into everything running live right now.",
    items: [
      "Deploys, build status & commit SHAs",
      "Redacted runtime logs, 5xx spikes & queue depths",
      "Cloudflare DNS-only records & TLS expiry",
      "Traffic, errors, uptime, email & cloud spend",
    ],
  },
  {
    title: "Never read",
    dot: "bg-status-warn",
    body: "Sensitive runtime configuration and source code stay out of reach.",
    items: [
      "Environment variables & runtime secrets",
      "GitHub repository source contents",
      "Customer database rows & SQL contents",
      "Cloudflare Workers, R2, or billing admin",
    ],
  },
  {
    title: "Never modified",
    dot: "bg-accent",
    body: "Clear ownership boundaries—zero write surface across every account.",
    items: [
      "Live deployments, rollouts & container state",
      "DNS records, databases & Redis caches",
      "GitHub branches, commits & pull requests",
      "Instant connector revocation anytime",
    ],
  },
];

const PRINCIPLES = [
  {
    title: "Zero migration",
    body: "Stepfield sits above your existing accounts. Keep Vercel, Render, Railway, Fly.io, Supabase, Neon, and Cloudflare DNS right where they run.",
    icon: Server,
  },
  {
    title: "Correlate everything",
    body: "Every error spike, traffic dip, and spend jump is joined with your project topology, live logs, and exact deployment SHA.",
    icon: GitBranch,
  },
  {
    title: "Strictly read-only",
    body: "No write tokens, no env-var reads, and no destructive MCP tools. Connect production safely in minutes.",
    icon: ShieldCheck,
  },
  {
    title: "One immutable record",
    body: "Every provider sync, board mapping, and Remote MCP query lands in one append-only audit timeline.",
    icon: Workflow,
  },
];

export function PlatformView() {
  const reducedMotion = Boolean(useReducedMotion());
  const traceTabId = useId();
  const envTabId = useId();
  const [traceIdx, setTraceIdx] = useState(0);
  const [envId, setEnvId] = useState<EnvId>("prod");

  const activeTrace = TRACE_STEPS[traceIdx];
  const activeEnv = ENV_TABS.find((e) => e.id === envId) ?? ENV_TABS[2];

  return (
    <>
      {/* Hero */}
      <section aria-labelledby="platform-hero-title" className="px-2 pt-2 sm:px-3 sm:pt-3">
        <div className="relative isolate mx-auto max-w-[1800px] overflow-hidden rounded-[28px] sm:rounded-[36px] lg:rounded-[40px]">
          <LightField
            className="[--field-ceiling:320px] sm:[--field-ceiling:380px] lg:[--field-ceiling:420px]"
            reach={0.62}
            seed={1.4}
          />

          <div className="relative mx-auto flex max-w-205 flex-col items-center px-5 pt-32 pb-20 text-center sm:pt-40 sm:pb-24 lg:pt-44 lg:pb-28">
            <h1
              id="platform-hero-title"
              className="text-[clamp(2.4rem,5vw,4rem)] leading-[1.04] font-medium tracking-[-0.038em] text-balance text-foreground"
            >
              <BurnHeading
                trigger="load"
                delayMs={80}
                text="One operating layer for live software production"
              />
            </h1>

            <p className="mt-5 max-w-150 animate-appear text-[16px] leading-[1.55] text-pretty text-foreground/75 [animation-delay:150ms] sm:text-[18px]">
              Stepfield brings together your multi-provider topology, live redacted log
              streams, combined and project-wise analytics, and read-only Remote MCP
              context in one system.
            </p>

            <div className="mt-8 flex animate-appear flex-wrap items-center justify-center gap-2 [animation-delay:220ms] sm:gap-3">
              <a
                href={CONSOLE_SIGN_UP_URL}
                className="group inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#f6f5f2] px-3.5 text-[13px]/none font-medium whitespace-nowrap text-[#0a0a09] transition-[background-color,transform] duration-200 hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-[0.98] sm:h-12 sm:gap-2 sm:px-6 sm:text-[15px]/none"
              >
                <span className="sm:hidden">Connect stack</span>
                <span className="hidden sm:inline">Connect your stack</span>
                <ArrowRight
                  className="size-3.5 transition-transform duration-300 group-hover:translate-x-0.5 sm:size-4"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              </a>
              <Link
                href="/mcp"
                className="inline-flex h-10 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/40 px-3.5 text-[13px]/none font-medium whitespace-nowrap text-foreground backdrop-blur-md transition-[background-color,border-color,transform] duration-200 hover:border-white/25 hover:bg-black/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-[0.98] sm:h-12 sm:px-6 sm:text-[15px]/none"
              >
                Explore Remote MCP
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Section 1: Asymmetric Editorial Bento */}
      <section aria-labelledby="surfaces-title" className="py-14 sm:py-20 lg:py-24">
        <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <h2
              id="surfaces-title"
              className="max-w-135 text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
            >
              <BurnHeading text="How the Stepfield platform is organized" />
            </h2>
            <Reveal delay={0.05}>
              <p className="max-w-105 text-[15px] leading-[1.6] text-pretty text-muted-foreground sm:text-[17px]">
                Four connected surfaces sharing one live release graph and one permission
                boundary—with zero hosting migration.
              </p>
            </Reveal>
          </div>

          <div className="mt-10 grid gap-3 sm:mt-12 lg:grid-cols-12">
            {/* Tile 1 (7 cols): Interactive Live Infra Board */}
            <Reveal className="lg:col-span-7">
              <article className="flex h-full flex-col justify-between gap-6 rounded-3xl border border-white/10 bg-[#121316] p-4 sm:p-5">
                <TopologyBentoStage />
                <div className="flex flex-col gap-4 px-1 pb-1 sm:flex-row sm:items-end sm:justify-between">
                  <div className="max-w-115">
                    <h3 className="text-xl/snug font-medium tracking-[-0.02em] text-foreground">
                      Live Infra Board
                    </h3>
                    <p className="mt-1.5 text-[15px] leading-[1.55] text-pretty text-muted-foreground">
                      Every frontend, API, cache, queue, and database across separate
                      cloud accounts drawn on one live topology canvas.
                    </p>
                  </div>
                  <Link
                    href="/#hero-section"
                    className="group inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground"
                  >
                    Try board
                    <ArrowRight
                      className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </Link>
                </div>
              </article>
            </Reveal>

            {/* Tile 2 (5 cols): Always-On Log Sentinel */}
            <Reveal delay={0.05} className="lg:col-span-5">
              <article className="flex h-full flex-col justify-between gap-6 rounded-3xl border border-white/10 bg-[#121316] p-4 sm:p-5">
                <SentinelBentoStage />
                <div className="px-1 pb-1">
                  <h3 className="text-xl/snug font-medium tracking-[-0.02em] text-foreground">
                    Live Log Streams
                  </h3>
                  <p className="mt-1.5 text-[15px] leading-[1.55] text-pretty text-muted-foreground">
                    Stream redacted build and runtime logs from every mapped service and
                    pin spikes straight back to the deployment SHA.
                  </p>
                </div>
              </article>
            </Reveal>

            {/* Tile 3 (5 cols): Remote MCP Control Layer */}
            <Reveal delay={0.06} className="lg:col-span-5">
              <article className="flex h-full flex-col justify-between gap-6 rounded-3xl border border-white/10 bg-[#121316] p-4 sm:p-5">
                <McpBentoStage />
                <div className="flex flex-col gap-3 px-1 pb-1 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h3 className="text-xl/snug font-medium tracking-[-0.02em] text-foreground">
                      Read-Only Remote MCP
                    </h3>
                    <p className="mt-1.5 text-[15px] leading-[1.55] text-pretty text-muted-foreground">
                      One OAuth 2.1 endpoint giving Claude Code, Codex, and Cursor live
                      production context with zero write permissions.
                    </p>
                  </div>
                  <Link
                    href="/mcp"
                    className="group inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground"
                  >
                    MCP docs
                    <ArrowRight
                      className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </Link>
                </div>
              </article>
            </Reveal>

            {/* Tile 4 (7 cols): Readiness, Rollbacks & Spend */}
            <Reveal delay={0.08} className="lg:col-span-7">
              <article className="flex h-full flex-col justify-between gap-6 rounded-3xl border border-white/10 bg-[#121316] p-4 sm:p-5">
                <ReadinessSpendStage />
                <div className="flex flex-col gap-4 px-1 pb-1 sm:flex-row sm:items-end sm:justify-between">
                  <div className="max-w-120">
                    <h3 className="text-xl/snug font-medium tracking-[-0.02em] text-foreground">
                      Analytics, DNS &amp; Spend
                    </h3>
                    <p className="mt-1.5 text-[15px] leading-[1.55] text-pretty text-muted-foreground">
                      Verify Cloudflare DNS-only records and TLS health while tracking
                      combined or per-project traffic, errors, and cloud spend.
                    </p>
                  </div>
                  <Link
                    href="/pricing"
                    className="group inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground"
                  >
                    View plans
                    <ArrowRight
                      className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </Link>
                </div>
              </article>
            </Reveal>
          </div>
        </div>
      </section>

      {/* Section 2: Interactive Signal Trace */}
      <section aria-labelledby="trace-title" className="py-14 sm:py-20 lg:py-24">
        <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <h2
              id="trace-title"
              className="max-w-135 text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
            >
              <BurnHeading text="One incident flowing across every surface" />
            </h2>

            <div
              role="tablist"
              aria-label="Incident trace step"
              className="inline-flex w-fit max-w-full overflow-x-auto rounded-full border border-white/10 bg-muted p-1 sf-no-scrollbar"
            >
              {TRACE_STEPS.map((step, idx) => {
                const selected = idx === traceIdx;
                return (
                  <button
                    key={step.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setTraceIdx(idx)}
                    className="relative flex h-9 shrink-0 cursor-pointer items-center rounded-full px-4 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-selected:text-foreground"
                  >
                    {selected ? (
                      <motion.span
                        layoutId={traceTabId}
                        transition={reducedMotion ? { duration: 0 } : SPRING}
                        className="absolute inset-0 rounded-full border border-white/10 bg-card"
                      />
                    ) : null}
                    <span className="relative">{step.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-8 overflow-hidden rounded-3xl border border-white/10 bg-[#111215]">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={activeTrace.id}
                role="tabpanel"
                initial={reducedMotion ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="grid min-h-72 lg:h-76 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
              >
                <div className="flex flex-col justify-between p-6 sm:p-9 lg:p-11">
                  <div>
                    <span className="inline-flex rounded-full bg-white/8 px-3 py-1 text-xs font-medium text-foreground/85">
                      {activeTrace.surface}
                    </span>
                    <h3 className="mt-5 text-[24px] leading-[1.16] font-medium tracking-tight text-balance text-foreground">
                      {activeTrace.heading}
                    </h3>
                    <p className="mt-3 max-w-115 text-[15px] leading-[1.6] text-pretty text-muted-foreground">
                      {activeTrace.description}
                    </p>
                  </div>
                  <p className="mt-6 text-xs text-muted-foreground">
                    Step {traceIdx + 1} of {TRACE_STEPS.length} · sample event (acme-prod)
                  </p>
                </div>

                <div className="flex items-center border-t border-white/8 bg-[#0b0c0e] p-6 sm:p-9 lg:border-t-0 lg:border-l lg:p-11">
                  <pre className="w-full overflow-x-auto font-mono text-xs/7 text-foreground/90 sm:text-[13px]/7">
                    <code>{activeTrace.payload.join("\n")}</code>
                  </pre>
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </section>

      {/* Section 3: Graduated Autonomy Per Environment */}
      <section aria-labelledby="environments-title" className="py-14 sm:py-20 lg:py-24">
        <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h2
                id="environments-title"
                className="max-w-135 text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
              >
                <BurnHeading text="Zero writes across every environment" />
              </h2>
              <p className="mt-3 max-w-115 text-[15px] leading-[1.6] text-muted-foreground sm:text-[17px]">
                {activeEnv.summary}
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Environment policy"
              className="inline-flex w-fit max-w-full overflow-x-auto rounded-full border border-white/10 bg-muted p-1 sf-no-scrollbar"
            >
              {ENV_TABS.map((tab) => {
                const selected = tab.id === envId;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setEnvId(tab.id)}
                    className="relative flex h-9 shrink-0 cursor-pointer items-center rounded-full px-4 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-selected:text-foreground"
                  >
                    {selected ? (
                      <motion.span
                        layoutId={envTabId}
                        transition={reducedMotion ? { duration: 0 } : SPRING}
                        className="absolute inset-0 rounded-full border border-white/10 bg-card"
                      />
                    ) : null}
                    <span className="relative">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <ul className="mt-10 divide-y divide-white/8 border-y border-white/10">
            {ENV_POLICIES.map((row) => {
              const cell = row.values[envId];
              return (
                <li
                  key={row.action}
                  className="flex flex-col justify-between gap-2 py-4 sm:flex-row sm:items-center sm:gap-6 sm:py-4.5"
                >
                  <span className="text-[15px] text-foreground/90">{row.action}</span>
                  <span
                    className={`inline-flex w-fit shrink-0 items-center gap-2 rounded-full px-3 py-1 text-xs font-medium ${
                      cell.tone === "ok"
                        ? "bg-status-ok/12 text-status-ok"
                        : cell.tone === "warn"
                          ? "bg-status-warn/12 text-status-warn"
                          : cell.tone === "gate"
                            ? "bg-accent/14 text-accent-ink"
                            : "bg-white/6 text-muted-foreground"
                    }`}
                  >
                    {cell.label}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {/* Section 4: Open-hairline Operating Boundaries */}
      <section aria-labelledby="boundaries-title" className="py-14 sm:py-20 lg:py-24">
        <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <h2
              id="boundaries-title"
              className="max-w-135 text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
            >
              <BurnHeading text="What Stepfield reads—and what stays yours" />
            </h2>
            <Reveal delay={0.05}>
              <p className="max-w-105 text-[15px] leading-[1.6] text-pretty text-muted-foreground sm:text-[17px]">
                Least-privilege defaults across every connector, with Cloudflare scoped
                strictly to DNS management.
              </p>
            </Reveal>
          </div>

          <div className="mt-10 grid gap-8 md:mt-12 md:grid-cols-3 md:gap-10">
            {BOUNDARIES.map((col, idx) => (
              <Reveal key={col.title} delay={idx * 0.05}>
                <div className="border-t border-white/14 pt-6">
                  <div className="flex items-center gap-2.5">
                    <span className={`size-2 rounded-full ${col.dot}`} aria-hidden="true" />
                    <h3 className="text-[19px] font-medium tracking-[-0.02em] text-foreground">
                      {col.title}
                    </h3>
                  </div>
                  <p className="mt-2.5 text-[15px] leading-[1.55] text-muted-foreground">
                    {col.body}
                  </p>
                  <ul className="mt-5 space-y-2.5 text-sm text-foreground/85">
                    {col.items.map((item) => (
                      <li key={item} className="flex items-start gap-2.5">
                        <Check
                          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                          strokeWidth={1.7}
                          aria-hidden="true"
                        />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Section 5: Architectural Principles (bare editorial columns, no boxed cards) */}
      <section aria-labelledby="principles-title" className="py-14 sm:py-20 lg:py-24">
        <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <h2
              id="principles-title"
              className="max-w-135 text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
            >
              <BurnHeading text="Built for clear visibility without write risk" />
            </h2>
            <Reveal delay={0.05}>
              <p className="max-w-105 text-[15px] leading-[1.6] text-pretty text-muted-foreground sm:text-[17px]">
                Every surface follows the same four operational guarantees from day one.
              </p>
            </Reveal>
          </div>

          <div className="mt-10 grid gap-8 sm:mt-12 sm:grid-cols-2 lg:grid-cols-4 lg:gap-6">
            {PRINCIPLES.map((item, idx) => {
              const Icon = item.icon;
              return (
                <Reveal key={item.title} delay={idx * 0.04}>
                  <div className="flex h-full flex-col border-t border-white/12 pt-6">
                    <Icon
                      className="size-4.5 text-accent"
                      strokeWidth={1.65}
                      aria-hidden="true"
                    />
                    <h3 className="mt-4 text-[17px] font-medium tracking-[-0.015em] text-foreground">
                      {item.title}
                    </h3>
                    <p className="mt-2 text-pretty text-muted-foreground text-sm/relaxed">
                      {item.body}
                    </p>
                  </div>
                </Reveal>
              );
            })}
          </div>

          <div className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-white/10 pt-6">
            <div className="flex items-center gap-3 text-sm text-foreground/90">
              <Bell className="size-4 shrink-0 text-accent" aria-hidden="true" />
              <span>
                Ready to inspect every provider Stepfield connects to without migration?
              </span>
            </div>
            <Link
              href="/integrations"
              className="group inline-flex items-center gap-1.5 text-sm font-medium text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground"
            >
              Browse all 17 integrations
              <ArrowRight
                className="size-4 transition-transform duration-200 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </Link>
          </div>
        </div>
      </section>

      <ClosingCtaSection />
    </>
  );
}
