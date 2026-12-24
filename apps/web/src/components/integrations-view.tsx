"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
  type MotionValue,
} from "motion/react";
import { FileDiff } from "@stepfield/icons/FileDiff";
import { McpAgent } from "@stepfield/icons/McpAgent";
import ArrowRight from "reicon-react/icons/ArrowRight";
import ArrowUpRight from "reicon-react/icons/ArrowUpRight";
import Check from "reicon-react/icons/Check";
import Eye from "reicon-react/icons/Eye";
import Lock from "reicon-react/icons/Lock";
import Plug from "reicon-react/icons/Plug";
import Plus from "reicon-react/icons/Plus";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import TerminalSquare from "reicon-react/icons/TerminalSquare";
import { StepfieldMark } from "@stepfield/ui/logo";
import { PROVIDERS, type ProviderCategory } from "@/lib/stack";
import { BrandMark, type BrandMarkId } from "./provider-marks";
import { BurnHeading } from "./burn-heading";
import { ClosingCtaSection } from "./closing-cta-section";
import { LightField } from "./light-field";
import { OrganicMist } from "./organic-mist";
import { CONSOLE_SIGN_UP_URL } from "@/lib/urls";
import { Reveal } from "./reveal";

type CategoryFilter = "all" | ProviderCategory | "agents";

interface CatalogItem {
  id: BrandMarkId;
  name: string;
  role: string;
  category: Exclude<CategoryFilter, "all">;
  method: string;
  signals: string;
}

const CATEGORIES: { id: CategoryFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "deployment", label: "Deployment" },
  { id: "dns-source", label: "DNS & GitHub MCP" },
  { id: "data", label: "Databases" },
  { id: "jobs", label: "Background jobs" },
  { id: "observability", label: "Observability & analytics" },
  { id: "agents", label: "MCP agents" },
];

const CATALOG: CatalogItem[] = [
  ...PROVIDERS.map((p) => ({
    id: p.id as BrandMarkId,
    name: p.name,
    role: p.role,
    category: p.category,
    method: p.method,
    signals: p.signals,
  })),
  {
    id: "claude",
    name: "Claude Code",
    role: "MCP agent",
    category: "agents",
    method: "Remote MCP",
    signals: "Reads live logs and release diffs; drafts rollbacks behind human approval gates.",
  },
  {
    id: "codex",
    name: "OpenAI Codex",
    role: "MCP agent",
    category: "agents",
    method: "Remote MCP",
    signals: "Inspects live topology and validates dry-run fixes without holding raw provider tokens.",
  },
  {
    id: "cursor",
    name: "Cursor",
    role: "MCP agent",
    category: "agents",
    method: "Remote MCP",
    signals: "Streams production context straight into the editor over policy-scoped MCP tools.",
  },
];

const DEFINITION_TEXT =
  "Stepfield connects natively to Vercel, Render, Railway, Fly.io, and Netlify for deployments, to Cloudflare for DNS management, to GitHub for repositories and MCP tools, and to your databases, job runners, observability, and analytics tools. Start on a Monitor profile for visibility or opt into Deploy for one-click stack provisioning—with every action recorded in an append-only audit log.";
const DEFINITION_WORDS = DEFINITION_TEXT.split(" ");

