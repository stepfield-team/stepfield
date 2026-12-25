"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { GitBranch } from "@stepfield/icons/GitBranch";
import { GitPullRequest } from "@stepfield/icons/GitPullRequest";
import { McpAgent } from "@stepfield/icons/McpAgent";
import { Workflow } from "@stepfield/icons/Workflow";
import Activity from "reicon-react/icons/Activity";
import Bell from "reicon-react/icons/Bell";
import Bolt from "reicon-react/icons/Bolt";
import Box from "reicon-react/icons/Box";
import Check from "reicon-react/icons/Check";
import ChevronDown from "reicon-react/icons/ChevronDown";
import Clock from "reicon-react/icons/Clock";
import CodeFile from "reicon-react/icons/CodeFile";
import Database from "reicon-react/icons/Database";
import Fingerprint from "reicon-react/icons/Fingerprint";
import Lock from "reicon-react/icons/Lock";
import Play from "reicon-react/icons/Play";
import Power from "reicon-react/icons/Power";
import Radio from "reicon-react/icons/Radio";
import Refresh from "reicon-react/icons/Refresh";
import Search from "reicon-react/icons/Search";
import Server from "reicon-react/icons/Server";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import TerminalSquare from "reicon-react/icons/TerminalSquare";
import { BurnHeading } from "./burn-heading";
import { OrganicMist, type MistPalette } from "./organic-mist";
import { Reveal } from "./reveal";

type PillarId =
  | "board"
  | "sentinel"
  | "correlation"
  | "mcp"
  | "gates"
  | "spend";

interface HubItem {
  id: PillarId;
  num: string;
  tag: string;
  title: string;
  description: string;
  palette: MistPalette;
  pillPrefix: string;
  pillSubject: string;
  windowTitle: string;
  windowSlug: string;
  headerRight: "action" | "running" | "graph" | "search" | "branch" | "clouds";
}

const ALL_ITEMS: HubItem[] = [
  {
    id: "board",
    num: "01",
    tag: "Topology",
    title: "Live infra board",
    description:
      "Map every deployed host, database, cache, and DNS record from your own accounts onto one live canvas.",
    palette: "titanium",
    pillPrefix: "Connected to",
    pillSubject: "acme-prod topology",
    windowTitle: "Infra Board",
    windowSlug: "acme-prod",
    headerRight: "action",
  },
  {
    id: "sentinel",
    num: "02",
    tag: "Live logs",
    title: "Live log streams",
    description:
      "Tail redacted build and runtime logs across providers and spot anomalies before users report them.",
    palette: "cobalt-steel",
    pillPrefix: "Streaming",
    pillSubject: "14 live log streams",
    windowTitle: "Log Stream",
    windowSlug: "core-api",
    headerRight: "running",
  },
  {
    id: "correlation",
    num: "03",
    tag: "Release graph",
    title: "Root-cause release graph",
    description:
      "Ties error spikes, slow queries, and failed jobs back to the exact commit or deployment SHA.",
    palette: "champagne-bronze",
    pillPrefix: "Correlated to",
    pillSubject: "core-api · PR #418",
    windowTitle: "Context",
    windowSlug: "core-api",
    headerRight: "graph",
  },
  {
    id: "mcp",
    num: "04",
    tag: "MCP context",
    title: "Read-only Remote MCP",
    description:
      "Scoped read-only production context for Claude Code, Codex, and Cursor—zero writes, zero raw keys.",
    palette: "steel-teal",
    pillPrefix: "Connected over",
    pillSubject: "api.stepfield.dev/mcp",
    windowTitle: "MCP Tools",
    windowSlug: "read-only",
    headerRight: "search",
  },
  {
    id: "gates",
    num: "05",
    tag: "Checks",
    title: "DNS, TLS & audit checks",
    description:
      "Verify Cloudflare DNS-only records, SSL/TLS health, and review every access in an append-only audit log.",
    palette: "pewter-sage",
    pillPrefix: "Verified",
    pillSubject: "acme-prod · DNS & audit",
    windowTitle: "Health & Audit",
    windowSlug: "Read-only",
    headerRight: "branch",
  },
  {
    id: "spend",
    num: "06",
    tag: "Analytics",
    title: "Unified & project analytics",
    description:
      "Combined across all projects or per app—deploys, traffic, errors, uptime, and spend.",
    palette: "copper-alloy",
    pillPrefix: "Metering across",
    pillSubject: "4 connected clouds",
    windowTitle: "Spend Intel",
    windowSlug: "Last 30 days",
    headerRight: "clouds",
  },
];

const LEFT_ITEMS = ALL_ITEMS.slice(0, 3);
const RIGHT_ITEMS = ALL_ITEMS.slice(3, 6);
const CYCLE_MS = 5600;
const EASE = [0.22, 1, 0.36, 1] as const;

