"use client";

import { useState } from "react";
import Link from "next/link";
import { McpAgent } from "@stepfield/icons/McpAgent";
import ArrowRight from "reicon-react/icons/ArrowRight";
import Check from "reicon-react/icons/Check";
import Copy from "reicon-react/icons/Copy";
import Eye from "reicon-react/icons/Eye";
import Lock from "reicon-react/icons/Lock";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import TerminalSquare from "reicon-react/icons/TerminalSquare";
import { BrandMark, type BrandMarkId } from "./provider-marks";
import { BurnHeading } from "./burn-heading";
import { ClosingCtaSection } from "./closing-cta-section";
import { LightField } from "./light-field";
import { OrganicMist } from "./organic-mist";
import { CONSOLE_SIGN_UP_URL } from "@/lib/urls";
import { Reveal } from "./reveal";

type AgentTab = "claude" | "codex" | "cursor";

const AGENT_CONFIGS: Record<
  AgentTab,
  {
    id: BrandMarkId;
    label: string;
    file: string;
    snippet: string;
  }
> = {
  claude: {
    id: "claude",
    label: "Claude Code",
    file: "CLI",
    snippet: `claude mcp add --transport http stepfield https://api.stepfield.dev/mcp`,
  },
  codex: {
    id: "codex",
    label: "OpenAI Codex",
    file: "~/.codex/config.toml",
    snippet: `[mcp_servers.stepfield]
url = "https://api.stepfield.dev/mcp"`,
  },
  cursor: {
    id: "cursor",
    label: "Cursor",
    file: ".cursor/mcp.json",
    snippet: `{
  "mcpServers": {
    "stepfield": {
      "type": "http",
      "url": "https://api.stepfield.dev/mcp"
    }
  }
}`,
  },
};

const MCP_TOOLS = [
  {
    tool: "stepfield_topology_get",
    desc: "Services, health reasons, and dependency edges.",
  },
  {
    tool: "stepfield_correlate_incident",
    desc: "Blast radius, deploys, routes, clusters, and trace IDs.",
  },
  {
    tool: "stepfield_release_diff",
    desc: "Pre/post deploy latency & 5xx regressions.",
  },
  {
    tool: "stepfield_commit_changes",
    desc: "Read-only changed files & PRs (secret-redacted).",
  },
  {
    tool: "stepfield_logs_tail",
    desc: "ClickHouse-backed redacted logs & error clusters.",
  },
  {
    tool: "stepfield_metrics_query",
    desc: "VictoriaMetrics compute, HTTP, DB, cache & job series.",
  },
  {
    tool: "stepfield_telemetry_search",
    desc: "Parameterized search across logs, traces, and routes.",
  },
  {
    tool: "stepfield_spend_summary",
    desc: "Cross-provider spend, plan tiers, and overage meters.",
  },
];

const GUARANTEES = [
  {
    icon: Eye,
    title: "Read-only by contract",
    body: "No write tools exist, and raw cloud tokens never reach your agent.",
  },
  {
    icon: Lock,
    title: "Zero secret exposure",
    body: "Environment variables are never fetched; sensitive log values are redacted.",
  },
  {
    icon: ShieldCheck,
    title: "OAuth 2.1 & audit trail",
    body: "Workspace-scoped sessions with every query logged append-only.",
  },
];

