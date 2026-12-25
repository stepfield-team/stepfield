import { Activity, Check, Layers } from "lucide-react";
import { useEffect, useState } from "react";
import { OrganicMist, type MistPalette } from "./organic-mist";

interface StageStep {
  id: string;
  tab: string;
  title: string;
  subtitle: string;
  badge: string;
  caption: string;
  railProgress: number;
  palette: MistPalette;
  icon: typeof Activity;
}

const STAGES: StageStep[] = [
  {
    id: "topology",
    tab: "Map stack",
    title: "Live production mapped across your clouds",
    subtitle: "Vercel, Railway, Neon PG, Upstash Redis & Cloudflare DNS synced read-only",
    badge: "Read-only",
    caption:
      "Connect your existing cloud accounts with minimal read-only scopes and map already-deployed services onto one Infra Board.",
    railProgress: 0.35,
    palette: "titanium",
    icon: Layers,
  },
  {
    id: "insights",
    tab: "AI insights",
    title: "AI spotted p95 latency & 502 spike after dpl_418",
    subtitle: "Correlated Sentry errors, Better Stack uptime & spend across projects",
    badge: "AI Insights",
    caption:
      "Built-in AI analyzes your combined and project-wise analytics to surface regressions, uptime drops, and spend drift.",
    railProgress: 0.65,
    palette: "cobalt-steel",
    icon: Activity,
  },
  {
    id: "mcp",
    tab: "Read-only MCP",
    title: "Claude Code queried release trace & live logs",
    subtitle: "OAuth 2.1 read-only Remote MCP · audit stream #8841",
    badge: "0 writes",
    caption:
      "Connect Claude Code, Codex, or Cursor over Remote MCP—strictly read-only analytical tools with zero raw provider keys.",
    railProgress: 0.9,
    palette: "steel-teal",
    icon: Check,
  },
];

const RAIL_POINTS = [
  { label: "Connect", left: "10%", threshold: 0.1 },
  { label: "Map stack", left: "35%", threshold: 0.35 },
  { label: "AI insights", left: "65%", threshold: 0.65 },
  { label: "Read-only MCP", left: "90%", threshold: 0.9 },
];

const AUTO_MS = 5200;

export function AuthShowcasePanel() {
  const [activeIdx, setActiveIdx] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (mq.matches) return;
    const timer = window.setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % STAGES.length);
    }, AUTO_MS);
    return () => window.clearInterval(timer);
  }, [paused]);

  const current = STAGES[activeIdx] ?? STAGES[0];
  const Icon = current.icon;

  return (
    <div className="hidden p-3.5 lg:flex lg:h-dvh xl:p-4">
      <div
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        className="relative isolate flex flex-1 flex-col items-center justify-center overflow-hidden rounded-[28px] border border-white/14 px-6 py-10 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_24px_60px_-24px_rgba(0,0,0,0.75)] xl:rounded-4xl xl:px-12"
      >
        {/* Smooth brushed metallic alloy shader matching OperatingModelSection */}
        <OrganicMist palette={current.palette} metallic grain={0.068} seed={1.35} />

        {/* Razor-thin top specular rim highlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-10 top-0 z-10 h-px bg-linear-to-r from-transparent via-white/45 to-transparent"
        />

        {/* Single-row frosted pill tabs */}
        <div
          role="tablist"
          aria-label="Stepfield operational loop"
          className="relative z-20 inline-flex flex-wrap items-center justify-center gap-2"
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
                className={`relative flex h-9 cursor-pointer items-center justify-center rounded-full px-4 text-[13px] font-medium whitespace-nowrap transition-[background-color,color,box-shadow] duration-250 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                  active
                    ? "bg-[#f6f5f2] text-[#0c0c0d] shadow-sm"
                    : "bg-black/38 text-foreground/90 backdrop-blur-md hover:bg-black/55"
                }`}
              >
                {stage.tab}
              </button>
            );
          })}
        </div>

        {/* 3D stacked high-contrast machined platinum card */}
        <div className="relative z-10 mt-10 w-full max-w-132 pb-6.5 xl:mt-11">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-6 top-6.5 bottom-0 rounded-2xl border border-white/20 bg-white/14 backdrop-blur-md"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-3 top-3.25 bottom-3 rounded-2xl border border-white/35 bg-white/32 backdrop-blur-md"
          />

          <div
            key={current.id}
            className="sf-scene-in relative flex items-center gap-3.5 rounded-2xl border border-white/80 bg-[#eef0f3] bg-linear-to-b from-[#f8f9fb] via-[#eff1f4] to-[#e4e7ec] px-5 py-4.5 text-[#0c0d0f] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_26px_64px_-18px_rgba(0,0,0,0.72)] xl:gap-4 xl:px-6 xl:py-5"
          >
            <span className="flex size-10.5 shrink-0 items-center justify-center rounded-xl border border-black/8 bg-linear-to-b from-[#ffffff] to-[#dfe3e8] text-[#14161a] shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] xl:size-11">
              <Icon className="size-4.5" strokeWidth={1.7} aria-hidden="true" />
            </span>

            <div className="min-w-0 flex-1">
              <p className="text-[15px] leading-snug font-semibold tracking-[-0.015em] text-[#0c0d0f] xl:truncate">
                {current.title}
              </p>
              <p className="mt-0.5 text-[13px] leading-snug text-[#4d525b] xl:truncate">
                {current.subtitle}
              </p>
            </div>

            <span className="shrink-0 rounded-full border border-black/8 bg-linear-to-b from-[#eceff3] to-[#dde1e7] px-3 py-1 text-xs font-medium text-[#22262e]">
              {current.badge}
            </span>
          </div>
        </div>

        {/* Milestone progress rail directly beneath the stacked card */}
        <div aria-hidden="true" className="relative z-10 mt-9 w-full max-w-132">
          <div className="relative h-px w-full bg-white/25">
            <div
              style={{ width: `${current.railProgress * 100}%` }}
              className="ease-sf absolute inset-y-0 left-0 bg-white/90 transition-[width] duration-700"
            />
            {RAIL_POINTS.map((pt) => {
              const lit = current.railProgress >= pt.threshold;
              return (
                <span
                  key={pt.label}
                  style={{ left: pt.left }}
                  className="absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
                >
                  <span
                    className={`size-2 rounded-full transition-[background-color,box-shadow] duration-300 ${
                      lit
                        ? "bg-white shadow-[0_0_10px_rgba(255,255,255,0.85)]"
                        : "bg-white/40"
                    }`}
                  />
                </span>
              );
            })}
          </div>

          <div className="relative mt-3.5 h-6 w-full">
            {RAIL_POINTS.map((pt) => {
              const lit = current.railProgress >= pt.threshold;
              return (
                <span
                  key={pt.label}
                  style={{ left: pt.left }}
                  className={`absolute top-0 -translate-x-1/2 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap backdrop-blur-sm transition-colors duration-300 ${
                    lit
                      ? "bg-black/68 text-white"
                      : "bg-black/42 text-white/82"
                  }`}
                >
                  {pt.label}
                </span>
              );
            })}
          </div>
        </div>

        {/* Balanced dark frosted caption pill */}
        <p className="relative z-10 mt-7 flex min-h-14 max-w-124 items-center justify-center rounded-2xl bg-black/44 px-5 py-2.5 text-center text-[13px]/relaxed font-medium text-white backdrop-blur-sm xl:text-sm/relaxed">
          {current.caption}
        </p>
      </div>
    </div>
  );
}
