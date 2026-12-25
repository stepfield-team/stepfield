"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { McpAgent } from "@stepfield/icons/McpAgent";
import ArrowRight from "reicon-react/icons/ArrowRight";
import Bell from "reicon-react/icons/Bell";
import Check from "reicon-react/icons/Check";
import { OrganicMist, type MistPalette } from "./organic-mist";
import { BurnHeading } from "./burn-heading";
import { Reveal } from "./reveal";

interface StageStep {
  id: string;
  tab: string;
  shortTab: string;
  title: string;
  subtitle: string;
  badge: string;
  caption: string;
  railProgress: number;
  palette: MistPalette;
  icon: typeof Bell;
}

const STAGES: StageStep[] = [
  {
    id: "detect",
    tab: "Sync & correlate",
    shortTab: "Correlate",
    title: "18 webhook 502s traced to PR #418",
    subtitle: "Pooler saturated 3m post-deploy · live logs correlated",
    badge: "Synced",
    caption:
      "Stepfield pulls live deployments, build/runtime logs, and error spikes across clouds and ties them to the exact commit.",
    railProgress: 0.24,
    palette: "titanium",
    icon: Bell,
  },
  {
    id: "diagnose",
    tab: "Inspect via MCP",
    shortTab: "Diagnose",
    title: "Claude Code inspected live trace via MCP",
    subtitle: "Read redacted logs & topology over api.stepfield.dev/mcp",
    badge: "Read-only",
    caption:
      "Coding agents inspect live production over read-only Remote MCP without holding raw cloud tokens or touching prod.",
    railProgress: 0.78,
    palette: "cobalt-steel",
    icon: McpAgent,
  },
  {
    id: "verify",
    tab: "Verify recovery",
    shortTab: "Verify",
    title: "Shipped fix in Git · 0% 502s verified",
    subtitle: "Clean production metrics across clouds · audit #8841",
    badge: "Healthy",
    caption:
      "Ship fixes through your own Git and CI workflow while Stepfield verifies recovery across logs, uptime, and analytics.",
    railProgress: 0.94,
    palette: "steel-teal",
    icon: Check,
  },
];

const RAIL_POINTS = [
  { label: "Sync stack", left: "7%", threshold: 0.08 },
  { label: "Correlate", left: "22%", threshold: 0.23 },
  { label: "Read via MCP", left: "78%", threshold: 0.76 },
  { label: "Verify prod", left: "93%", threshold: 0.92 },
];

const AUTO_MS = 5200;
const SPRING = { type: "spring" as const, stiffness: 360, damping: 32 };