export function McpView() {
  const [agent, setAgent] = useState<AgentTab>("claude");
  const [copied, setCopied] = useState(false);
  const current = AGENT_CONFIGS[agent];

  const handleCopy = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(current.snippet).catch(() => undefined);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <>
      <section aria-labelledby="mcp-hero-title" className="px-2 pt-2 sm:px-3 sm:pt-3">
        <div className="relative isolate mx-auto max-w-[1800px] overflow-hidden rounded-[28px] sm:rounded-[36px] lg:rounded-[40px]">
          <LightField
            className="[--field-ceiling:300px] sm:[--field-ceiling:360px] lg:[--field-ceiling:400px]"
            reach={0.6}
            seed={3.2}
          />

          <div className="relative mx-auto flex max-w-190 flex-col items-center px-5 pt-32 pb-20 text-center sm:pt-40 sm:pb-24 lg:pt-44 lg:pb-28">
            <h1
              id="mcp-hero-title"
              className="text-[clamp(2.4rem,5vw,4rem)] leading-[1.04] font-medium tracking-[-0.038em] text-balance text-foreground"
            >
              <BurnHeading
                trigger="load"
                delayMs={80}
                text="Live production context over Remote MCP"
              />
            </h1>

            <p className="mt-5 max-w-135 animate-appear text-[16px] leading-[1.55] text-pretty text-foreground/75 [animation-delay:150ms] sm:text-[18px]">
              Give Claude Code, Codex, and Cursor read-only access to topology,
              deploys, logs, and analytics.
            </p>

            <div className="mt-8 flex animate-appear flex-wrap items-center justify-center gap-2 [animation-delay:220ms] sm:gap-3">
              <a
                href={CONSOLE_SIGN_UP_URL}
                className="group inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-[#f6f5f2] px-4 text-[13px]/none font-medium whitespace-nowrap text-[#0a0a09] transition-[background-color,transform] duration-200 hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-[0.98] sm:h-12 sm:gap-2 sm:px-6 sm:text-[15px]/none"
              >
                Connect MCP
                <ArrowRight
                  className="size-3.5 transition-transform duration-300 group-hover:translate-x-0.5 sm:size-4"
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
              </a>
              <Link
                href="/integrations"
                className="inline-flex h-10 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/40 px-4 text-[13px]/none font-medium whitespace-nowrap text-foreground backdrop-blur-md transition-colors hover:border-white/25 hover:bg-black/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:h-12 sm:px-6 sm:text-[15px]/none"
              >
                Explore integrations
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Interactive MCP Configuration & Scoped Tool Allowlist */}
      <section aria-labelledby="mcp-config-title" className="py-14 sm:py-20 lg:py-24">
        <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <h2
              id="mcp-config-title"
              className="max-w-135 text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] font-medium tracking-[-0.03em] text-balance"
            >
              <BurnHeading text="One endpoint for every agent" />
            </h2>
            <Reveal delay={0.05}>
              <p className="max-w-95 text-[15px] leading-[1.6] text-pretty text-muted-foreground sm:text-[17px]">
                Configure once. Every call is read-only, workspace-scoped, and audited.
              </p>
            </Reveal>
          </div>

          <div className="mt-10 grid gap-4 lg:mt-12 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
            {/* Left Interactive Config Card over Steel-Teal Metallic Stage */}
            <div className="relative isolate flex flex-col justify-between overflow-hidden rounded-[26px] border border-white/14 p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] sm:p-8">
              <OrganicMist palette="steel-teal" metallic grain={0.06} seed={3.4} />
              <div className="relative z-10 flex flex-col">
                <div
                  role="tablist"
                  aria-label="Choose coding agent"
                  className="flex flex-wrap gap-2"
                >
                  {(["claude", "codex", "cursor"] as AgentTab[]).map((tab) => {
                    const item = AGENT_CONFIGS[tab];
                    const active = agent === tab;
                    return (
                      <button
                        key={tab}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setAgent(tab)}
                        className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-xs font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                          active
                            ? "border-white/40 bg-[#f6f5f2] text-[#0a0a09]"
                            : "border-white/15 bg-black/45 text-white/90 backdrop-blur-md hover:bg-black/65"
                        }`}
                      >
                        <BrandMark id={item.id} className="size-3.5" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-5 overflow-hidden rounded-2xl border border-white/14 bg-[#0e1013]/95 shadow-float backdrop-blur-xl">
                  <div className="flex items-center justify-between border-b border-white/8 bg-[#14161a] px-4 py-2.5">
                    <span className="inline-flex items-center gap-2 font-mono text-xs text-foreground">
                      <TerminalSquare className="size-3.5 text-accent" aria-hidden="true" />
                      {current.file}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:border-white/25"
                    >
                      {copied ? (
                        <>
                          <Check className="size-3 text-status-ok" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="size-3" aria-hidden="true" />
                          Copy sample
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="overflow-x-auto p-4 font-mono text-foreground/90 text-xs/6">
                    <code>{current.snippet}</code>
                  </pre>
                </div>

                <p className="mt-4 inline-flex items-center gap-2 self-start rounded-full bg-black/50 px-3.5 py-1.5 text-xs text-white/90 backdrop-blur-sm">
                  <Lock className="size-3.5 text-accent" aria-hidden="true" />
                  Sample config · OAuth 2.1 per workspace
                </p>
              </div>
            </div>

            {/* Right Scoped Tool Allowlist */}
            <div className="flex flex-col justify-between rounded-[26px] border border-border bg-muted p-6 sm:p-8">
              <div>
                <div className="flex items-center justify-between gap-2 border-b border-border pb-4">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-foreground">
                    <McpAgent className="size-4 text-accent" aria-hidden="true" />
                    Read-only tools
                  </span>
                  <span className="rounded-full bg-card px-2.5 py-0.5 font-mono text-xs text-muted-foreground">
                    20 tools · 5 prompts · 3 resources
                  </span>
                </div>

                <ul className="mt-2 divide-y divide-border">
                  {MCP_TOOLS.map((row) => (
                    <li
                      key={row.tool}
                      className="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
                    >
                      <code className="shrink-0 font-mono text-xs font-medium text-foreground">
                        {row.tool}
                      </code>
                      <span className="text-xs/relaxed text-muted-foreground sm:text-right">
                        {row.desc}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-4 flex items-center gap-2 border-t border-border pt-4 text-xs text-muted-foreground">
                <ShieldCheck className="size-4 shrink-0 text-status-ok" aria-hidden="true" />
                <span>Every query is logged — zero write or env-var tools exist.</span>
              </div>
            </div>
          </div>

          {/* 3-column security guarantees — borderless typographic strip */}
          <div className="mt-14 grid gap-8 border-t border-white/10 pt-10 sm:grid-cols-3 sm:gap-10">
            {GUARANTEES.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title}>
                  <h3 className="flex items-center gap-2.5 text-[17px] leading-snug font-medium tracking-[-0.015em] text-foreground">
                    <Icon
                      className="size-4.5 shrink-0 text-accent"
                      strokeWidth={1.6}
                      aria-hidden="true"
                    />
                    <span>{item.title}</span>
                  </h3>
                  <p className="mt-2 text-pretty text-sm/relaxed text-muted-foreground">
                    {item.body}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <ClosingCtaSection />
    </>
  );
}
