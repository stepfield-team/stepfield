"use client";

import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { GitCommitHorizontal } from "@stepfield/icons/GitCommitHorizontal";
import { McpAgent } from "@stepfield/icons/McpAgent";
import ArrowRight from "reicon-react/icons/ArrowRight";
import Bell from "reicon-react/icons/Bell";
import Radio from "reicon-react/icons/Radio";
import ShieldCheck from "reicon-react/icons/ShieldCheck";

interface MiniStage {
  id: string;
  kind: string;
  title: string;
  sub: string;
  metaLabel: string;
  metaValue: string;
  dotColor: string;
  iconColor: string;
  final?: boolean;
  icon: typeof Radio;
}

/**
 * Same 5 ordered stages from PipelineSection
 * ("Every incident starts, diagnoses, and closes the same way").
 */
const INCIDENT_STAGES: MiniStage[] = [
  {
    id: "watch",
    kind: "Connect",
    title: "Read-only sync",
    sub: "17 cloud & telemetry APIs",
    metaLabel: "Scope",
    metaValue: "Read-only",
    dotColor: "#7fb2f0",
    iconColor: "#7fb2f0",
    icon: Radio,
  },
  {
    id: "trace",
    kind: "Map",
    title: "Live infra board",
    sub: "Visual stack topology",
    metaLabel: "Nodes",
    metaValue: "Apps & DBs",
    dotColor: "#ffa273",
    iconColor: "#ff9460",
    icon: GitCommitHorizontal,
  },
  {
    id: "correlate",
    kind: "Correlate",
    title: "Release trace",
    sub: "Links spikes to commits",
    metaLabel: "Source",
    metaValue: "PR #418",
    dotColor: "#f5b942",
    iconColor: "#f5b942",
    icon: Bell,
  },
  {
    id: "agent",
    kind: "Remote MCP",
    title: "Agent context",
    sub: "Claude Code / Codex",
    metaLabel: "Access",
    metaValue: "Read-only",
    dotColor: "#d8dce3",
    iconColor: "#e2e6ed",
    icon: McpAgent,
  },
  {
    id: "audit",
    kind: "Audit",
    title: "Immutable record",
    sub: "Every read & sync logged",
    metaLabel: "Audit",
    metaValue: "#8841",
    dotColor: "#00bb7f",
    iconColor: "#00bb7f",
    final: true,
    icon: ShieldCheck,
  },
];

// Geometry constants so the marquee starts centered on stage 0 and stops centered on stage 4
// regardless of whether the card is 282px (desktop), 350px (mobile), or 696px (tablet).
const CARD_W = 154;
const RAIL_W = 24;
const STRIDE = CARD_W + RAIL_W; // 178px
const START_X = -(CARD_W / 2); // -77px
const END_X = -(4 * STRIDE + CARD_W / 2); // -789px

/**
 * Featured visual promo card for the desktop Platform mega menu and the
 * bottom of the expanded mobile navigation pill. Plays a slow one-shot
 * horizontal flow across the 5 incident-pipeline nodes and rests on
 * "Human sign-off".
 */