const ACCESS_PRINCIPLES = [
  {
    id: "permission-profiles",
    title: "Monitor or Deploy profiles",
    summary: "Pick read-only Monitor tokens for visibility, or opt into Deploy scopes per provider for provisioning and writes.",
    icon: Eye,
    badge: "Two-tier",
    target: "All 17 connectors",
    rows: [
      { label: "Deployment logs & status", state: "Monitor", active: true },
      { label: "Env key names & drift", state: "Monitor", active: true },
      { label: "One-click service provisioning", state: "Deploy", active: true },
      { label: "Unapproved agent writes", state: "Blocked", active: false },
    ],
    footer: "You choose per provider connection whether to grant Monitor or Deploy scopes.",
  },
  {
    id: "dns-scope",
    title: "Cloudflare DNS only",
    summary: "Tokens are strictly scoped to DNS records and TLS checks—never Workers or R2.",
    icon: Lock,
    badge: "zone:dns:read",
    target: "Cloudflare DNS zones",
    rows: [
      { label: "A, AAAA, CNAME & TXT records", state: "Allowed", active: true },
      { label: "SSL/TLS verification drift", state: "Allowed", active: true },
      { label: "Proxy & propagation state", state: "Allowed", active: true },
      { label: "Workers, R2 & account settings", state: "Excluded", active: false },
    ],
    footer: "Broad Cloudflare account permissions are neither requested nor stored.",
  },
  {
    id: "no-raw-keys",
    title: "No raw keys in agent .env",
    summary: "Coding agents call api.stepfield.dev/mcp instead of holding Vercel, Render, or Postgres keys.",
    icon: ShieldCheck,
    badge: "MCP",
    target: "Claude Code · Codex · Cursor",
    rows: [
      { label: "Claude Code session token", state: "Scoped", active: true },
      { label: "OpenAI Codex session token", state: "Scoped", active: true },
      { label: "Cursor editor MCP stream", state: "Scoped", active: true },
      { label: "Raw provider admin secrets", state: "Sealed", active: false },
    ],
    footer: "Provider credentials remain encrypted inside server-side connectors.",
  },
  {
    id: "dry-run",
    title: "Dry-run diffs first",
    summary: "Rollbacks, env fixes, and job replays validate against live state with a readable diff.",
    icon: FileDiff,
    badge: "Dry-run",
    target: "GitHub MCP · Jobs · Deploys",
    rows: [
      { label: "Snapshot target verification", state: "Verified", active: true },
      { label: "Rollback diff artifact", state: "Ready", active: true },
      { label: "Env parity comparison", state: "Checked", active: true },
      { label: "Unreviewed live apply", state: "Blocked", active: false },
    ],
    footer: "Every proposed change outputs a reviewable diff before execution.",
  },
  {
    id: "sign-off",
    title: "Human approval gates",
    summary: "Production mutations pause until a named teammate signs off inside Stepfield.",
    icon: Check,
    badge: "Gated",
    target: "Production environments",
    rows: [
      { label: "Staging preview rollbacks", state: "Fast path", active: true },
      { label: "Production service rollbacks", state: "Approval", active: true },
      { label: "Inngest / Trigger.dev replays", state: "Approval", active: true },
      { label: "Anonymous agent writes", state: "Blocked", active: false },
    ],
    footer: "Separate policies keep staging nimble and production strictly gated.",
  },
  {
    id: "audit",
    title: "Every call on record",
    summary: "Each connector read, GitHub MCP tool call, and approved rollback lands in one audit trail.",
    icon: TerminalSquare,
    badge: "Audit",
    target: "Immutable event stream",
    rows: [
      { label: "Actor & agent identity", state: "Signed", active: true },
      { label: "Diff & rollback target SHA", state: "Recorded", active: true },
      { label: "Timestamp & approval link", state: "Recorded", active: true },
      { label: "Retroactive log edits", state: "Locked", active: false },
    ],
    footer: "Tamper-evident history links every incident to the exact approver.",
  },
];

const RUN_MATRIX: {
  id: string;
  label: string;
  marks: BrandMarkId[];
  triggers: string;
  reads: string;
  writes: string;
}[] = [
  {
    id: "deployment",
    label: "Deployment",
    marks: ["vercel", "render", "railway"],
    triggers: "Deploy events, failed builds, crash loops, 5xx spikes (Vercel, Render, Railway, Fly.io, Netlify)",
    reads: "Build output, runtime logs, active revisions, env key names, health checks",
    writes: "Coordinated rollbacks and restarts only after named human approval",
  },
  {
    id: "cloudflare",
    label: "Cloudflare DNS",
    marks: ["cloudflare"],
    triggers: "Propagation drift, SSL expiry warnings, failed domain checks",
    reads: "A, AAAA, CNAME, and TXT records, proxy state, TLS verification status",
    writes: "Read-only verification; record patches proposed as reviewable diffs",
  },
  {
    id: "github",
    label: "GitHub MCP",
    marks: ["github"],
    triggers: "Push to main, merged PRs, failing Actions runs, issue mentions",
    reads: "Commits, diffs, PR checks, Actions logs, and repo metadata via GitHub MCP",
    writes: "Draft rollback PRs, incident comments, and review links via scoped MCP tools",
  },
  {
    id: "data",
    label: "Databases & Redis",
    marks: ["supabase", "neon", "upstash"],
    triggers: "Pool saturation, branch drift, latency spikes, eviction bursts",
    reads: "Connection pools, slow-query summaries, branch status, Redis hit rate",
    writes: "Read-only diagnostics and dry-run config diffs (never destructive SQL)",
  },
  {
    id: "jobs",
    label: "Background jobs",
    marks: ["inngest", "trigger"],
    triggers: "Failed durable steps, retry storms, dead-letter queue buildup",
    reads: "Run timelines, step payloads, retry backoffs, scheduled crons",
    writes: "Targeted job replays queued strictly behind environment approval policy",
  },
  {
    id: "observability",
    label: "Observability & analytics",
    marks: ["sentry", "posthog", "google-analytics"],
    triggers: "Error bursts, uptime alerts, bounce spikes, traffic & Web Vitals drops",
    reads: "Traces, uptime checks, GA4 & PostHog metrics, Resend delivery",
    writes: "Read-only correlation; incident summaries posted to alert channels",
  },
  {
    id: "agents",
    label: "MCP coding agents",
    marks: ["claude", "codex", "cursor"],
    triggers: "On-demand investigation or sentinel-linked incident handoff",
    reads: "Scoped telemetry, logs, and topology via api.stepfield.dev/mcp",
    writes: "Allowlisted dry-run actions only; mutations wait for human sign-off",
  },
];

