"use client";

import { useState } from "react";
import { GitCommitHorizontal } from "@stepfield/icons/GitCommitHorizontal";
import { McpAgent } from "@stepfield/icons/McpAgent";
import Bell from "reicon-react/icons/Bell";
import Radio from "reicon-react/icons/Radio";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import { BurnHeading } from "./burn-heading";
import { Reveal } from "./reveal";

interface PipelineNode {
  id: string;
  phase: 0 | 1 | 2;
  kind: string;
  title: string;
  subtitle: string;
  rows: { label: string; value: string; accent?: boolean }[];
  icon: typeof Radio;
}

const PIPELINE_NODES: PipelineNode[] = [
  {
    id: "watch",
    phase: 0,
    kind: "Trigger",
    title: "Log sentinel",
    subtitle: "Streams 14 live hosts",
    rows: [
      { label: "Watches", value: "Logs & health" },
      { label: "Profile", value: "Monitor" },
    ],
    icon: Radio,
  },
  {
    id: "trace",
    phase: 0,
    kind: "Graph",
    title: "Release trace",
    subtitle: "Maps error to commit",
    rows: [
      { label: "Source", value: "PR #418", accent: true },
      { label: "Delta", value: "pool_max 64→40" },
    ],
    icon: GitCommitHorizontal,
  },
  {
    id: "agent",
    phase: 1,
    kind: "MCP Agent",
    title: "Draft rollback",
    subtitle: "Claude Code / Codex",
    rows: [
      { label: "Policy", value: "prod-strict" },
      { label: "Write", value: "Dry-run only" },
    ],
    icon: McpAgent,
  },
  {
    id: "gate",
    phase: 1,
    kind: "Condition",
    title: "Readiness gate",
    subtitle: "Parity & snapshot check",
    rows: [
      { label: "If pass", value: "Request sign-off" },
      { label: "Else", value: "Hold in dry-run" },
    ],
    icon: Bell,
  },
  {
    id: "approve",
    phase: 2,
    kind: "Action",
    title: "Human sign-off",
    subtitle: "Promotes & seals audit",
    rows: [
      { label: "Target", value: "core-api" },
      { label: "Audit", value: "Stream #8841", accent: true },
    ],
    icon: ShieldCheck,
  },
];

const PHASES = [
  {
    num: "01",
    title: "Detect & trace",
    body: "Always-on sentinel spots anomalies and binds them to the exact deploy.",
  },
  {
    num: "02",
    title: "Agents diagnose",
    body: "Coding agents read production over Remote MCP and verify a dry-run diff.",
  },
  {
    num: "03",
    title: "Human approves",
    body: "Named sign-off promotes the rollback and records an immutable audit trail.",
  },
];