export function PlatformNavCard({
  onNavigate,
  compact = false,
  className = "",
}: {
  onNavigate?: () => void;
  compact?: boolean;
  className?: string;
}) {
  const reducedMotion = Boolean(useReducedMotion());

  return (
    <Link
      href="/platform"
      onClick={onNavigate}
      style={{
        backgroundColor: "#090c12",
        backgroundImage:
          "linear-gradient(180deg, #5679a1 0%, #2c4565 34%, #101826 68%, #090c12 100%)",
        backgroundClip: "padding-box",
      }}
      className={`group/promo relative isolate flex flex-col justify-between overflow-hidden rounded-[18px] border border-white/14 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_18px_40px_-16px_rgba(0,0,0,0.8)] transition-[border-color,box-shadow,transform] duration-250 hover:border-white/40 hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.34),0_24px_48px_-14px_rgba(0,0,0,0.9)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
        compact ? "min-h-47" : "h-full min-h-62"
      } ${className}`}
    >
      {/* Subtle diagonal anodized light sheen + top rim highlight */}
      <span
        aria-hidden="true"
        style={{
          background:
            "linear-gradient(135deg, rgba(255,255,255,0.2) 0%, rgba(255,255,255,0.03) 40%, transparent 65%)",
        }}
        className="pointer-events-none absolute inset-0 z-0 transition-opacity duration-300 group-hover/promo:opacity-100"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-8 top-0 z-20 h-px bg-linear-to-r from-transparent via-white/55 to-transparent"
      />

      {/* Slow one-shot incident pipeline marquee that stops centered on "Human sign-off" */}
      <div
        aria-hidden="true"
        className={`relative z-10 w-full overflow-hidden mask-[linear-gradient(to_right,transparent_0%,black_12%,black_88%,transparent_100%)] ${
          compact ? "pt-4 pb-1" : "pt-6 pb-2"
        }`}
      >
        <motion.div
          style={{ marginLeft: "50%" }}
          initial={reducedMotion ? { x: END_X } : { x: START_X }}
          animate={{ x: END_X }}
          transition={
            reducedMotion
              ? { duration: 0 }
              : {
                  duration: 14,
                  delay: 0.45,
                  ease: [0.32, 0.08, 0.24, 1],
                }
          }
          className="flex w-max items-center"
        >
          {INCIDENT_STAGES.map((stage, idx) => {
            const Icon = stage.icon;
            return (
              <div key={stage.id} className="flex shrink-0 items-center">
                <div
                  style={{ width: `${CARD_W}px` }}
                  className={`shrink-0 rounded-xl border bg-[#0d1016]/94 p-2.5 backdrop-blur-xl ${
                    stage.final
                      ? "border-[#00bb7f]/45 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_14px_30px_-10px_rgba(0,0,0,0.9)]"
                      : "border-white/16 shadow-[inset_0_1px_0_rgba(255,255,255,0.1),0_12px_26px_-12px_rgba(0,0,0,0.85)]"
                  }`}
                >
                  <div className="flex items-center justify-between border-b border-white/8 pb-1.5">
                    <span className="inline-flex items-center gap-1.5 text-xs text-white/70">
                      <Icon
                        className="size-3"
                        style={{ color: stage.iconColor }}
                        strokeWidth={1.75}
                      />
                      <span className="truncate">{stage.kind}</span>
                    </span>
                    <span
                      style={{ backgroundColor: stage.dotColor }}
                      className="size-1.5 rounded-full"
                    />
                  </div>

                  <p className="mt-2 truncate font-semibold text-white text-xs/tight">
                    {stage.title}
                  </p>
                  <p className="mt-0.5 truncate text-white/55 text-xs/tight">
                    {stage.sub}
                  </p>

                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/7 pt-1.5 font-mono text-xs">
                    <span className="text-white/45">{stage.metaLabel}</span>
                    <span
                      className={
                        stage.final
                          ? "text-[#4ee2a8]"
                          : idx === 1
                            ? "text-[#ffa273]"
                            : "text-white/85"
                      }
                    >
                      {stage.metaValue}
                    </span>
                  </div>
                </div>

                {idx < INCIDENT_STAGES.length - 1 ? (
                  <div
                    style={{ width: `${RAIL_W}px` }}
                    className="relative h-px shrink-0 bg-white/30"
                  >
                    <span className="absolute top-1/2 -left-0.75 size-1.5 -translate-y-1/2 rounded-full border border-white/50 bg-[#0d1016]" />
                    <span
                      style={{
                        backgroundColor:
                          idx === INCIDENT_STAGES.length - 2
                            ? "#00bb7f"
                            : "#ff7d42",
                      }}
                      className="absolute top-1/2 -right-0.75 size-1.5 -translate-y-1/2 rounded-full"
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </motion.div>
      </div>

      {/* Smooth opaque dark lower scrim bleeding past bottom/sides to prevent 1px subpixel seam */}
      <div
        aria-hidden="true"
        style={{
          background:
            "linear-gradient(180deg, transparent 0%, rgba(9,12,18,0.72) 40%, #090c12 86%, #090c12 100%)",
        }}
        className="pointer-events-none absolute -inset-x-0.5 -bottom-0.5 z-10 h-[58%]"
      />

      {/* Bottom text & compact white Explore pill CTA */}
      <div
        className={`relative z-20 ${
          compact
            ? "flex flex-col items-start gap-2.5 px-4 pt-1 pb-4 min-[360px]:flex-row min-[360px]:items-end min-[360px]:justify-between"
            : "flex items-end justify-between gap-3 px-4 pt-1.5 pb-4"
        }`}
      >
        <div className="min-w-0">
          <p
            className={`font-medium tracking-tight text-white ${
              compact ? "text-base/snug" : "text-[17px] leading-tight"
            }`}
          >
            Platform overview
          </p>
          <p
            className={`mt-1 text-xs leading-[1.45] text-[#c7d0dc] ${
              compact ? "max-w-51.25" : "max-w-55"
            }`}
          >
            Read-only production intelligence &amp; unified analytics.
          </p>
        </div>
        <span className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[#f6f5f2] px-3.5 text-xs font-medium text-[#0a0a09] shadow-sm transition-[background-color,transform] duration-200 group-hover/promo:scale-[1.03] group-hover/promo:bg-white">
          <span>Explore</span>
          <ArrowRight
            className="size-3.5 transition-transform duration-250 group-hover/promo:translate-x-0.5"
            strokeWidth={1.8}
            aria-hidden="true"
          />
        </span>
      </div>
    </Link>
  );
}