const INTEGRATION_FAQS = [
  {
    q: "Do we have to migrate off Vercel, Render, Railway, Fly.io, or Netlify?",
    a: "No. Stepfield connects above your existing deployment accounts via OAuth, webhooks, and scoped API keys. Your apps, previews, and databases stay exactly where they run.",
  },
  {
    q: "How does Stepfield integrate with Cloudflare?",
    a: "Strictly for DNS management. Stepfield uses a narrowly scoped DNS token to inspect records (A, AAAA, CNAME, TXT), SSL/TLS verification, and domain routing drift. It does not require Workers, R2, or broad Cloudflare account permissions.",
  },
  {
    q: "Do analytics tools like Google Analytics and PostHog live under Observability?",
    a: "Yes. Google Analytics (GA4) and PostHog sit in Observability & analytics right beside Sentry, Better Stack, and Resend so traffic drops correlate directly to deploys. Vercel Web Analytics is read directly through your Vercel connection.",
  },
  {
    q: "What do GitHub MCP tools handle inside Stepfield?",
    a: "GitHub MCP tools give both the sentinel and your coding agents scoped access to commits, PR diffs, Actions logs, and issues—making it easy to pinpoint the exact change behind an outage and open a clean rollback pull request.",
  },
  {
    q: "Can we restrict access to specific services, databases, or repos?",
    a: "Yes. Every connector lets you pick exact projects, repositories, DNS zones, and environments. Production mutations stay disabled until you enable an explicit approval gate.",
  },
];

const CYCLE_MS = 5200;

const NATIVE_RING_MARKS: { id: BrandMarkId; x: string; y: string }[] = [
  { id: "vercel", x: "16%", y: "22%" },
  { id: "render", x: "50%", y: "14%" },
  { id: "railway", x: "84%", y: "22%" },
  { id: "fly", x: "13%", y: "54%" },
  { id: "netlify", x: "87%", y: "54%" },
  { id: "cloudflare", x: "22%", y: "82%" },
  { id: "supabase", x: "50%", y: "86%" },
  { id: "inngest", x: "78%", y: "82%" },
];

const MCP_NODES: { id: BrandMarkId; label: string; meta: string }[] = [
  { id: "github", label: "GitHub MCP", meta: "PRs & Actions" },
  { id: "claude", label: "Claude Code", meta: "Read · dry-run" },
  { id: "codex", label: "OpenAI Codex", meta: "Read · dry-run" },
  { id: "cursor", label: "Cursor", meta: "IDE telemetry" },
];

function DefinitionWord({
  word,
  index,
  total,
  progress,
  reduced,
}: {
  word: string;
  index: number;
  total: number;
  progress: MotionValue<number>;
  reduced: boolean;
}) {
  const start = (index / total) * 0.78;
  const end = Math.min(1, start + 0.14);
  const opacity = useTransform(progress, [start, end], [0.22, 1]);

  return (
    <motion.span
      style={reduced ? undefined : { opacity }}
      className={reduced ? "inline text-[#0d0d0c]" : "inline"}
    >
      {word}{" "}
    </motion.span>
  );
}