/* -------------------------------------------------------------------------- */
/* 01 · Live Infra Board — Flowchart Canvas + Floating Inspector              */
/* -------------------------------------------------------------------------- */
function BoardFlowView({ reduced }: { reduced: boolean }) {
  return (
    <div className="sf-board-dots relative flex flex-1 flex-col items-center px-3.5 pt-6 pb-8 sm:px-5">
      <motion.div
        initial={reduced ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduced ? { duration: 0 } : { duration: 0.28, delay: 0.03, ease: EASE }}
        className="relative z-10 flex w-full max-w-52 items-center gap-2.5 rounded-xl border border-white/12 bg-[#16171a]/95 px-3 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-white/8 bg-white/4 text-foreground/85">
          <Server className="size-3.5" strokeWidth={1.65} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="truncate font-semibold text-foreground text-xs/4">core-api</p>
          <p className="truncate text-muted-foreground text-xs/4">Railway · Backend</p>
        </div>
      </motion.div>

      <svg
        aria-hidden="true"
        viewBox="0 0 320 34"
        fill="none"
        className="h-8.5 w-full max-w-[320px] shrink-0 overflow-visible"
      >
        <path
          d="M 160 0 L 160 12 M 160 12 L 88 12 Q 78 12 78 22 L 78 34 M 160 12 L 232 12 Q 242 12 242 22 L 242 34"
          stroke="rgba(246, 245, 242, 0.24)"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <circle cx="160" cy="12" r="2.75" fill="#16171a" stroke="rgba(246,245,242,0.5)" strokeWidth="1.2" />
      </svg>

      <div className="relative z-10 grid w-full max-w-87 grid-cols-2 gap-3">
        {[
          { title: "redis-cache", sub: "Upstash · 1.2ms", Icon: Bolt, delay: 0.08 },
          { title: "postgres-db", sub: "Supabase · 96%", Icon: Database, delay: 0.12 },
        ].map(({ title, sub, Icon, delay }) => (
          <motion.div
            key={title}
            initial={reduced ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduced ? { duration: 0 } : { duration: 0.28, delay, ease: EASE }}
            className="flex items-center gap-2.5 rounded-xl border border-white/11 bg-[#16171a]/95 px-3 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]"
          >
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-white/8 bg-white/4 text-foreground/85">
              <Icon className="size-3.5" strokeWidth={1.65} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="truncate font-semibold text-foreground text-xs/4">{title}</p>
              <p className="truncate text-muted-foreground text-xs/4">{sub}</p>
            </div>
          </motion.div>
        ))}
      </div>

      <div className="relative h-8.5 w-full max-w-[320px] shrink-0">
        <svg aria-hidden="true" viewBox="0 0 320 34" fill="none" className="size-full overflow-visible">
          <path
            d="M 78 0 L 78 12 Q 78 22 88 22 L 232 22 Q 242 22 242 12 L 242 0 M 160 22 L 160 34"
            stroke="rgba(246, 245, 242, 0.26)"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
          <path
            d="M 86 52 L 50 52 Q 40 52 40 42 L 40 0"
            stroke="rgba(255, 125, 66, 0.65)"
            strokeWidth="1.2"
            strokeDasharray="3 3"
            strokeLinecap="round"
          />
          <circle
            cx="144"
            cy="22"
            r="4"
            fill="#f6f5f2"
            style={{ filter: "drop-shadow(0 0 6px rgba(246,245,242,0.85))" }}
          />
          <circle cx="160" cy="22" r="2.75" fill="#16171a" stroke="rgba(246,245,242,0.55)" strokeWidth="1.2" />
        </svg>
        <span className="pointer-events-none absolute top-9.5 -left-0.5 font-mono text-xs text-accent-ink">
          retry
        </span>
      </div>

      <motion.div
        initial={reduced ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduced ? { duration: 0 } : { duration: 0.3, delay: 0.16, ease: EASE }}
        className="relative z-10 flex w-full max-w-54 items-center gap-2.5 rounded-xl border border-white/75 bg-[#1b1d21] px-3.5 py-2.5 shadow-[0_0_0_1px_rgba(255,255,255,0.16),0_16px_32px_-14px_rgba(0,0,0,0.85)]"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-white/14 bg-white/7 text-foreground">
          <Workflow className="size-3.5" strokeWidth={1.7} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="truncate font-semibold text-foreground text-xs/4">inngest-worker</p>
          <p className="truncate text-muted-foreground text-xs/4">Durable queue · 3 retries</p>
        </div>
      </motion.div>

      <svg aria-hidden="true" viewBox="0 0 24 26" fill="none" className="h-6.5 w-6 shrink-0">
        <line x1="12" y1="0" x2="12" y2="26" stroke="rgba(246, 245, 242, 0.26)" strokeWidth="1.25" />
      </svg>

      <motion.div
        initial={reduced ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduced ? { duration: 0 } : { duration: 0.3, delay: 0.2, ease: EASE }}
        className="relative z-10 flex w-full max-w-54 items-center gap-2.5 rounded-xl border border-white/10 bg-[#141619]/95 px-3.5 py-2.5"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-status-ok/25 bg-status-ok/10 text-status-ok">
          <ShieldCheck className="size-3.5" strokeWidth={1.7} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="truncate font-semibold text-foreground text-xs/4">Healthy state verified</p>
          <p className="truncate text-muted-foreground text-xs/4">Synced across 5 nodes</p>
        </div>
      </motion.div>

      <motion.div
        initial={reduced ? false : { opacity: 0, y: 12, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={reduced ? { duration: 0 } : { duration: 0.34, delay: 0.22, ease: EASE }}
        className="absolute right-3.5 bottom-3.5 z-20 w-50 rounded-2xl border border-white/15 bg-[#16181c]/96 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_24px_48px_-14px_rgba(0,0,0,0.9)] backdrop-blur-xl"
      >
        <div className="flex items-center gap-2 border-b border-white/8 pb-2">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-white/8 text-foreground">
            <Bell className="size-3.5" strokeWidth={1.7} aria-hidden="true" />
          </span>
          <span className="truncate text-xs font-semibold text-foreground">Service inspector</span>
        </div>
        <dl className="mt-2.5 space-y-1.5 text-xs">
          {[
            ["Trigger", "PR #418"],
            ["Pool", "40 / 40 busy"],
            ["Access", "Read-only"],
          ].map(([k, v]) => (
            <div key={k} className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="truncate font-mono font-medium text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
      </motion.div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 02 · Always-on Log Sentinel — Telemetry Rings + Live Execution Checklist   */
/* -------------------------------------------------------------------------- */
function SentinelHarnessView({ reduced }: { reduced: boolean }) {
  const rows = [
    { icon: Radio, label: "Log streams attached", meta: "14 hosts · live" },
    { icon: Lock, label: "Granted read-only scope", meta: "0 write grants" },
    { icon: Activity, label: "Anomaly spike isolated", meta: "18× 502 / 60s" },
    { icon: GitBranch, label: "Correlated deploy SHA", meta: "9c4a12f · PR #418" },
    { icon: CodeFile, label: "Pool saturation flagged", meta: "38 / 40 active" },
    { icon: ShieldCheck, label: "Env secrets untouched", meta: "0 secret reads" },
    { icon: Bell, label: "Incident insight raised", meta: "Project detail" },
  ];

  return (
    <div className="relative flex flex-1 flex-col justify-between p-4">
      <div>
        {/* Top 3 live telemetry metric tiles with animated rings */}
        <div className="grid grid-cols-3 gap-2">
          <div className="flex items-center gap-2.5 rounded-xl border border-white/8 bg-[#151619] p-2.5">
            <svg viewBox="0 0 36 36" className="size-8 shrink-0 -rotate-90" aria-hidden="true">
              <circle cx="18" cy="18" r="14" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="3" />
              <motion.circle
                cx="18"
                cy="18"
                r="14"
                fill="none"
                stroke="#f6f5f2"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray="88"
                initial={reduced ? { strokeDashoffset: 18 } : { strokeDashoffset: 88 }}
                animate={{ strokeDashoffset: 18 }}
                transition={reduced ? { duration: 0 } : { duration: 0.7, ease: EASE }}
              />
            </svg>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">Streams</p>
              <p className="font-mono text-xs font-semibold text-foreground">14/14</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 rounded-xl border border-white/8 bg-[#151619] p-2.5">
            <svg viewBox="0 0 36 36" className="size-8 shrink-0 -rotate-90" aria-hidden="true">
              <circle cx="18" cy="18" r="14" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="3" />
              <motion.circle
                cx="18"
                cy="18"
                r="14"
                fill="none"
                stroke="#7aa6e8"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray="88"
                initial={reduced ? { strokeDashoffset: 10 } : { strokeDashoffset: 88 }}
                animate={{ strokeDashoffset: 10 }}
                transition={reduced ? { duration: 0 } : { duration: 0.75, delay: 0.08, ease: EASE }}
              />
            </svg>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">Pooler</p>
              <p className="font-mono text-xs font-semibold text-foreground">96%</p>
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-xl border border-white/8 bg-[#151619] p-2.5">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-status-ok/30 bg-status-ok/15 text-status-ok">
              <ShieldCheck className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">Writes</p>
              <p className="truncate text-xs font-semibold text-foreground">Blocked</p>
            </div>
          </div>
        </div>

        {/* Staggered sentinel checklist rows */}
        <ul className="mt-3 divide-y divide-white/6 rounded-xl border border-white/6 bg-[#121316]/80 px-3">
          {rows.map((row, idx) => {
            const Icon = row.icon;
            return (
              <motion.li
                key={row.label}
                initial={reduced ? false : { opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                transition={
                  reduced ? { duration: 0 } : { duration: 0.25, delay: 0.06 + idx * 0.045, ease: EASE }
                }
                className="flex items-center justify-between gap-2 py-2 text-xs"
              >
                <span className="flex min-w-0 items-center gap-2 text-foreground">
                  <Icon className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.6} aria-hidden="true" />
                  <span className="truncate font-medium">{row.label}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="font-mono text-muted-foreground">{row.meta}</span>
                  <span className="flex size-4 items-center justify-center rounded-full bg-status-ok/15 text-status-ok">
                    <Check className="size-2.5" strokeWidth={2.4} aria-hidden="true" />
                  </span>
                </span>
              </motion.li>
            );
          })}
        </ul>
      </div>

      {/* Footer status strip */}
      <div className="mt-3 flex items-center gap-4 pt-1 font-mono text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Clock className="size-3" aria-hidden="true" />
          Detect <strong className="font-medium text-foreground">00:04</strong>
        </span>
        <span>
          Alert <strong className="font-medium text-foreground">#8841</strong>
        </span>
      </div>

      {/* Floating bottom-right safety notice */}
      <motion.div
        initial={reduced ? false : { opacity: 0, y: 12, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={reduced ? { duration: 0 } : { duration: 0.34, delay: 0.24, ease: EASE }}
        className="absolute right-3 bottom-3 z-20 w-51 rounded-2xl border border-white/15 bg-[#16181c]/96 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_20px_44px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl"
      >
        <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <Power className="size-3.5 text-foreground/80" strokeWidth={1.7} aria-hidden="true" />
          Strictly read-only
        </p>
        <p className="mt-1 text-muted-foreground text-xs/relaxed">
          Reads live telemetry, deploys, and logs—never environment secrets or live writes.
        </p>
      </motion.div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 03 · Root-Cause Release Graph — Radial Hub & Spoke + Finding Popover       */
/* -------------------------------------------------------------------------- */
function ReleaseGraphView({ reduced }: { reduced: boolean }) {
  const spokes = [
    { x: "50%", y: "14%", Icon: GitPullRequest, label: "PR #418" },
    { x: "83%", y: "31%", Icon: Database, label: "Supabase" },
    { x: "83%", y: "66%", Icon: Bolt, label: "Upstash" },
    { x: "50%", y: "82%", Icon: TerminalSquare, label: "Logs" },
    { x: "17%", y: "66%", Icon: Bell, label: "Sentry" },
    { x: "17%", y: "31%", Icon: ShieldCheck, label: "Policy" },
  ];

  return (
    <div className="sf-board-dots relative flex flex-1 flex-col items-center justify-center overflow-hidden p-4">
      <div className="relative h-80 w-full max-w-90">
        {/* Radial SVG spokes */}
        <svg
          aria-hidden="true"
          viewBox="0 0 360 320"
          fill="none"
          className="pointer-events-none absolute inset-0 size-full"
        >
          {[
            "M 180 156 L 180 46",
            "M 180 156 L 298 100",
            "M 180 156 L 298 212",
            "M 180 156 L 180 264",
            "M 180 156 L 62 212",
            "M 180 156 L 62 100",
          ].map((d, i) => (
            <motion.path
              key={d}
              d={d}
              stroke="rgba(246, 245, 242, 0.24)"
              strokeWidth="1.25"
              initial={reduced ? false : { pathLength: 0, opacity: 0 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={reduced ? { duration: 0 } : { duration: 0.45, delay: i * 0.04, ease: EASE }}
            />
          ))}
        </svg>

        {/* Surrounding spoke nodes */}
        {spokes.map(({ x, y, Icon, label }, idx) => (
          <motion.div
            key={label}
            style={{ left: x, top: y }}
            initial={reduced ? false : { opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={reduced ? { duration: 0 } : { duration: 0.3, delay: 0.08 + idx * 0.04, ease: EASE }}
            title={label}
            className="absolute flex size-11 items-center justify-center rounded-xl border border-white/12 bg-[#18191d] text-foreground/85 shadow-lg -translate-1/2"
          >
            <Icon className="size-4" strokeWidth={1.6} aria-hidden="true" />
          </motion.div>
        ))}

        {/* High-contrast bone-white center service card */}
        <motion.div
          initial={reduced ? false : { opacity: 0, scale: 0.92 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={reduced ? { duration: 0 } : { duration: 0.34, ease: EASE }}
          className="absolute top-[49%] left-1/2 z-10 flex w-43.5 flex-col items-center rounded-2xl border border-white/80 bg-[#f4f3ef] text-center text-[#0c0c0d] shadow-[0_20px_48px_-14px_rgba(0,0,0,0.85)] -translate-1/2 p-4"
        >
          <Box className="size-4.5 text-[#141416]" strokeWidth={1.7} aria-hidden="true" />
          <p className="mt-2 text-sm font-semibold tracking-[-0.015em]">core-api</p>
          <p className="mt-0.5 text-xs text-[#575550]">18 linked errors</p>
        </motion.div>
      </div>

      {/* Floating bottom-right finding card */}
      <motion.div
        initial={reduced ? false : { opacity: 0, y: 12, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={reduced ? { duration: 0 } : { duration: 0.35, delay: 0.22, ease: EASE }}
        className="absolute right-3.5 bottom-3.5 z-20 w-62 rounded-2xl border border-white/15 bg-[#16181c]/96 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_22px_48px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl"
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-accent-ink">
            <span className="size-2 rounded-full bg-accent" />
            Finding written back
          </span>
          <span className="font-mono text-muted-foreground">9c4a12f</span>
        </div>
        <p className="mt-2 text-sm font-semibold text-foreground">
          pool_max lowered 64 → 40
        </p>
        <div className="mt-2.5 flex flex-wrap gap-1.5 font-mono text-xs">
          <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-foreground/90">
            PR #418
          </span>
          <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-muted-foreground">
            Linked to 3 services
          </span>
        </div>
      </motion.div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 04 · Read-Only Remote MCP — Tool Catalog Grid + Floating Query Dialog      */
/* -------------------------------------------------------------------------- */
function McpCatalogView({ reduced }: { reduced: boolean }) {
  const tools = [
    { title: "Read topology", sub: "Mapped project board", meta: "Read-only", active: true, Icon: Workflow },
    { title: "Tail live logs", sub: "Redacted streams", meta: "Read-only", active: false, Icon: TerminalSquare },
    { title: "Query analytics", sub: "Workspace or project", meta: "Read-only", active: false, Icon: Activity },
    { title: "List deployments", sub: "Tracked project repos", meta: "Read-only", active: false, Icon: Server },
    { title: "Trace release", sub: "Commit ↔ spike", meta: "Read-only", active: false, Icon: GitBranch },
    { title: "Read spend summary", sub: "Connected providers", meta: "Read-only", active: false, Icon: Database },
  ];

  return (
    <div className="relative flex flex-1 flex-col p-3.5">
      <div className="grid flex-1 grid-cols-2 gap-2.5">
        {tools.map((tool, idx) => {
          const Icon = tool.Icon;
          return (
            <motion.div
              key={tool.title}
              initial={reduced ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={reduced ? { duration: 0 } : { duration: 0.28, delay: idx * 0.04, ease: EASE }}
              className={`flex flex-col justify-between rounded-xl border p-3 ${
                tool.active
                  ? "border-white/25 bg-[#1a1c21]"
                  : "border-white/8 bg-[#141518]"
              }`}
            >
              <div className="flex items-start gap-2.5">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-white/8 bg-white/5 text-foreground/85">
                  <Icon className="size-3.5" strokeWidth={1.65} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-foreground">{tool.title}</p>
                  <p className="truncate text-xs text-muted-foreground">{tool.sub}</p>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between gap-1">
                <span className="font-mono text-xs text-muted-foreground">{tool.meta}</span>
                <span
                  className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
                    tool.active
                      ? "bg-white text-[#0c0c0d]"
                      : "border border-white/10 bg-white/5 text-foreground/85"
                  }`}
                >
                  Read
                </span>
              </div>
            </motion.div>
          );
        })}
      </div>

      {/* Floating bottom-right MCP Invocation Dialog */}
      <motion.div
        initial={reduced ? false : { opacity: 0, y: 14, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={reduced ? { duration: 0 } : { duration: 0.35, delay: 0.2, ease: EASE }}
        className="absolute right-3 bottom-3 z-20 w-63 rounded-2xl border border-white/16 bg-[#15171b]/98 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_26px_54px_-12px_rgba(0,0,0,0.92)] backdrop-blur-xl"
      >
        <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <Play className="size-3 text-accent" strokeWidth={2} aria-hidden="true" />
          Invoke: stepfield_release_trace
        </p>

        <div className="mt-3 space-y-2.5">
          <div>
            <p className="text-xs text-muted-foreground">Target deployment</p>
            <div className="mt-1 flex items-center gap-2 rounded-lg border border-white/12 bg-[#0e0f12] px-2.5 py-1.5 font-mono text-xs text-foreground">
              <Server className="size-3 text-muted-foreground" aria-hidden="true" />
              <span>core-api@9c4a12f</span>
            </div>
          </div>

          <div>
            <p className="text-xs text-muted-foreground">MCP agent</p>
            <div className="mt-1 flex items-center justify-between rounded-lg border border-white/12 bg-[#0e0f12] px-2.5 py-1.5 text-xs text-foreground">
              <span className="inline-flex items-center gap-1.5">
                <McpAgent className="size-3 text-accent" aria-hidden="true" />
                Claude Code · read-only
              </span>
              <ChevronDown className="size-3 text-muted-foreground" aria-hidden="true" />
            </div>
          </div>
        </div>

        <div className="mt-3.5 flex items-center justify-end gap-2">
          <span className="rounded-lg border border-white/10 bg-white/4 px-2.5 py-1 text-xs text-muted-foreground">
            0 writes
          </span>
          <span className="rounded-lg bg-white px-3 py-1 text-xs font-semibold text-[#0c0c0d]">
            Run query
          </span>
        </div>
      </motion.div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 05 · DNS, TLS & Audit Checks — Verification Ring + Checks + Audit Trail    */
/* -------------------------------------------------------------------------- */
function GateApprovalView({ reduced }: { reduced: boolean }) {
  const gates = [
    { label: "Cloudflare DNS & TLS", meta: "Valid · 84d left", ok: true },
    { label: "Read-only OAuth scopes", meta: "0 write grants", ok: true },
    { label: "Env secrets excluded", meta: "Never requested", ok: true },
    { label: "Append-only audit log", meta: "Active", ok: true },
  ];

  return (
    <div className="flex flex-1 flex-col justify-between gap-3 p-4">
      {/* Top verification summary banner */}
      <motion.div
        initial={reduced ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduced ? { duration: 0 } : { duration: 0.28, ease: EASE }}
        className="flex items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#151619] px-3.5 py-3"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-white text-[#0c0c0d]">
            <ShieldCheck className="size-4" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-foreground">
              Read-only boundary verified
            </p>
            <p className="truncate text-xs text-muted-foreground">
              Zero write tokens · 0 env-var reads
            </p>
          </div>
        </div>
        <span className="shrink-0 font-mono text-xs text-status-ok">
          4/4 ok
        </span>
      </motion.div>

      {/* Center verification ring + 4 read-only checks */}
      <div className="flex items-center gap-4 px-1">
        <div className="relative flex size-23 shrink-0 items-center justify-center">
          <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden="true">
            <circle cx="50" cy="50" r="40" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="8" />
            <motion.circle
              cx="50"
              cy="50"
              r="40"
              fill="none"
              stroke="#00bb7f"
              strokeWidth="8"
              strokeLinecap="round"
              strokeDasharray="251"
              initial={reduced ? { strokeDashoffset: 0 } : { strokeDashoffset: 251 }}
              animate={{ strokeDashoffset: 0 }}
              transition={reduced ? { duration: 0 } : { duration: 0.8, delay: 0.08, ease: EASE }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-base leading-none font-semibold text-foreground">4/4</span>
            <span className="mt-1 text-xs text-muted-foreground">checks</span>
          </div>
        </div>

        <ul className="min-w-0 flex-1 divide-y divide-white/6">
          {gates.map((gate, idx) => (
            <motion.li
              key={gate.label}
              initial={reduced ? false : { opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              transition={reduced ? { duration: 0 } : { duration: 0.25, delay: 0.08 + idx * 0.05, ease: EASE }}
              className="flex items-center justify-between gap-2 py-2 text-xs"
            >
              <span className="flex min-w-0 items-center gap-2 text-foreground">
                <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-status-ok/15 text-status-ok">
                  <Check className="size-2.5" strokeWidth={2.4} aria-hidden="true" />
                </span>
                <span className="truncate font-medium">{gate.label}</span>
              </span>
              <span className="shrink-0 font-mono text-muted-foreground">
                {gate.meta}
              </span>
            </motion.li>
          ))}
        </ul>
      </div>

      {/* Audit log panel */}
      <div className="rounded-xl border border-white/7 bg-[#131417] p-3">
        <div className="flex items-center justify-between border-b border-white/6 pb-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
            <Fingerprint className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Audit record
          </span>
          <span className="font-mono text-muted-foreground">AUD-8841</span>
        </div>
        <div className="mt-2 space-y-1.5 font-mono text-xs text-muted-foreground">
          <p className="truncate">14:21 synced 5 live services (read-only)</p>
          <p className="truncate">14:22 MCP agent queried release trace #418</p>
        </div>
      </div>

      {/* Bottom Read-Only Policy Bar */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#151619] px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-status-ok/15 text-status-ok">
            <Lock className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-foreground">Read-only boundary</p>
            <p className="truncate text-xs text-muted-foreground">0 write endpoints exposed</p>
          </div>
        </div>
        <span className="shrink-0 rounded-lg border border-status-ok/25 bg-status-ok/10 px-2.5 py-1 text-xs font-semibold text-status-ok">
          Enforced
        </span>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 06 · Spend & Scaling Intel — KPI Strip + Area Chart + Provider Breakdown   */
/* -------------------------------------------------------------------------- */
function SpendIntelView({ reduced }: { reduced: boolean }) {
  const providers = [
    { name: "Vercel", val: "$620", pct: "84%", hot: true },
    { name: "Supabase", val: "$540", pct: "70%", hot: false },
    { name: "Render", val: "$460", pct: "56%", hot: false },
    { name: "Upstash", val: "$220", pct: "34%", hot: false },
  ];

  return (
    <div className="relative flex flex-1 flex-col justify-between p-4">
      <div>
        {/* 3 KPI summary cards */}
        <div className="grid grid-cols-3 gap-2">
          {[
            { label: "Run-rate", delta: "+$62", value: "$1,840", sub: "sample forecast", good: false },
            { label: "Traffic", delta: "+38%", value: "2.4M", sub: "edge req / day", good: true },
            { label: "Per 100k", delta: "flat", value: "$0.42", sub: "vs prior 30d", good: true },
          ].map((kpi, idx) => (
            <motion.div
              key={kpi.label}
              initial={reduced ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={reduced ? { duration: 0 } : { duration: 0.28, delay: idx * 0.05, ease: EASE }}
              className="rounded-xl border border-white/8 bg-[#151619] p-2.5"
            >
              <div className="flex items-center justify-between gap-1 text-xs">
                <span className="truncate text-muted-foreground">{kpi.label}</span>
                <span className={kpi.good ? "font-mono text-status-ok" : "font-mono text-accent-ink"}>
                  {kpi.delta}
                </span>
              </div>
              <p className="mt-1.5 font-semibold tracking-[-0.02em] text-foreground text-lg/tight">
                {kpi.value}
              </p>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{kpi.sub}</p>
            </motion.div>
          ))}
        </div>

        {/* Animated Area / Line Chart */}
        <div className="mt-3 rounded-xl border border-white/7 bg-[#121316] p-3">
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5 text-foreground/90">
                <span className="size-2 rounded-sm bg-status-ok" />
                Active spend
              </span>
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <span className="size-2 rounded-sm bg-white/30" />
                Baseline
              </span>
            </div>
            <span className="font-mono text-muted-foreground">sample data</span>
          </div>

          <div className="relative mt-2 h-38.75 w-full">
            <svg viewBox="0 0 360 140" fill="none" className="size-full overflow-visible" aria-hidden="true">
              <defs>
                <linearGradient id="sf-spend-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#00bb7f" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#00bb7f" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {[34, 68, 102].map((y) => (
                <line key={y} x1="0" y1={y} x2="360" y2={y} stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
              ))}
              <line x1="252" y1="10" x2="252" y2="132" stroke="rgba(255,255,255,0.22)" strokeDasharray="3 4" />

              {/* Baseline dashed line */}
              <path
                d="M 4 114 L 44 108 L 84 112 L 128 102 L 172 106 L 216 98 L 252 103 L 296 96 L 352 92"
                stroke="rgba(255,255,255,0.26)"
                strokeWidth="1.5"
                strokeDasharray="4 4"
              />

              {/* Area fill */}
              <path
                d="M 4 98 L 44 82 L 84 88 L 128 66 L 172 72 L 216 48 L 252 54 L 296 34 L 352 16 L 352 132 L 4 132 Z"
                fill="url(#sf-spend-fill)"
              />

              {/* Primary animated emerald curve */}
              <motion.path
                d="M 4 98 L 44 82 L 84 88 L 128 66 L 172 72 L 216 48 L 252 54 L 296 34 L 352 16"
                stroke="#00bb7f"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                initial={reduced ? false : { pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={reduced ? { duration: 0 } : { duration: 0.85, ease: EASE }}
              />

              <circle cx="252" cy="54" r="4.5" fill="#0e0f11" stroke="#00bb7f" strokeWidth="2.2" />
            </svg>

            {/* White chart tooltip */}
            <div className="pointer-events-none absolute top-[46%] right-[14%] rounded-lg bg-[#f6f5f2] px-2.5 py-1.5 text-[#0c0c0d] shadow-lg">
              <p className="text-[#5a5853] text-xs/tight">Week 3</p>
              <p className="font-mono font-semibold text-xs/tight">$468 run</p>
            </div>
          </div>
        </div>
      </div>

      {/* Footer stamp */}
      <div className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Refresh className="size-3" aria-hidden="true" />
        Updated <strong className="font-medium text-foreground">2 min ago</strong>
      </div>

      {/* Floating bottom-right By Provider Breakdown */}
      <motion.div
        initial={reduced ? false : { opacity: 0, y: 12, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={reduced ? { duration: 0 } : { duration: 0.35, delay: 0.2, ease: EASE }}
        className="absolute right-3 bottom-3 z-20 w-54 rounded-2xl border border-white/15 bg-[#16181c]/96 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_22px_48px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl"
      >
        <p className="text-xs font-semibold text-foreground">By provider</p>
        <div className="mt-2.5 space-y-2">
          {providers.map((row, idx) => (
            <div key={row.name} className="flex items-center gap-2 text-xs">
              <span className="w-16 truncate text-muted-foreground">{row.name}</span>
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/8">
                <motion.span
                  initial={reduced ? false : { width: 0 }}
                  animate={{ width: row.pct }}
                  transition={reduced ? { duration: 0 } : { duration: 0.55, delay: 0.1 + idx * 0.06, ease: EASE }}
                  className={`block h-full rounded-full ${
                    row.hot ? "bg-accent" : "bg-[#f6f5f2]"
                  }`}
                />
              </span>
              <span className="w-10 text-right font-mono text-foreground">{row.val}</span>
            </div>
          ))}
        </div>
      </motion.div>
    </div>
  );
}

function StudioHeaderRight({ type }: { type: HubItem["headerRight"] }) {
  switch (type) {
    case "action":
      return (
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="rounded-md border border-white/8 bg-white/5 px-2 py-1 text-xs text-muted-foreground">
            Read-only
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 text-xs font-semibold text-[#0c0c0d]">
            <Refresh className="size-2.5" aria-hidden="true" />
            Sync
          </span>
        </div>
      );
    case "running":
      return (
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-status-ok/30 bg-status-ok/15 px-2.5 py-0.5 text-xs font-medium text-status-ok">
          <span className="size-1.5 rounded-full bg-status-ok" />
          Streaming
        </span>
      );
    case "graph":
      return (
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-foreground/85">
          <GitBranch className="size-3" aria-hidden="true" />
          Graph
        </span>
      );
    case "search":
      return (
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-muted-foreground">
          <Search className="size-3" aria-hidden="true" />
          Search
        </span>
      );
    case "branch":
      return (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 font-mono text-xs text-foreground/85">
          <GitBranch className="size-3" aria-hidden="true" />
          dpl_8b2f09a
        </span>
      );
    case "clouds":
      return (
        <span className="shrink-0 rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-foreground/85">
          4 clouds
        </span>
      );
  }
}

function StudioBody({ id, reduced }: { id: PillarId; reduced: boolean }) {
  switch (id) {
    case "board":
      return <BoardFlowView reduced={reduced} />;
    case "sentinel":
      return <SentinelHarnessView reduced={reduced} />;
    case "correlation":
      return <ReleaseGraphView reduced={reduced} />;
    case "mcp":
      return <McpCatalogView reduced={reduced} />;
    case "gates":
      return <GateApprovalView reduced={reduced} />;
    case "spend":
      return <SpendIntelView reduced={reduced} />;
  }
}

export function PlatformHubSection() {
  const reduced = Boolean(useReducedMotion());
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageScale, setStageScale] = useState(1);
  const [activeIdx, setActiveIdx] = useState(0);
  const [cycleNonce, setCycleNonce] = useState(0);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const updateScale = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      const padX = w < 480 ? 22 : 44;
      const padY = w < 480 ? 26 : 44;
      const next = Math.min(1, (w - padX) / 448, (h - padY) / 516);
      setStageScale(Math.max(0.5, Number(next.toFixed(3))));
    };
    updateScale();
    const ro = new ResizeObserver(updateScale);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (reduced) return;
    const timer = window.setTimeout(() => {
      setActiveIdx((prev) => (prev + 1) % ALL_ITEMS.length);
      setCycleNonce((n) => n + 1);
    }, CYCLE_MS);
    return () => window.clearTimeout(timer);
  }, [activeIdx, cycleNonce, reduced]);

  const activateCard = (idx: number) => {
    if (idx !== activeIdx) {
      setActiveIdx(idx);
      setCycleNonce((n) => n + 1);
    }
  };

  const current = ALL_ITEMS[activeIdx] ?? ALL_ITEMS[0];

  const renderCard = (item: HubItem) => {
    const idx = ALL_ITEMS.findIndex((x) => x.id === item.id);
    const isSelected = idx === activeIdx;
    return (
      <button
        key={item.id}
        type="button"
        aria-pressed={isSelected}
        onMouseEnter={() => activateCard(idx)}
        onFocus={() => activateCard(idx)}
        onClick={() => {
          setActiveIdx(idx);
          setCycleNonce((n) => n + 1);
        }}
        className={`relative flex min-h-49 flex-1 cursor-pointer flex-col justify-between overflow-hidden rounded-[20px] border p-6 text-left transition-[border-color,background-color,box-shadow] duration-250 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:min-h-54.5 lg:p-7 ${
          isSelected
            ? "border-white/24 bg-linear-to-b from-[#23252a] via-[#1a1c20] to-[#151619] shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_14px_34px_-16px_rgba(0,0,0,0.75)]"
            : "border-white/7 bg-linear-to-b from-[#151618] to-[#111214] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] hover:border-white/18 hover:from-[#1b1d21] hover:to-[#141518]"
        }`}
      >
        <div>
          <div className="flex items-center gap-2.5 font-mono text-xs tabular-nums">
            <span className="font-semibold text-accent">{item.num}</span>
            <span className="text-muted-foreground">{item.tag}</span>
          </div>

          <h3 className="mt-5 text-[19px] leading-snug font-medium tracking-[-0.02em] text-foreground">
            {item.title}
          </h3>
          <p className="mt-2.5 text-pretty text-muted-foreground text-sm/relaxed">
            {item.description}
          </p>
        </div>

        <span
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-[2.5px] bg-white/6"
        >
          {isSelected ? (
            <motion.span
              key={`${item.id}-${cycleNonce}`}
              initial={reduced ? { scaleX: 1 } : { scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={
                reduced
                  ? { duration: 0 }
                  : { duration: CYCLE_MS / 1000, ease: "linear" }
              }
              style={{ transformOrigin: "left" }}
              className="block size-full bg-[#f6f5f2]"
            />
          ) : null}
        </span>
      </button>
    );
  };

  return (
    <section
      id="mcp"
      aria-labelledby="hub-title"
      className="scroll-mt-24 pt-14 pb-5 sm:pt-20 sm:pb-6 lg:pt-24 lg:pb-8"
    >
      <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <h2
            id="hub-title"
            className="max-w-140 text-[clamp(1.875rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
          >
            <BurnHeading text="One AI production platform, and how its pieces connect" />
          </h2>
          <Reveal delay={0.05}>
            <p className="max-w-90 text-[16px] leading-[1.6] text-pretty text-muted-foreground sm:text-[17px]">
              Every capability shares the same live topology, unified analytics engine,
              and read-only Remote MCP layer.
            </p>
          </Reveal>
        </div>

        {/* Tight x/y bento gap + FIXED-HEIGHT proportionally scaled studio stage (zero height shift across all 6 slides!) */}
        <div className="mt-10 grid gap-3 lg:mt-12 lg:grid-cols-[minmax(0,305px)_minmax(0,1fr)_minmax(0,305px)] lg:items-stretch xl:grid-cols-[minmax(0,320px)_minmax(0,1fr)_minmax(0,320px)]">
          <div className="hidden flex-col gap-3 lg:flex">{LEFT_ITEMS.map(renderCard)}</div>

          <div
            ref={stageRef}
            className="relative flex h-107.5 items-center justify-center overflow-hidden rounded-[22px] border border-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_24px_60px_-24px_rgba(0,0,0,0.75)] sm:h-145 lg:h-172.5"
          >
            <OrganicMist
              palette={current.palette}
              halftone
              metallic
              grain={0.055}
              seed={2.8}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-8 top-0 z-10 h-px bg-linear-to-r from-transparent via-white/45 to-transparent"
            />

            {/* Proportionally scaled fixed-dimension studio frame (Revolte PlatformExplorer_frame pattern) */}
            <div
              style={{ transform: `scale(${stageScale})` }}
              className="relative z-10 flex h-129 w-md shrink-0 origin-center flex-col"
            >
              {/* Floating context pill above studio window */}
              <div className="mb-2.5 inline-flex max-w-full items-center gap-2 self-start rounded-full border border-white/14 bg-[#101113]/90 px-3.5 py-1.5 text-xs shadow-lg backdrop-blur-md">
                <GitBranch className="size-3 shrink-0 text-foreground/80" strokeWidth={1.7} aria-hidden="true" />
                <span className="truncate text-muted-foreground">{current.pillPrefix}</span>
                <span className="truncate font-medium text-foreground">
                  {current.pillSubject}
                </span>
              </div>

              {/* Fixed-height Studio Window (472px — never expands or contracts on tab switch) */}
              <div className="flex h-118 flex-col overflow-hidden rounded-[18px] border border-white/14 bg-[#0e0f11] shadow-[0_28px_64px_-18px_rgba(0,0,0,0.85)]">
                {/* Consistent macOS Studio Window Chrome */}
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/8 bg-[#131417] px-4 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex shrink-0 gap-1.5" aria-hidden="true">
                      <span className="size-2.5 rounded-full bg-[#ff5f56]/90" />
                      <span className="size-2.5 rounded-full bg-[#ffbd2e]/90" />
                      <span className="size-2.5 rounded-full bg-[#27c93f]/90" />
                    </span>
                    <span className="ml-1 truncate text-xs font-semibold text-foreground">
                      {current.windowTitle}
                    </span>
                    <span className="truncate font-mono text-xs text-muted-foreground">
                      {current.windowSlug}
                    </span>
                  </div>

                  <StudioHeaderRight type={current.headerRight} />
                </div>

                <AnimatePresence initial={false} mode="wait">
                  <motion.div
                    key={current.id}
                    initial={reduced ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18 }}
                    className="flex min-h-0 flex-1 flex-col"
                  >
                    <StudioBody id={current.id} reduced={reduced} />
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
          </div>

          <div className="hidden flex-col gap-3 lg:flex">{RIGHT_ITEMS.map(renderCard)}</div>
        </div>

        {/* Mobile & Tablet bare editorial readout (NO card box) + 6-segment story progress bar */}
        <div className="mt-6 lg:hidden">
          <div className="min-h-31">
            <div className="flex items-center gap-2.5 font-mono text-xs tabular-nums">
              <span className="font-semibold text-accent">{current.num}</span>
              <span className="text-muted-foreground">{current.tag}</span>
            </div>
            <h3 className="mt-2.5 font-medium tracking-tight text-foreground text-2xl/tight">
              {current.title}
            </h3>
            <p className="mt-2 text-[15px] leading-relaxed text-pretty text-muted-foreground">
              {current.description}
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Stepfield platform capabilities"
            className="mt-4 grid grid-cols-6 gap-2"
          >
            {ALL_ITEMS.map((item, idx) => {
              const isSelected = idx === activeIdx;
              const isCompleted = idx < activeIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  aria-label={`${item.num} ${item.title}`}
                  onClick={() => {
                    setActiveIdx(idx);
                    setCycleNonce((n) => n + 1);
                  }}
                  className="group flex h-8 cursor-pointer items-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <span
                    className={`relative block h-[2.5px] w-full overflow-hidden rounded-full ${
                      isCompleted ? "bg-white/45" : "bg-white/15"
                    }`}
                  >
                    {isSelected ? (
                      <motion.span
                        key={`seg-${item.id}-${cycleNonce}`}
                        initial={reduced ? { scaleX: 1 } : { scaleX: 0 }}
                        animate={{ scaleX: 1 }}
                        transition={
                          reduced
                            ? { duration: 0 }
                            : { duration: CYCLE_MS / 1000, ease: "linear" }
                        }
                        style={{ transformOrigin: "left" }}
                        className="block size-full bg-[#f6f5f2]"
                      />
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
