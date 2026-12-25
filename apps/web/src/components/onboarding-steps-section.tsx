"use client";

import { useRef, useState } from "react";
import { motion, useReducedMotion, useScroll, useTransform } from "motion/react";
import Bell from "reicon-react/icons/Bell";
import Check from "reicon-react/icons/Check";
import ChevronDown from "reicon-react/icons/ChevronDown";
import Copy from "reicon-react/icons/Copy";
import Lock from "reicon-react/icons/Lock";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import TerminalSquare from "reicon-react/icons/TerminalSquare";
import { BrandMark, type BrandMarkId } from "./provider-marks";
import { BurnHeading } from "./burn-heading";
import { Reveal } from "./reveal";

interface PolicyToggle {
  id: string;
  title: string;
  desc: string;
  defaultOn: boolean;
}

const MCP_POLICIES: PolicyToggle[] = [
  {
    id: "read-logs",
    title: "Read live logs & topology",
    desc: "Claude Code, Codex, and Cursor stream redacted logs and board state",
    defaultOn: true,
  },
  {
    id: "analytics",
    title: "Query unified analytics & spend",
    desc: "Inspect deploys, traffic, Sentry errors, uptime, and spend rollups",
    defaultOn: true,
  },
  {
    id: "release-trace",
    title: "Correlate incidents to commits",
    desc: "Trace open incidents back to recent release SHAs automatically",
    defaultOn: true,
  },
  {
    id: "direct-write",
    title: "Write access & env var reads",
    desc: "Not supported — Stepfield is strictly read-only across all connectors",
    defaultOn: false,
  },
];

const PROVIDER_CHIPS: { id: BrandMarkId; name: string }[] = [
  { id: "github", name: "GitHub" },
  { id: "vercel", name: "Vercel" },
  { id: "railway", name: "Railway" },
  { id: "supabase", name: "Supabase" },
  { id: "upstash", name: "Upstash" },
  { id: "sentry", name: "Sentry" },
];

function PinnedStackCard({
  index,
  total,
  stickyTop,
  reduced,
  children,
}: {
  index: number;
  total: number;
  stickyTop: string;
  reduced: boolean;
  children: React.ReactNode;
}) {
  const cardRef = useRef<HTMLLIElement>(null);
  const { scrollYProgress } = useScroll({
    target: cardRef,
    offset: ["start start", "end start"],
  });

  const isLast = index === total - 1;
  const targetScale = isLast ? 1 : 0.94 + index * 0.025;
  const scale = useTransform(scrollYProgress, [0, 1], [1, targetScale]);

  return (
    <li
      ref={cardRef}
      style={{ top: stickyTop }}
      className="lg:sticky"
    >
      <motion.article
        style={reduced || isLast ? undefined : { scale }}
        className="relative grid origin-top gap-2.5 overflow-hidden rounded-[28px] border border-white/11 bg-linear-to-b from-[#1a1b1f] via-[#151619] to-[#111214] p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_28px_70px_-24px_rgba(0,0,0,0.88)] sm:rounded-4xl lg:h-130 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-3 lg:p-3"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-12 top-0 z-10 h-px bg-linear-to-r from-transparent via-white/35 to-transparent"
        />
        {children}
      </motion.article>
    </li>
  );
}