export function IntegrationsView() {
  const reducedMotion = Boolean(useReducedMotion());
  const faqBaseId = useId();
  const tabUnderlineId = useId();

  const definitionRef = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({
    target: definitionRef,
    offset: ["start 86%", "end 62%"],
  });

  const [activeCat, setActiveCat] = useState<CategoryFilter>("all");
  const [activePrinciple, setActivePrinciple] = useState(0);
  const [paused, setPaused] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  useEffect(() => {
    if (reducedMotion || paused) return;
    const id = window.setInterval(() => {
      setActivePrinciple((prev) => (prev + 1) % ACCESS_PRINCIPLES.length);
    }, CYCLE_MS);
    return () => window.clearInterval(id);
  }, [reducedMotion, paused]);

  const filtered =
    activeCat === "all"
      ? CATALOG
      : CATALOG.filter((item) => item.category === activeCat);

  const principle = ACCESS_PRINCIPLES[activePrinciple] ?? ACCESS_PRINCIPLES[0];
  const PrincipleIcon = principle.icon;

  return (
    <>
      {/* 1. LIGHT — Hero */}
      <section
        aria-labelledby="integrations-hero-title"
        className="sf-light-band bg-[#f6f5f2] px-2 pt-2 pb-2 text-[#0d0d0c] sm:px-3 sm:pt-3 sm:pb-4"
      >
        <div className="relative isolate mx-auto max-w-[1800px] overflow-hidden rounded-[28px] border border-[#e3e0d9] sm:rounded-[36px] lg:rounded-[40px]">
          <LightField
            tone="light"
            className="[--field-ceiling:300px] sm:[--field-ceiling:360px] lg:[--field-ceiling:400px]"
            reach={0.6}
            seed={2.1}
          />

          <div className="relative mx-auto flex max-w-205 flex-col items-center px-5 pt-32 pb-20 text-center sm:pt-40 sm:pb-24 lg:pt-44 lg:pb-28">
            <h1
              id="integrations-hero-title"
              className="text-[clamp(2.4rem,5vw,4rem)] leading-[1.04] font-medium tracking-[-0.038em] text-balance text-[#0d0d0c]"
            >
              <BurnHeading
                trigger="load"
                delayMs={80}
                text="Works with the stack you already run"
              />
            </h1>

            <p className="mt-5 max-w-155 animate-appear text-[16px] leading-[1.55] text-pretty text-[#4c4a45] [animation-delay:150ms] sm:text-[18px]">
              Connect Vercel, Render, Railway, Fly.io, Netlify, Cloudflare DNS, GitHub,
              databases, background jobs, and analytics—choose Monitor or Deploy scopes
              per provider with zero lock-in.
            </p>

            <div className="mt-8 flex animate-appear flex-wrap items-center justify-center gap-2 [animation-delay:220ms] sm:gap-3">
              <a
                href={CONSOLE_SIGN_UP_URL}
                className="group inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#0d0d0c] px-3.5 text-[13px]/none font-medium whitespace-nowrap text-[#f6f5f2] transition-[background-color,transform] duration-200 hover:bg-[#222220] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c2410c] active:scale-[0.98] sm:h-12 sm:gap-2 sm:px-6 sm:text-[15px]/none"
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
                className="inline-flex h-10 shrink-0 items-center justify-center rounded-full border border-[#d5d2ca] bg-white/85 px-3.5 text-[13px]/none font-medium whitespace-nowrap text-[#0d0d0c] backdrop-blur-md transition-colors hover:border-[#0d0d0c]/40 hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c2410c] sm:h-12 sm:px-6 sm:text-[15px]/none"
              >
                Inspect MCP policies
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 2. LIGHT — Statement scrub only (no top line, no small label, generous bottom padding) */}
      <section
        ref={definitionRef}
        aria-label="How Stepfield connects to your stack"
        className="sf-light-band bg-[#f6f5f2] pt-20 pb-20 text-[#0d0d0c] sm:pt-28 sm:pb-24 lg:pt-32 lg:pb-28"
      >
        <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
          <p className="max-w-230 text-[clamp(1.5rem,2.85vw,2.45rem)] leading-[1.24] font-medium tracking-[-0.03em] text-pretty text-[#0d0d0c]">
            {DEFINITION_WORDS.map((word, idx) => (
              <DefinitionWord
                key={`${word}-${idx}`}
                word={word}
                index={idx}
                total={DEFINITION_WORDS.length}
                progress={scrollYProgress}
                reduced={reducedMotion}
              />
            ))}
          </p>
        </div>
      </section>

      {/* 3. LIGHT — Tool directory (crisp white cards over warm alabaster) */}
      <section
        id="stack"
        aria-labelledby="directory-title"
        className="sf-light-band scroll-mt-24 bg-[#f6f5f2] pt-4 pb-20 text-[#0d0d0c] sm:pb-28 lg:pb-32"
      >
        <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-8">
            <h2
              id="directory-title"
              className="max-w-135 text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance text-[#0d0d0c]"
            >
              <BurnHeading text="Find your tools and see how they connect" />
            </h2>
            <Reveal delay={0.05}>
              <p className="max-w-100 text-[15px] leading-[1.6] text-pretty text-[#55534e] sm:text-[17px]">
                17 zero-migration connectors across deployment, DNS, GitHub MCP, data,
                jobs, and analytics—plus 3 coding agents over Remote MCP.
              </p>
            </Reveal>
          </div>

          <div
            role="tablist"
            aria-label="Filter integrations by category"
            className="sf-no-scrollbar -mx-5 mt-9 flex gap-5 overflow-x-auto border-b border-[#dad7cf] px-5 sm:mx-0 sm:mt-11 sm:gap-7 sm:px-0"
          >
            {CATEGORIES.map((cat) => {
              const active = activeCat === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveCat(cat.id)}
                  className={`relative shrink-0 cursor-pointer pb-3.5 text-[15px] leading-snug font-medium whitespace-nowrap transition-colors duration-200 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#c2410c] sm:pb-4 ${
                    active ? "text-[#0d0d0c]" : "text-[#5f5d57] hover:text-[#0d0d0c]"
                  }`}
                >
                  {cat.label}
                  {active ? (
                    <motion.span
                      layoutId={tabUnderlineId}
                      transition={
                        reducedMotion
                          ? { duration: 0 }
                          : { type: "spring", stiffness: 420, damping: 36 }
                      }
                      className="absolute inset-x-0 -bottom-px h-0.5 bg-[#ff7d42]"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>

          <ul className="mt-6 grid gap-3 sm:mt-8 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
            {filtered.map((item) => {
              const highlighted = item.id === "cloudflare" || item.id === "github";
              return (
                <li key={item.id} className="flex">
                  <button
                    type="button"
                    onClick={() => open(`integration-${item.id}`)}
                    className="group relative flex min-h-57 flex-1 cursor-pointer flex-col items-start overflow-hidden rounded-2xl border border-[#e3e0d9] bg-white p-5 text-left transition-[border-color,background-color,box-shadow] duration-200 hover:border-[#0d0d0c] hover:bg-[#fcfcfa] hover:shadow-[0_14px_34px_-20px_rgba(13,13,12,0.22)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c2410c] sm:min-h-67 sm:p-6"
                  >
                    <div className="flex w-full items-start justify-between gap-3">
                      <span className="flex size-11 shrink-0 items-center justify-center rounded-[10px] border border-[#e4e2dc] bg-[#f4f3ef] text-[#111110] transition-colors duration-200 group-hover:border-[#cfccc4] group-hover:bg-[#eceae4]">
                        <BrandMark id={item.id} className="size-5" />
                      </span>
                      <span
                        className={`inline-flex h-7 items-center rounded-md px-2.5 text-xs font-medium ${
                          highlighted
                            ? "bg-[#ff7d42]/14 text-[#b33d0c]"
                            : "bg-[#f1f0ec] text-[#4f4d48]"
                        }`}
                      >
                        {item.role}
                      </span>
                    </div>

                    <h3 className="mt-5 text-[clamp(1.375rem,2vw,1.65rem)] leading-[1.12] font-normal tracking-[-0.03em] text-[#0d0d0c] sm:mt-7">
                      {item.name}
                    </h3>
                    <p className="mt-1.5 text-[13px] leading-snug text-[#615f59]">
                      {item.method}
                    </p>

                    <p className="mt-3.5 text-[14px] leading-[1.55] text-pretty text-[#3f3e3a] sm:mt-4">
                      {item.signals}
                    </p>

                    <div className="mt-auto flex w-full items-center justify-between pt-5 sm:pt-6">
                      <span className="flex size-9 items-center justify-center rounded-full border border-[#d5d2ca] text-[#0d0d0c] transition-[background-color,color,border-color] duration-200 group-hover:border-[#0d0d0c] group-hover:bg-[#0d0d0c] group-hover:text-white">
                        <ArrowUpRight className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52504a]">
                        <Check className="size-3.5 text-[#0f7b52]" strokeWidth={2.2} aria-hidden="true" />
                        Zero migration
                      </span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      {/* 4. DARK — Two ways your stack connects */}
      <section aria-labelledby="ways-title" className="bg-[#0d0d0e] py-16 text-foreground sm:py-24 lg:py-28">
        <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-8">
            <h2
              id="ways-title"
              className="max-w-135 text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
            >
              <BurnHeading text="Two ways your stack connects" />
            </h2>
            <Reveal delay={0.05}>
              <p className="max-w-100 text-[15px] leading-[1.6] text-pretty text-muted-foreground sm:text-[17px]">
                Connect directly with native provider APIs, or use scoped MCP for GitHub
                and coding agents—without hosting Stepfield inside your cloud account.
              </p>
            </Reveal>
          </div>

          <ol className="mt-9 grid gap-4 sm:mt-11 lg:grid-cols-2 lg:gap-5">
            <Reveal>
              <li className="flex h-full flex-col overflow-hidden rounded-[18px] border border-white/9 bg-[#131417]">
                <div
                  aria-hidden="true"
                  className="sf-board-dots relative flex h-60 items-center justify-center overflow-hidden border-b border-white/7 sm:h-75"
                >
                  <OrganicMist palette="obsidian" metallic grain={0.04} seed={2.8} />

                  <svg
                    viewBox="0 0 400 260"
                    fill="none"
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 z-10 size-full"
                  >
                    {NATIVE_RING_MARKS.map((m) => (
                      <line
                        key={m.id}
                        x1="200"
                        y1="130"
                        x2={(parseFloat(m.x) / 100) * 400}
                        y2={(parseFloat(m.y) / 100) * 260}
                        stroke="rgba(255,255,255,0.14)"
                        strokeWidth="1"
                        strokeDasharray="3 4"
                      />
                    ))}
                  </svg>

                  {NATIVE_RING_MARKS.map((m) => (
                    <span
                      key={m.id}
                      style={{ left: m.x, top: m.y }}
                      className="absolute z-10 flex size-9 items-center justify-center rounded-xl border border-white/12 bg-[#15171c]/95 text-foreground/90 shadow-[0_12px_24px_-10px_rgba(0,0,0,0.85)] backdrop-blur-sm -translate-1/2 sm:size-11"
                    >
                      <BrandMark id={m.id} className="size-4 sm:size-4.5" />
                    </span>
                  ))}

                  <span className="relative z-20 flex size-15 items-center justify-center rounded-2xl border border-white/25 bg-[#101114] text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_0_0_6px_rgba(255,125,66,0.08),0_20px_40px_-14px_rgba(0,0,0,0.95)] sm:size-18">
                    <StepfieldMark size={24} />
                  </span>
                </div>

                <div className="flex flex-1 flex-col p-6 sm:p-9">
                  <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                    <Plug className="size-3.5 text-accent" strokeWidth={1.7} aria-hidden="true" />
                    <span>OAuth, webhooks &amp; scoped tokens</span>
                  </div>
                  <h3 className="mt-3 text-[24px] leading-[1.12] font-normal tracking-[-0.03em] text-foreground sm:text-[30px]">
                    Native integrations
                  </h3>
                  <p className="mt-2.5 max-w-[44ch] text-[15px] leading-[1.58] text-pretty text-foreground/65 sm:mt-3">
                    Built into Stepfield: authorize Vercel, Render, Railway, Fly.io,
                    Netlify, Cloudflare DNS, Supabase, Neon, Upstash, Inngest,
                    Trigger.dev, and your analytics tools once—with zero migration.
                  </p>
                </div>
              </li>
            </Reveal>

            <Reveal delay={0.06}>
              <li className="flex h-full flex-col overflow-hidden rounded-[18px] border border-white/9 bg-[#131417]">
                <div
                  aria-hidden="true"
                  className="sf-board-dots relative flex h-60 flex-col items-center justify-center overflow-hidden border-b border-white/7 px-4 sm:h-75 sm:px-8"
                >
                  <OrganicMist palette="titanium" metallic grain={0.05} seed={3.7} />

                  <div className="relative z-10 w-full max-w-95 rounded-2xl border border-white/14 bg-[#0e1014]/92 p-3.5 shadow-[0_20px_50px_-20px_rgba(0,0,0,0.9)] backdrop-blur-md sm:p-4">
                    <div className="flex items-center justify-between border-b border-white/8 pb-2.5 sm:pb-3">
                      <span className="inline-flex items-center gap-2 text-xs font-medium text-foreground">
                        <McpAgent className="size-3.5 text-accent" strokeWidth={1.75} />
                        api.stepfield.dev/mcp
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/7 px-2.5 py-0.5 font-mono text-xs text-foreground/85">
                        <span className="size-1.5 rounded-full bg-accent" />
                        Gated
                      </span>
                    </div>

                    <div className="mt-2.5 grid grid-cols-2 gap-2 sm:mt-3">
                      {MCP_NODES.map((node) => (
                        <div
                          key={node.id}
                          className="flex items-center gap-2 rounded-xl border border-white/8 bg-[#15171d] px-2.5 py-2 sm:gap-2.5 sm:px-3 sm:py-2.5"
                        >
                          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#0d0e11] text-foreground">
                            <BrandMark id={node.id} className="size-3.5" />
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-foreground">
                              {node.label}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {node.meta}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-1 flex-col p-6 sm:p-9">
                  <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                    <McpAgent className="size-3.5 text-accent" strokeWidth={1.7} aria-hidden="true" />
                    <span>Model Context Protocol</span>
                  </div>
                  <h3 className="mt-3 text-[24px] leading-[1.12] font-normal tracking-[-0.03em] text-foreground sm:text-[30px]">
                    Every other tool through MCP
                  </h3>
                  <p className="mt-2.5 max-w-[44ch] text-[15px] leading-[1.58] text-pretty text-foreground/65 sm:mt-3">
                    Connect GitHub MCP tools, Claude Code, Codex, Cursor, or internal
                    services over one policy-scoped endpoint. Agents inspect live logs and
                    draft dry-run diffs while every production write waits for your
                    approval.
                  </p>
                </div>
              </li>
            </Reveal>
          </ol>
        </div>
      </section>

      {/* 5. LIGHT — Least-privilege access (open light hairlines + dark cobalt-steel metallic stage) */}
      <section
        aria-labelledby="access-title"
        className="sf-light-band bg-[#f6f5f2] py-16 text-[#0d0d0c] sm:py-24 lg:py-28"
      >
        <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-8">
            <h2
              id="access-title"
              className="max-w-140 text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance text-[#0d0d0c]"
            >
              <BurnHeading text="Least-privilege access across every connection" />
            </h2>
            <Reveal delay={0.05}>
              <p className="max-w-100 text-[15px] leading-[1.6] text-pretty text-[#55534e] sm:text-[17px]">
                These guardrails apply equally to native providers, Cloudflare DNS, GitHub
                MCP tools, and coding agents.
              </p>
            </Reveal>
          </div>

          <div
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            className="mt-9 grid gap-8 sm:mt-12 lg:grid-cols-[minmax(0,1.22fr)_minmax(0,1fr)] lg:items-stretch lg:gap-12"
          >
            <ol className="order-2 border-b border-[#dad7cf] lg:order-1">
              {ACCESS_PRINCIPLES.map((item, idx) => {
                const active = idx === activePrinciple;
                const Icon = item.icon;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => setActivePrinciple(idx)}
                      aria-pressed={active}
                      className={`relative grid w-full cursor-pointer grid-cols-[20px_minmax(0,1fr)] gap-x-3.5 gap-y-1 border-t border-[#dad7cf] py-4.5 text-left transition-colors duration-200 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#c2410c] sm:grid-cols-[22px_minmax(0,0.9fr)_minmax(0,1.25fr)] sm:gap-x-5 sm:py-5 ${
                        active ? "text-[#0d0d0c]" : "text-[#63615b] hover:text-[#0d0d0c]"
                      }`}
                    >
                      {active ? (
                        <motion.span
                          key={`${item.id}-${paused ? "p" : "r"}`}
                          aria-hidden="true"
                          initial={{ scaleX: reducedMotion || paused ? 1 : 0 }}
                          animate={{ scaleX: 1 }}
                          transition={
                            reducedMotion || paused
                              ? { duration: 0 }
                              : { duration: CYCLE_MS / 1000, ease: "linear" }
                          }
                          className="absolute inset-x-0 -top-px h-0.5 origin-left bg-[#ff7d42]"
                        />
                      ) : null}

                      <Icon
                        className={`mt-0.5 size-4.5 transition-colors ${
                          active ? "text-[#c2410c]" : "text-[#716e67]"
                        }`}
                        strokeWidth={1.6}
                        aria-hidden="true"
                      />
                      <span className="text-[16px] leading-[1.28] font-medium tracking-[-0.02em] sm:text-[17px]">
                        {item.title}
                      </span>
                      <span
                        className={`col-start-2 text-[14px] leading-normal sm:col-start-3 ${
                          active ? "text-[#3f3e3a]" : "text-[#63615b]"
                        }`}
                      >
                        {item.summary}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>

            {/* Full-height dark brushed cobalt-steel panel contrasting against alabaster */}
            <div className="relative isolate order-1 flex min-h-95 flex-col justify-center overflow-hidden rounded-[20px] border border-[#0d0d0c]/15 p-5 shadow-[0_24px_55px_-28px_rgba(13,13,12,0.5)] sm:min-h-105 sm:p-7 lg:order-2 lg:h-full lg:p-8">
              <OrganicMist palette="cobalt-steel" metallic grain={0.06} seed={5.2} />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-8 top-0 z-10 h-px bg-linear-to-r from-transparent via-white/35 to-transparent"
              />

              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={principle.id}
                  initial={reducedMotion ? false : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? undefined : { opacity: 0, y: -8 }}
                  transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                  className="relative z-10 flex h-full flex-col justify-between rounded-2xl border border-white/14 bg-[#0b0e14]/94 p-5 shadow-[0_24px_50px_-20px_rgba(0,0,0,0.95)] backdrop-blur-md sm:p-6 lg:p-7"
                >
                  <div>
                    <div className="flex items-center justify-between gap-3 border-b border-white/8 pb-4">
                      <span className="inline-flex min-w-0 items-center gap-2.5 text-[15px] font-medium text-white sm:text-[16px]">
                        <PrincipleIcon
                          className="size-4.5 shrink-0 text-[#ff7d42]"
                          strokeWidth={1.7}
                          aria-hidden="true"
                        />
                        <span className="truncate">{principle.title}</span>
                      </span>
                      <span className="shrink-0 rounded-full bg-white/8 px-2.5 py-1 font-mono text-xs text-white/90">
                        {principle.badge}
                      </span>
                    </div>

                    <div className="mt-4 flex items-center justify-between gap-2 text-xs text-[#a4a29c]">
                      <span>{principle.target}</span>
                      <span className="font-mono tabular-nums text-white/75">
                        0{activePrinciple + 1} / 0{ACCESS_PRINCIPLES.length}
                      </span>
                    </div>

                    <ul className="mt-4 divide-y divide-white/8">
                      {principle.rows.map((row) => (
                        <li
                          key={row.label}
                          className="flex items-center justify-between gap-3 py-3.5 text-[13px] sm:py-4 sm:text-[14px]"
                        >
                          <span className="min-w-0 truncate text-white/88">{row.label}</span>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-xs ${
                              row.active
                                ? "bg-status-ok/15 text-status-ok"
                                : "bg-white/7 text-white/65"
                            }`}
                          >
                            <span
                              className={`size-1.5 rounded-full ${
                                row.active ? "bg-status-ok" : "bg-white/40"
                              }`}
                            />
                            {row.state}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <p className="mt-5 border-t border-white/8 pt-4 text-[13px] leading-relaxed text-white/72">
                    {principle.footer}
                  </p>
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </div>
      </section>

      {/* 6. DARK — Borderless editorial run matrix */}
      <section aria-labelledby="matrix-title" className="bg-[#0d0d0e] py-16 text-foreground sm:py-24 lg:py-28">
        <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-8">
            <h2
              id="matrix-title"
              className="max-w-135 text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
            >
              <BurnHeading text="What each integration does in a run" />
            </h2>
            <Reveal delay={0.05}>
              <p className="max-w-100 text-[15px] leading-[1.6] text-pretty text-muted-foreground sm:text-[17px]">
                Every trigger, read, and write declared before you connect—and recorded on
                every run.
              </p>
            </Reveal>
          </div>

          <div
            role="table"
            aria-labelledby="matrix-title"
            className="mt-10 border-t border-white/25 sm:mt-12 lg:border-t-0"
          >
            <div
              role="row"
              className="hidden grid-cols-[minmax(0,1.6fr)_minmax(0,2.6fr)_minmax(0,2.6fr)_minmax(0,2.8fr)] gap-8 border-b border-white/25 pb-3.5 text-xs font-medium text-muted-foreground lg:grid"
            >
              <span role="columnheader">Tool</span>
              <span role="columnheader">Starts runs</span>
              <span role="columnheader">Stepfield reads</span>
              <span role="columnheader" className="text-foreground">
                Stepfield writes
              </span>
            </div>

            <div role="rowgroup">
              {RUN_MATRIX.map((row) => (
                <div
                  key={row.id}
                  role="row"
                  className="grid gap-3 border-b border-white/10 py-6 text-[15px] leading-[1.55] lg:grid-cols-[minmax(0,1.6fr)_minmax(0,2.6fr)_minmax(0,2.6fr)_minmax(0,2.8fr)] lg:items-start lg:gap-8 lg:py-7"
                >
                  <div
                    role="rowheader"
                    className="flex items-center gap-2.5 font-medium text-foreground"
                  >
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-foreground/90">
                      {row.marks.map((id) => (
                        <BrandMark key={id} id={id} className="size-4.5" />
                      ))}
                    </span>
                    <span>{row.label}</span>
                  </div>

                  <p role="cell" className="text-foreground/65">
                    <span className="mb-1 block text-xs font-medium text-muted-foreground lg:hidden">
                      Starts runs
                    </span>
                    {row.triggers}
                  </p>
                  <p role="cell" className="text-foreground/65">
                    <span className="mb-1 block text-xs font-medium text-muted-foreground lg:hidden">
                      Stepfield reads
                    </span>
                    {row.reads}
                  </p>
                  <p role="cell" className="text-foreground">
                    <span className="mb-1 block text-xs font-medium text-accent-ink lg:hidden">
                      Stepfield writes
                    </span>
                    {row.writes}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <p className="mt-6 flex items-center gap-2 text-[14px] text-muted-foreground">
            <Lock className="size-4 shrink-0 text-accent" strokeWidth={1.6} aria-hidden="true" />
            <span>Every read and write is logged in the run&apos;s audit trail.</span>
          </p>
        </div>
      </section>

      {/* 7. LIGHT — Integrations FAQ (crisp white accordions on warm alabaster) */}
      <section
        aria-labelledby="int-faq-title"
        className="sf-light-band bg-[#f6f5f2] py-16 text-[#0d0d0c] sm:py-24 lg:py-28"
      >
        <div className="mx-auto grid w-full max-w-300 gap-8 px-5 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16 lg:px-10">
          <div>
            <h2
              id="int-faq-title"
              className="text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance text-[#0d0d0c]"
            >
              <BurnHeading text="Questions about integrations" />
            </h2>
            <Reveal delay={0.05}>
              <p className="mt-4 max-w-105 text-[15px] leading-[1.6] text-pretty text-[#55534e] sm:text-[17px]">
                Need a connector prioritized for your deployment host, database, or
                analytics tool? Tell us what you run today.
              </p>
            </Reveal>
          </div>

          <div className="flex flex-col gap-3">
            {INTEGRATION_FAQS.map((item, idx) => {
              const isOpen = openFaq === idx;
              const panelId = `${faqBaseId}-int-faq-${idx}`;
              const btnId = `${faqBaseId}-int-btn-${idx}`;
              return (
                <div
                  key={item.q}
                  className="overflow-hidden rounded-[20px] border border-[#e3e0d9] bg-white transition-colors duration-200 hover:border-[#0d0d0c]/30"
                >
                  <h3>
                    <button
                      id={btnId}
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="flex w-full cursor-pointer items-center justify-between gap-4 px-5 py-4.5 text-left text-[15px] leading-snug font-medium text-[#0d0d0c] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#c2410c] sm:px-6 sm:py-5 sm:text-[16px]"
                    >
                      <span>{item.q}</span>
                      <Plus
                        className={`size-5 shrink-0 text-[#5f5d57] transition-transform duration-300 ease-sf ${
                          isOpen ? "rotate-45 text-[#c2410c]" : ""
                        }`}
                        strokeWidth={1.6}
                        aria-hidden="true"
                      />
                    </button>
                  </h3>

                  <AnimatePresence initial={false}>
                    {isOpen ? (
                      <motion.div
                        id={panelId}
                        role="region"
                        aria-labelledby={btnId}
                        initial={reducedMotion ? false : { height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={reducedMotion ? undefined : { height: 0, opacity: 0 }}
                        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                        className="overflow-hidden"
                      >
                        <p className="px-5 pb-5 text-[15px] leading-[1.6] text-pretty text-[#4e4c47] sm:px-6 sm:pb-6">
                          {item.a}
                        </p>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 8. DARK — Closing CTA + dark SiteFooter */}
      <ClosingCtaSection />
    </>
  );
}