export function PipelineSection() {
  const [selectedId, setSelectedId] = useState<string>("agent");
  const activeNode =
    PIPELINE_NODES.find((node) => node.id === selectedId) ?? PIPELINE_NODES[2];

  return (
    <section
      id="how-it-works"
      aria-labelledby="pipeline-title"
      className="scroll-mt-24 py-14 sm:py-20 lg:py-24"
    >
      <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <h2
            id="pipeline-title"
            className="max-w-145 text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
          >
            <BurnHeading text="Every incident starts, diagnoses, and closes the same way" />
          </h2>
          <Reveal delay={0.05}>
            <p className="max-w-100 text-[15px] leading-[1.6] text-pretty text-muted-foreground sm:text-[17px]">
              Every automated run states what triggered it, which agent inspected it, and
              who approved the production change.
            </p>
          </Reveal>
        </div>

        {/* Desktop compact Revolte-style 5-node horizontal workflow with connectors & dry-run return loop */}
        <Reveal delay={0.08} className="mt-10 hidden lg:block">
          <div className="relative">
            {/* Horizontal connecting spine + Approved badge between nodes 4 & 5 */}
            <svg
              aria-hidden="true"
              viewBox="0 0 1120 180"
              fill="none"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-x-0 top-0 h-44.5 w-full"
            >
              <line
                x1="100"
                y1="78"
                x2="1020"
                y2="78"
                stroke="rgba(246, 245, 242, 0.16)"
                strokeWidth="1.25"
              />
            </svg>

            <ol className="relative z-10 grid grid-cols-5 gap-4">
              {PIPELINE_NODES.map((node, idx) => {
                const Icon = node.icon;
                const active = node.id === selectedId;
                return (
                  <li key={node.id} className="relative">
                    {/* Small inline "Yes" / "Pass" connector pill between node 4 and 5 */}
                    {idx === 4 ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-16.75 -left-5.5 z-20 rounded-full border border-white/14 bg-[#16171a] px-1.5 py-0.5 font-mono text-xs text-foreground/85"
                      >
                        Yes
                      </span>
                    ) : null}

                    <button
                      type="button"
                      aria-pressed={active}
                      onMouseEnter={() => setSelectedId(node.id)}
                      onClick={() => setSelectedId(node.id)}
                      className={`flex h-full w-full cursor-pointer flex-col rounded-[14px] border p-3.5 text-left transition-[border-color,background-color,box-shadow] duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                        active
                          ? "border-white/30 bg-[#1a1b1f] shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_14px_30px_-16px_rgba(0,0,0,0.85)]"
                          : "border-white/8 bg-[#131417] hover:border-white/20 hover:bg-[#17181c]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-white/6 pb-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                          <Icon
                            className={`size-3.5 ${
                              active ? "text-accent" : "text-foreground/70"
                            }`}
                            strokeWidth={1.6}
                            aria-hidden="true"
                          />
                          {node.kind}
                        </span>
                        <span
                          aria-hidden="true"
                          className={`size-1.5 rounded-full ${
                            active ? "bg-accent" : "bg-white/20"
                          }`}
                        />
                      </div>

                      <div className="mt-2.5 flex items-start gap-2">
                        <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border border-white/8 bg-white/4 text-foreground/85">
                          <Icon className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <h3 className="truncate font-semibold text-foreground text-[13px]/4">
                            {node.title}
                          </h3>
                          <p className="mt-0.5 truncate text-muted-foreground text-xs/4">
                            {node.subtitle}
                          </p>
                        </div>
                      </div>

                      <dl className="mt-3 space-y-1 border-t border-white/6 pt-2.5 font-mono text-xs">
                        {node.rows.map((row) => (
                          <div
                            key={row.label}
                            className="flex items-center justify-between gap-2"
                          >
                            <dt className="truncate text-muted-foreground">
                              {row.label}
                            </dt>
                            <dd
                              className={`truncate ${
                                row.accent && active
                                  ? "text-accent-ink"
                                  : "text-foreground/85"
                              }`}
                            >
                              {row.value}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </button>
                  </li>
                );
              })}
            </ol>

            {/* Revolte-style dashed return loop beneath nodes 2 -> 4 */}
            <div className="relative h-12 w-full" aria-hidden="true">
              <svg
                viewBox="0 0 1120 48"
                fill="none"
                preserveAspectRatio="none"
                className="size-full"
              >
                <path
                  d="M 784 0 L 784 22 Q 784 32 774 32 L 346 32 Q 336 32 336 22 L 336 4"
                  stroke="rgba(246, 245, 242, 0.18)"
                  strokeWidth="1.25"
                  strokeDasharray="4 4"
                />
              </svg>
              <span className="absolute top-4.75 left-1/2 -translate-x-1/2 rounded-full border border-white/10 bg-[#131417] px-3 py-0.5 font-mono text-xs text-muted-foreground">
                Else: hold in dry-run &amp; re-check
              </span>
            </div>
          </div>

          {/* Clean bare 3-stage narrative legend (no heavy card wrapper, matching Revolte) */}
          <div className="mt-5 grid grid-cols-3 gap-8 border-t border-white/7 pt-6">
            {PHASES.map((phase, idx) => {
              const lit = activeNode.phase === idx;
              return (
                <div key={phase.num} className="max-w-72.5">
                  <p className="font-mono text-xs font-semibold text-accent tabular-nums">
                    {phase.num}
                  </p>
                  <p
                    className={`mt-1.5 text-[15px] font-medium transition-colors duration-200 ${
                      lit ? "text-foreground" : "text-foreground/80"
                    }`}
                  >
                    {phase.title}
                  </p>
                  <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
                    {phase.body}
                  </p>
                </div>
              );
            })}
          </div>
        </Reveal>

        {/* Mobile & Tablet compact connected vertical timeline (matches desktop visual craft without bulk) */}
        <div className="mt-8 lg:hidden">
          <ol className="relative space-y-2.5 pl-5 before:absolute before:left-1.75 before:w-px before:bg-white/12 before:inset-y-4">
            {PIPELINE_NODES.map((node) => {
              const Icon = node.icon;
              const active = node.id === selectedId;
              return (
                <li key={node.id} className="relative">
                  <span
                    aria-hidden="true"
                    className={`absolute top-5 -left-5 flex size-3.5 items-center justify-center rounded-full border ${
                      active
                        ? "border-accent bg-background"
                        : "border-white/25 bg-background"
                    }`}
                  >
                    <span
                      className={`size-1.5 rounded-full ${
                        active ? "bg-accent" : "bg-white/35"
                      }`}
                    />
                  </span>

                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedId(node.id)}
                    className={`flex w-full cursor-pointer flex-col rounded-[14px] border p-3.5 text-left transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                      active
                        ? "border-white/28 bg-[#191a1e]"
                        : "border-white/8 bg-[#131417]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2">
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-white/8 bg-white/4">
                          <Icon
                            className={`size-3.5 ${
                              active ? "text-accent" : "text-foreground/80"
                            }`}
                            strokeWidth={1.65}
                            aria-hidden="true"
                          />
                        </span>
                        <span className="min-w-0">
                          <span className="block font-semibold text-foreground text-sm/tight">
                            {node.title}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {node.subtitle}
                          </span>
                        </span>
                      </span>

                      <span className="shrink-0 rounded-full border border-white/8 bg-white/4 px-2.5 py-0.5 font-mono text-xs text-muted-foreground">
                        {node.kind}
                      </span>
                    </div>

                    <dl className="mt-2.5 grid grid-cols-2 gap-2 border-t border-white/6 pt-2.5 font-mono text-xs">
                      {node.rows.map((row) => (
                        <div key={row.label} className="min-w-0">
                          <dt className="text-muted-foreground">{row.label}</dt>
                          <dd
                            className={`truncate ${
                              row.accent && active
                                ? "text-accent-ink"
                                : "text-foreground/90"
                            }`}
                          >
                            {row.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </button>
                </li>
              );
            })}
          </ol>

          <p className="mt-4 pl-5 font-mono text-xs text-muted-foreground">
            Else: holds in dry-run until readiness checks and human approval pass.
          </p>
        </div>
      </div>
    </section>
  );
}