export function OnboardingStepsSection() {
  const reduced = Boolean(useReducedMotion());
  const [copied, setCopied] = useState(false);
  const [policies, setPolicies] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(MCP_POLICIES.map((p) => [p.id, p.defaultOn]))
  );

  const togglePolicy = (id: string) => {
    setPolicies((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopy = () => {
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const activeGuardCount = Object.entries(policies).filter(([id, val]) =>
    id === "direct-write" ? !val : val
  ).length;

  return (
    <section
      id="rollout"
      aria-labelledby="rollout-title"
      className="scroll-mt-24 py-14 sm:py-20 lg:py-24"
    >
      <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
        {/* Consistent left-aligned section header matching Operating Model, Platform Hub, and Pipeline */}
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <h2
            id="rollout-title"
            className="max-w-135 text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
          >
            <BurnHeading text="Connected in minutes, zero migration" />
          </h2>
          <Reveal delay={0.05}>
            <p className="max-w-100 text-[15px] leading-[1.6] text-pretty text-muted-foreground sm:text-[17px]">
              Keep your apps and databases right where they run. Map live infrastructure
              onto one board and wire your coding agents over read-only MCP.
            </p>
          </Reveal>
        </div>

        {/* Arclight pinned stacking cards (lg:sticky with subtle depth scale) */}
        <ol className="mt-12 flex flex-col gap-5 sm:mt-14 lg:gap-7">
          {/* Card 01 — Connect your existing providers */}
          <PinnedStackCard index={0} total={3} stickyTop="96px" reduced={reduced}>
            <div className="flex flex-col px-4 py-5 sm:px-7 sm:pt-7 lg:px-9 lg:py-10">
              <span className="inline-flex size-9 items-center justify-center rounded-full border border-white/12 bg-[#1e2025] font-mono text-xs font-medium text-foreground/85 tabular-nums shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
                01
              </span>
              <h3 className="mt-6 text-[clamp(1.5rem,2.4vw,2rem)] leading-[1.12] font-medium tracking-[-0.03em] text-balance text-foreground">
                Connect your existing providers
              </h3>
              <p className="mt-3.5 max-w-105 text-[15px] leading-[1.6] text-pretty text-muted-foreground sm:text-[16px]">
                Authorize GitHub, Vercel, Render, Railway, Supabase, Neon, and Cloudflare
                DNS with minimal read-only OAuth or viewer tokens. Map your live stack on
                one board with zero lock-in.
              </p>

              <ul className="mt-8 flex flex-col gap-3 text-foreground/90 text-sm/snug lg:mt-auto">
                {[
                  "Zero hosting or database migration required",
                  "Auto-discovers live services, deployments, and DNS/TLS health",
                  "Strictly read-only scopes — never requests writes or env vars",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <Check
                      className="mt-0.5 size-4 shrink-0 text-accent"
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Recessed Arclight dark showcase well with masked 28x28 grid */}
            <div className="relative flex min-h-90 items-center justify-center overflow-hidden rounded-[22px] border border-white/7 bg-background px-5 py-10 sm:px-8">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,var(--color-border)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-border)_1px,transparent_1px)] bg-size-[28px_28px] opacity-55 mask-[radial-gradient(ellipse_at_center,black_22%,transparent_78%)]"
              />

              <div className="relative w-full max-w-99">
                <div className="rounded-2xl border border-white/11 bg-linear-to-b from-[#1a1b1f] to-[#131417] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_26px_60px_-18px_rgba(0,0,0,0.9)]">
                  <p className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                    Connect stack to acme-prod
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Authorize providers via read-only OAuth or viewer tokens.
                  </p>

                  {/* Provider chip tray (Arclight Invite chip tray craft) */}
                  <div className="mt-4 flex flex-wrap gap-1.5 rounded-xl border border-white/6 bg-[#0c0d0f] p-2.5">
                    {PROVIDER_CHIPS.map((p) => (
                      <span
                        key={p.id}
                        className="inline-flex h-7 items-center gap-1.5 rounded-full border border-white/10 bg-[#18191d] px-2.5 text-xs font-medium text-foreground"
                      >
                        <BrandMark id={p.id} className="size-3.5 text-foreground/90" />
                        <span>{p.name}</span>
                      </span>
                    ))}
                  </div>

                  {/* Scope selector row */}
                  <div className="mt-3 flex items-center justify-between rounded-xl border border-white/7 bg-[#0e0f12] px-3 py-2 text-xs">
                    <span className="text-muted-foreground">Access scope</span>
                    <span className="inline-flex items-center gap-1 font-medium text-status-ok">
                      Read-only · zero writes
                      <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    </span>
                  </div>

                  {/* Webhook / connect link bar */}
                  <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-white/7 bg-[#0e0f12] py-1.5 pr-1.5 pl-3 text-xs">
                    <span className="truncate font-mono text-muted-foreground">
                      stepfield.dev/connect/acme-prod
                    </span>
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-white/10 bg-[#1a1c21] px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:border-white/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      {copied ? (
                        <>
                          <Check className="size-3 text-status-ok" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="size-3" aria-hidden="true" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>

                  <div className="mt-4 flex h-10 items-center justify-center rounded-xl bg-[#f6f5f2] text-xs font-semibold text-[#0a0a09]">
                    Map 6 connected services
                  </div>
                </div>

                {/* Floating overlapping status pill (exact Arclight micro-badge detail) */}
                <div className="mt-3 inline-flex items-center gap-2 rounded-full border border-white/14 bg-[#181a1f]/95 px-3 py-1.5 text-xs font-medium text-foreground shadow-xl backdrop-blur-md sm:absolute sm:-right-3 sm:-bottom-4 sm:mt-0">
                  <span className="size-2 rounded-full bg-status-ok" />
                  <span>14 live streams synced</span>
                </div>
              </div>
            </div>
          </PinnedStackCard>

          {/* Card 02 — Govern coding agents over Remote MCP */}
          <PinnedStackCard index={1} total={3} stickyTop="114px" reduced={reduced}>
            <div className="flex flex-col px-4 py-5 sm:px-7 sm:pt-7 lg:px-9 lg:py-10">
              <span className="inline-flex size-9 items-center justify-center rounded-full border border-white/12 bg-[#1e2025] font-mono text-xs font-medium text-foreground/85 tabular-nums shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
                02
              </span>
              <h3 className="mt-6 text-[clamp(1.5rem,2.4vw,2rem)] leading-[1.12] font-medium tracking-[-0.03em] text-balance text-foreground">
                Give coding agents safe Remote MCP context
              </h3>
              <p className="mt-3.5 max-w-105 text-[15px] leading-[1.6] text-pretty text-muted-foreground sm:text-[16px]">
                Point Claude Code, Codex, and Cursor at one read-only Remote MCP endpoint.
                Agents read live logs, release traces, analytics, and spend—without ever
                holding raw cloud keys.
              </p>

              <ul className="mt-8 flex flex-col gap-3 text-foreground/90 text-sm/snug lg:mt-auto">
                {[
                  "One Remote MCP endpoint across terminal & IDE agents",
                  "Strictly read-only OAuth 2.1 + CIMD scopes with instant revocation",
                  "Zero raw Vercel, Render, Railway, or Postgres secrets in local .env",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <Check
                      className="mt-0.5 size-4 shrink-0 text-accent"
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="relative flex min-h-90 items-center justify-center overflow-hidden rounded-[22px] border border-white/7 bg-background px-5 py-10 sm:px-8">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,var(--color-border)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-border)_1px,transparent_1px)] bg-size-[28px_28px] opacity-55 mask-[radial-gradient(ellipse_at_center,black_22%,transparent_78%)]"
              />

              <div className="relative w-full max-w-99">
                <div className="rounded-2xl border border-white/11 bg-linear-to-b from-[#1a1b1f] to-[#131417] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_26px_60px_-18px_rgba(0,0,0,0.9)]">
                  <div className="flex items-center justify-between gap-2 border-b border-white/7 pb-3">
                    <span className="inline-flex items-center gap-2 font-mono text-xs font-medium text-foreground">
                      <TerminalSquare className="size-3.5 text-accent" aria-hidden="true" />
                      api.stepfield.dev/mcp
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/4 px-2.5 py-0.5 text-xs text-muted-foreground">
                      <Lock className="size-3" aria-hidden="true" />
                      prod-strict
                    </span>
                  </div>

                  <ul className="mt-2.5 divide-y divide-white/6">
                    {MCP_POLICIES.map((item) => {
                      const on = Boolean(policies[item.id]);
                      return (
                        <li
                          key={item.id}
                          className="flex items-center justify-between gap-3 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-foreground">
                              {item.title}
                            </p>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {item.desc}
                            </p>
                          </div>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={on}
                            aria-label={item.title}
                            onClick={() => togglePolicy(item.id)}
                            className={`relative inline-flex h-6 w-10 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                              on ? "bg-accent" : "bg-white/12"
                            }`}
                          >
                            <span
                              className={`inline-block size-4.5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                                on ? "translate-x-4.75" : "translate-x-0.75"
                              }`}
                            />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>

                {/* Floating bottom-left policy progress card (Arclight Launch checklist card style) */}
                <div className="mt-3 flex items-center gap-3 rounded-xl border border-white/14 bg-[#181a1f]/95 px-3.5 py-2.5 shadow-xl backdrop-blur-md sm:absolute sm:-bottom-4 sm:-left-3 sm:mt-0 sm:w-58">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                    <ShieldCheck className="size-3.5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-foreground">Guardrails</span>
                      <span className="font-mono text-muted-foreground">
                        {activeGuardCount}/4
                      </span>
                    </div>
                    <span className="mt-1.5 block h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <span
                        style={{ width: `${(activeGuardCount / 4) * 100}%` }}
                        className="block h-full rounded-full bg-accent transition-[width] duration-300"
                      />
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </PinnedStackCard>

          {/* Card 03 — Approve fixes with full release evidence */}
          <PinnedStackCard index={2} total={3} stickyTop="132px" reduced={reduced}>
            <div className="flex flex-col px-4 py-5 sm:px-7 sm:pt-7 lg:px-9 lg:py-10">
              <span className="inline-flex size-9 items-center justify-center rounded-full border border-white/12 bg-[#1e2025] font-mono text-xs font-medium text-foreground/85 tabular-nums shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
                03
              </span>
              <h3 className="mt-6 text-[clamp(1.5rem,2.4vw,2rem)] leading-[1.12] font-medium tracking-[-0.03em] text-balance text-foreground">
                Inspect every release with unified analytics
              </h3>
              <p className="mt-3.5 max-w-105 text-[15px] leading-[1.6] text-pretty text-muted-foreground sm:text-[16px]">
                See combined metrics across all projects or isolate one app—tying
                deployments, live logs, error spikes, traffic, uptime, and spend into one
                clear operational timeline.
              </p>

              <ul className="mt-8 flex flex-col gap-3 text-foreground/90 text-sm/snug lg:mt-auto">
                {[
                  "Correlates 502 spikes, slow builds, and spend shifts to commits",
                  "Combined workspace dashboard plus per-project drill-down",
                  "Immutable audit trail for solo builders, teams, and agencies",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <Check
                      className="mt-0.5 size-4 shrink-0 text-accent"
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="relative flex min-h-90 items-center justify-center overflow-hidden rounded-[22px] border border-white/7 bg-background px-5 py-10 sm:px-8">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,var(--color-border)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-border)_1px,transparent_1px)] bg-size-[28px_28px] opacity-55 mask-[radial-gradient(ellipse_at_center,black_22%,transparent_78%)]"
              />

              <div className="relative w-full max-w-99">
                {/* Floating top-right sentinel notification chip (Arclight Owners reminded chip style) */}
                <div className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-white/14 bg-[#181a1f]/95 px-3 py-1.5 text-xs text-foreground shadow-xl backdrop-blur-md sm:absolute sm:-top-5 sm:-right-3 sm:mb-0">
                  <Bell className="size-3.5 text-accent" aria-hidden="true" />
                  <span>Release trace ready</span>
                </div>

                <div className="rounded-2xl border border-white/11 bg-linear-to-b from-[#1a1b1f] to-[#131417] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_26px_60px_-18px_rgba(0,0,0,0.9)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-status-ok/15 px-2.5 py-0.5 text-xs font-medium text-status-ok">
                      <Check className="size-3 text-status-ok" strokeWidth={2.2} aria-hidden="true" />
                      Correlated
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">
                      Trace #8841
                    </span>
                  </div>

                  <p className="mt-3.5 font-semibold tracking-[-0.015em] text-foreground text-base/snug">
                    core-api 502 spike isolated to PR #418
                  </p>
                  <p className="mt-1 font-mono text-xs text-muted-foreground">
                    Inspected read-only via Claude Code MCP
                  </p>

                  <ul className="mt-4 space-y-2.5 border-t border-white/7 pt-3.5 text-xs text-foreground/90">
                    {[
                      "Vercel, Railway, and Supabase timelines joined automatically",
                      "Redacted build and runtime logs streamed live via SSE",
                      "Zero write credentials or env secrets accessed",
                    ].map((check) => (
                      <li key={check} className="flex items-center gap-2.5">
                        <span className="flex size-4.5 shrink-0 items-center justify-center rounded-md bg-accent text-[#0a0a09]">
                          <Check className="size-3" strokeWidth={2.5} aria-hidden="true" />
                        </span>
                        <span>{check}</span>
                      </li>
                    ))}
                  </ul>

                  <p className="mt-4 border-t border-white/6 pt-3 font-mono text-xs text-muted-foreground">
                    Recorded in audit.audit_events · 14:22 UTC
                  </p>
                </div>
              </div>
            </div>
          </PinnedStackCard>
        </ol>
      </div>
    </section>
  );
}