export function OperatingModelSection() {
  const reducedMotion = Boolean(useReducedMotion());
  const tabGroupId = useId();
  const [activeIdx, setActiveIdx] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (reducedMotion || paused) return;
    const timer = window.setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % STAGES.length);
    }, AUTO_MS);
    return () => window.clearInterval(timer);
  }, [reducedMotion, paused]);

  const current = STAGES[activeIdx] ?? STAGES[0];
  const Icon = current.icon;

  return (
    <section
      id="platform"
      aria-labelledby="operating-model-title"
      className="scroll-mt-24 py-14 sm:py-20 lg:py-24"
    >
      <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <h2
            id="operating-model-title"
            className="text-[clamp(1.875rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
          >
            <BurnHeading
              segments={[
                { text: "Every cloud in one view" },
                { text: ".", className: "text-accent", attachPrev: true, breakAfter: "" },
                { text: "Zero write risk" },
                { text: ".", className: "text-accent", attachPrev: true },
              ]}
            />
          </h2>
          <Reveal delay={0.05}>
            <Link
              href="/pricing"
              className="group inline-flex items-center gap-1.5 text-sm font-medium text-foreground/85 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            >
              View pricing
              <ArrowRight
                className="size-4 transition-transform duration-300 group-hover:translate-x-0.5"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            </Link>
          </Reveal>
        </div>

        {/* Metallic alloy atmospheric stage with 3D stacked machined cards */}
        <Reveal delay={0.08} className="mt-9 sm:mt-12">
          <div
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            className="relative isolate flex min-h-105 flex-col items-center justify-center overflow-hidden rounded-3xl border border-white/14 px-4 py-10 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_24px_60px_-24px_rgba(0,0,0,0.75)] sm:min-h-125 sm:rounded-[28px] sm:px-10 sm:py-16 lg:min-h-135 lg:px-12 lg:py-20"
          >
            <OrganicMist palette={current.palette} metallic grain={0.095} seed={1.35} />
            {/* Tactile monochrome film grain overlay */}
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-5 size-full opacity-[0.22] mix-blend-overlay"
            >
              <filter id="sf-stage-grain">
                <feTurbulence
                  type="fractalNoise"
                  baseFrequency="0.82"
                  numOctaves="3"
                  stitchTiles="stitch"
                />
                <feColorMatrix type="saturate" values="0" />
              </filter>
              <rect width="100%" height="100%" filter="url(#sf-stage-grain)" />
            </svg>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-10 top-0 z-10 h-px bg-linear-to-r from-transparent via-white/45 to-transparent"
            />

            {/* Single-row responsive frosted pill tabs (never wraps awkwardly on mobile) */}
            <div
              role="tablist"
              aria-label="Stepfield operational loop"
              className="relative z-20 grid w-full max-w-110 grid-cols-3 gap-1.5 rounded-full border border-white/12 bg-black/40 p-1 backdrop-blur-md sm:inline-flex sm:w-auto sm:max-w-none sm:gap-2 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none"
            >
              {STAGES.map((stage, idx) => {
                const active = idx === activeIdx;
                return (
                  <button
                    key={stage.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setActiveIdx(idx);
                      setPaused(true);
                    }}
                    className={`relative flex h-9 cursor-pointer items-center justify-center overflow-hidden rounded-full px-2.5 text-xs font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:px-4 sm:text-[13px] ${
                      active
                        ? "text-[#0c0c0d]"
                        : "text-foreground/90 sm:bg-black/35 sm:backdrop-blur-md sm:hover:bg-black/50"
                    }`}
                  >
                    {active ? (
                      <motion.span
                        layoutId={tabGroupId}
                        transition={reducedMotion ? { duration: 0 } : SPRING}
                        className="absolute inset-0 rounded-full bg-[#f6f5f2] shadow-sm"
                      />
                    ) : null}
                    <span className="relative truncate sm:hidden">{stage.shortTab}</span>
                    <span className="relative hidden whitespace-nowrap sm:inline">
                      {stage.tab}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Mobile & tablet compact milestone bar (replaces desktop side rail cleanly) */}
            <div
              aria-hidden="true"
              className="relative z-10 mt-6 w-full max-w-120 lg:hidden"
            >
              <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/20">
                <motion.div
                  className="h-full rounded-full bg-white"
                  initial={false}
                  animate={{ width: `${current.railProgress * 100}%` }}
                  transition={
                    reducedMotion
                      ? { duration: 0 }
                      : { duration: 0.65, ease: [0.22, 1, 0.36, 1] }
                  }
                />
              </div>
              <div className="mt-2.5 grid grid-cols-4 gap-1 text-center">
                {RAIL_POINTS.map((pt) => {
                  const lit = current.railProgress >= pt.threshold;
                  return (
                    <span
                      key={pt.label}
                      className={`truncate rounded-full px-1.5 py-0.5 text-xs font-medium backdrop-blur-sm transition-colors duration-300 ${
                        lit
                          ? "bg-black/65 text-white"
                          : "bg-black/40 text-white/80"
                      }`}
                    >
                      {pt.label}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* Wide desktop milestone rail + 3D stacked high-contrast machined platinum card */}
            <div className="relative z-10 mt-7 flex w-full items-center justify-center sm:mt-10 lg:mt-12">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-1/2 hidden -translate-y-1/2 lg:block"
              >
                <div className="relative h-px w-full bg-white/25">
                  <motion.div
                    className="absolute inset-y-0 left-0 bg-white/85"
                    initial={false}
                    animate={{ width: `${current.railProgress * 100}%` }}
                    transition={
                      reducedMotion
                        ? { duration: 0 }
                        : { duration: 0.65, ease: [0.22, 1, 0.36, 1] }
                    }
                  />
                  {RAIL_POINTS.map((pt) => {
                    const lit = current.railProgress >= pt.threshold;
                    return (
                      <span
                        key={pt.label}
                        style={{ left: pt.left }}
                        className="absolute top-0 flex -translate-x-1/2 flex-col items-center"
                      >
                        <span
                          className={`-mt-1 size-2 rounded-full transition-colors duration-300 ${
                            lit
                              ? "bg-white shadow-[0_0_10px_rgba(255,255,255,0.85)]"
                              : "bg-white/40"
                          }`}
                        />
                        <span
                          className={`mt-3 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap backdrop-blur-sm transition-colors duration-300 ${
                            lit
                              ? "bg-black/65 text-white"
                              : "bg-black/50 text-white/90"
                          }`}
                        >
                          {pt.label}
                        </span>
                      </span>
                    );
                  })}
                </div>
              </div>

              <div className="relative w-full max-w-120 pb-6 sm:pb-7">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-5 top-7 bottom-0 rounded-2xl border border-white/20 bg-white/14 backdrop-blur-md sm:inset-x-6"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-2.5 top-3.5 bottom-3 rounded-2xl border border-white/35 bg-white/32 backdrop-blur-md sm:inset-x-3"
                />

                <AnimatePresence initial={false} mode="wait">
                  <motion.div
                    key={current.id}
                    initial={
                      reducedMotion ? false : { opacity: 0, y: 14, scale: 0.96 }
                    }
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={
                      reducedMotion
                        ? { opacity: 0 }
                        : { opacity: 0, y: -10, scale: 1.015 }
                    }
                    transition={
                      reducedMotion
                        ? { duration: 0 }
                        : { duration: 0.32, ease: [0.22, 1, 0.36, 1] }
                    }
                    className="relative flex flex-col gap-3 rounded-2xl border border-white/80 bg-[#eef0f3] bg-linear-to-b from-[#f8f9fb] via-[#eff1f4] to-[#e4e7ec] p-4.5 text-[#0c0d0f] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_26px_64px_-18px_rgba(0,0,0,0.72)] sm:flex-row sm:items-center sm:gap-4 sm:px-6 sm:py-5"
                  >
                    <div className="flex items-center justify-between gap-3 sm:contents">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-black/8 bg-linear-to-b from-[#ffffff] to-[#dfe3e8] text-[#14161a] shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] sm:size-11">
                        <Icon className="size-4.5" strokeWidth={1.7} aria-hidden="true" />
                      </span>
                      <span className="shrink-0 rounded-full border border-black/8 bg-linear-to-b from-[#eceff3] to-[#dde1e7] px-3 py-1 text-xs font-medium text-[#22262e] sm:order-last">
                        {current.badge}
                      </span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] leading-snug font-semibold tracking-[-0.015em] text-[#0c0d0f] sm:truncate">
                        {current.title}
                      </p>
                      <p className="mt-1 text-[13px] leading-snug text-[#4d525b] sm:truncate">
                        {current.subtitle}
                      </p>
                    </div>
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>

            <p className="relative z-10 mt-6 max-w-135 rounded-2xl bg-black/45 px-4 py-2 text-center font-medium text-white backdrop-blur-sm text-xs/relaxed sm:mt-10 sm:rounded-full sm:py-1.5 sm:text-sm lg:mt-12">
              {current.caption}
            </p>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
