"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from "motion/react";
import { McpAgent } from "@stepfield/icons/McpAgent";
import { Workflow } from "@stepfield/icons/Workflow";
import Activity from "reicon-react/icons/Activity";
import ArrowLeft from "reicon-react/icons/ArrowLeft";
import ArrowRight from "reicon-react/icons/ArrowRight";
import ArrowSwapHorizontal from "reicon-react/icons/ArrowSwapHorizontal";
import Bell from "reicon-react/icons/Bell";
import Bolt from "reicon-react/icons/Bolt";
import Chart2 from "reicon-react/icons/Chart2";
import Chart4 from "reicon-react/icons/Chart4";
import Check from "reicon-react/icons/Check";
import Coins from "reicon-react/icons/Coins";
import Database from "reicon-react/icons/Database";
import Folder from "reicon-react/icons/Folder";
import Globe from "reicon-react/icons/Globe";
import Grid from "reicon-react/icons/Grid";
import HardDrive from "reicon-react/icons/HardDrive";
import History from "reicon-react/icons/History";
import Layers from "reicon-react/icons/Layers";
import Maximize2 from "reicon-react/icons/Maximize2";
import Minus from "reicon-react/icons/Minus";
import Plus from "reicon-react/icons/Plus";
import Rocket from "reicon-react/icons/Rocket";
import Search from "reicon-react/icons/Search";
import Server from "reicon-react/icons/Server";
import Settings from "reicon-react/icons/Settings";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import SidebarRight from "reicon-react/icons/SidebarRight";
import TerminalSquare from "reicon-react/icons/TerminalSquare";
import Warning from "reicon-react/icons/Warning";
import { StepfieldMark } from "@stepfield/ui/logo";
import { BurnHeading } from "./burn-heading";
import { LightField } from "./light-field";
import { CONSOLE_SIGN_UP_URL } from "@/lib/urls";

type NodeId =
  | "web-app"
  | "core-api"
  | "redis-cache"
  | "postgres-db"
  | "inngest-worker";

interface BoardNode {
  id: NodeId;
  tier: string;
  name: string;
  provider: string;
  color: string;
  status: "online" | "alert" | "warn";
  statusLabel: string;
  attachment: string;
  sha: string;
  region: string;
  sentinelNote: string;
  logs: { time: string; level: "info" | "warn" | "err"; msg: string }[];
  mcpAction: string | null;
  pos: { x: string; y: string };
}

interface RelayEdge {
  id: string;
  from: NodeId;
  to: NodeId;
  d: string;
  duration: number;
  delay: number;
}

/**
 * Spatial production topology:
 * Row 1: Frontend (upper-left) <-> Backend (upper-right, same level)
 * Row 2: Redis (below Frontend via 2 relay lines) <-> Inngest (below Backend)
 * Row 3: Database (below Redis, connected from both Redis bottom & Inngest)
 */
const BOARD_NODES: BoardNode[] = [
  {
    id: "web-app",
    tier: "Frontend",
    name: "web-app",
    provider: "Vercel",
    color: "#d8e1ec",
    status: "online",
    statusLabel: "Online",
    attachment: "main@9c4a12f",
    sha: "dpl_9c4a12f",
    region: "14 edge POPs",
    sentinelNote:
      "Frontend build healthy. Downstream latency rose +380ms on POST /api/checkout after PR #418 deployed core-api.",
    logs: [
      { time: "14:18:04", level: "info", msg: "Build dpl_9c4a12f promoted" },
      { time: "14:21:12", level: "warn", msg: "/api/checkout upstream 502" },
      { time: "14:21:40", level: "info", msg: "Edge cache hit ratio 94.2%" },
    ],
    mcpAction: null,
    pos: { x: "5%", y: "6%" },
  },
  {
    id: "core-api",
    tier: "Backend",
    name: "core-api",
    provider: "Railway",
    color: "#ff7d42",
    status: "alert",
    statusLabel: "502 Spike",
    attachment: "PR #418 · pool_max=40",
    sha: "srv_api_418",
    region: "us-east-1",
    sentinelNote:
      "Correlated 18 webhook 502s to PR #418 lowering pool_max from 64 to 40. Full release trace ready for your coding agent via MCP.",
    logs: [
      { time: "14:18:19", level: "info", msg: "Boot · pool_max=40 loaded" },
      { time: "14:21:03", level: "err", msg: "pg-pool timeout (40/40 busy)" },
      { time: "14:21:09", level: "err", msg: "POST /webhooks/stripe 502" },
    ],
    mcpAction: "Copy release trace via MCP",
    pos: { x: "59%", y: "6%" },
  },
  {
    id: "redis-cache",
    tier: "Redis",
    name: "redis-cache",
    provider: "Upstash",
    color: "#f5b942",
    status: "online",
    statusLabel: "Online",
    attachment: "redis-volume",
    sha: "up_rd_882",
    region: "global-primary",
    sentinelNote:
      "Key hit rate 99.1%, p95 latency 1.2ms. Idempotency locks holding steady while core-api retries back off.",
    logs: [
      { time: "14:19:00", level: "info", msg: "TTL sweep · 0 evictions" },
      { time: "14:21:15", level: "info", msg: "1,420 ops/s · mem 34%" },
      { time: "14:21:42", level: "info", msg: "Replication lag 0.4ms" },
    ],
    mcpAction: null,
    pos: { x: "5%", y: "40%" },
  },
  {
    id: "inngest-worker",
    tier: "BG Worker",
    name: "inngest-worker",
    provider: "Inngest",
    color: "#46bfa6",
    status: "online",
    statusLabel: "Retrying",
    attachment: "3 queued jobs",
    sha: "fn_worker_v9",
    region: "us-east durable",
    sentinelNote:
      "Durable retry queue buffered 3 failed Stripe webhook jobs so zero customer invoices were dropped during the 502 spike.",
    logs: [
      { time: "14:21:10", level: "warn", msg: "invoice.paid retry #2 (+30s)" },
      { time: "14:21:48", level: "info", msg: "Worker concurrency steady" },
      { time: "14:22:01", level: "info", msg: "Dead-letter queue empty" },
    ],
    mcpAction: null,
    pos: { x: "59%", y: "40%" },
  },
  {
    id: "postgres-db",
    tier: "Database",
    name: "postgres-db",
    provider: "Supabase",
    color: "#7aa6e8",
    status: "warn",
    statusLabel: "Pool 96%",
    attachment: "postgres-volume",
    sha: "pg_16_main",
    region: "us-east-1",
    sentinelNote:
      "Active pooler connections saturated 3m after core-api deploy. Zero slow queries; bottleneck is client pool ceiling.",
    logs: [
      { time: "14:20:44", level: "warn", msg: "pgbouncer at 38/40 slots" },
      { time: "14:21:02", level: "warn", msg: "14 waiting API clients" },
      { time: "14:21:20", level: "info", msg: "Disk IOPS nominal (22%)" },
    ],
    mcpAction: "Inspect pool telemetry via MCP",
    pos: { x: "5%", y: "74%" },
  },
];

const RELAY_EDGES: RelayEdge[] = [
  // Frontend -> Backend (same-level top horizontal relay — frontend ONLY talks to backend)
  {
    id: "fe-be",
    from: "web-app",
    to: "core-api",
    d: "M 400 66 L 590 66",
    duration: 2.2,
    delay: 0,
  },
  // Backend -> Redis (2 parallel smooth curved relay tracks through the center corridor)
  {
    id: "be-redis-1",
    from: "core-api",
    to: "redis-cache",
    d: "M 642 106 C 642 146, 212 134, 212 176",
    duration: 2.35,
    delay: 0.15,
  },
  {
    id: "be-redis-2",
    from: "redis-cache",
    to: "core-api",
    d: "M 258 176 C 258 144, 678 156, 678 106",
    duration: 2.55,
    delay: 0.75,
  },
  // Redis bottom -> Database top
  {
    id: "redis-db",
    from: "redis-cache",
    to: "postgres-db",
    d: "M 235 256 L 235 326",
    duration: 1.85,
    delay: 0.3,
  },
  // Backend bottom -> Inngest top
  {
    id: "be-inngest",
    from: "core-api",
    to: "inngest-worker",
    d: "M 800 106 L 800 176",
    duration: 1.9,
    delay: 0.25,
  },
  // Inngest left -> Redis right
  {
    id: "inngest-redis",
    from: "inngest-worker",
    to: "redis-cache",
    d: "M 590 216 L 400 216",
    duration: 2.35,
    delay: 0.55,
  },
  // Inngest bottom -> Database right (smooth sweeping cubic Bezier curve)
  {
    id: "inngest-db",
    from: "inngest-worker",
    to: "postgres-db",
    d: "M 755 256 C 755 365, 625 365, 400 365",
    duration: 2.75,
    delay: 0.4,
  },
];

const RELAY_SOCKETS = [
  { x: 400, y: 66, owner: "web-app" as NodeId },
  { x: 590, y: 66, owner: "core-api" as NodeId },
  { x: 642, y: 106, owner: "core-api" as NodeId },
  { x: 678, y: 106, owner: "core-api" as NodeId },
  { x: 212, y: 176, owner: "redis-cache" as NodeId },
  { x: 258, y: 176, owner: "redis-cache" as NodeId },
  { x: 235, y: 256, owner: "redis-cache" as NodeId },
  { x: 235, y: 326, owner: "postgres-db" as NodeId },
  { x: 800, y: 106, owner: "core-api" as NodeId },
  { x: 800, y: 176, owner: "inngest-worker" as NodeId },
  { x: 590, y: 216, owner: "inngest-worker" as NodeId },
  { x: 400, y: 216, owner: "redis-cache" as NodeId },
  { x: 755, y: 256, owner: "inngest-worker" as NodeId },
  { x: 400, y: 365, owner: "postgres-db" as NodeId },
];

function NodeIcon({ id, color }: { id: NodeId; color: string }) {
  const style = { color };
  switch (id) {
    case "web-app":
      return <Globe className="size-3.5" style={style} strokeWidth={1.7} aria-hidden="true" />;
    case "core-api":
      return <Server className="size-3.5" style={style} strokeWidth={1.7} aria-hidden="true" />;
    case "redis-cache":
      return <Bolt className="size-3.5" style={style} strokeWidth={1.7} aria-hidden="true" />;
    case "postgres-db":
      return <Database className="size-3.5" style={style} strokeWidth={1.7} aria-hidden="true" />;
    case "inngest-worker":
      return <Workflow className="size-3.5" style={style} strokeWidth={1.7} aria-hidden="true" />;
  }
}

function BoardTopology({
  selectedId,
  selectedColor,
  approvedNodes,
  reducedMotion,
  compact = false,
  onSelect,
}: {
  selectedId: NodeId;
  selectedColor: string;
  approvedNodes: Record<string, boolean>;
  reducedMotion: boolean;
  compact?: boolean;
  onSelect: (id: NodeId) => void;
}) {
  const glowId = compact ? "sf-relay-glow-mobile" : "sf-relay-glow-desktop";

  return (
    <>
      {/* Smooth glowing relay lines with traveling signal pulses (shared 1:1 desktop & mobile) */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1000 440"
        fill="none"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 size-full"
      >
        <defs>
          <filter id={glowId} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="2.4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {RELAY_EDGES.map((edge) => {
          const isConnected =
            edge.from === selectedId || edge.to === selectedId;
          const strokeColor = isConnected
            ? selectedColor
            : "rgba(246, 245, 242, 0.32)";

          return (
            <g key={edge.id}>
              <path
                d={edge.d}
                stroke={
                  isConnected
                    ? `${selectedColor}4D`
                    : "rgba(255, 255, 255, 0.14)"
                }
                strokeWidth={isConnected ? 1.6 : 1.25}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                className="transition-colors duration-300"
              />

              <motion.path
                key={`${edge.id}-${selectedId}-${compact ? "m" : "d"}`}
                d={edge.d}
                pathLength={100}
                stroke={strokeColor}
                strokeWidth={isConnected ? 2.3 : 1.4}
                strokeLinecap="round"
                strokeDasharray={isConnected ? "22 100" : "14 100"}
                vectorEffect="non-scaling-stroke"
                filter={isConnected ? `url(#${glowId})` : undefined}
                initial={
                  reducedMotion
                    ? false
                    : { strokeDashoffset: 22, opacity: isConnected ? 1 : 0.45 }
                }
                animate={
                  reducedMotion
                    ? { opacity: 0 }
                    : {
                        strokeDashoffset: -100,
                        opacity: isConnected
                          ? [0.25, 1, 0.95, 0.2]
                          : [0.1, 0.55, 0.1],
                      }
                }
                transition={
                  reducedMotion
                    ? { duration: 0 }
                    : {
                        duration: isConnected
                          ? edge.duration * 0.78
                          : edge.duration * 1.15,
                        delay: isConnected ? 0 : edge.delay,
                        repeat: Infinity,
                        ease: "linear",
                      }
                }
              />
            </g>
          );
        })}

        {RELAY_SOCKETS.map((pt, i) => {
          const lit = pt.owner === selectedId;
          return (
            <circle
              key={i}
              cx={pt.x}
              cy={pt.y}
              r={lit ? 3.5 : 2.5}
              fill={lit ? selectedColor : "rgba(246, 245, 242, 0.34)"}
              className="transition-colors duration-300"
            />
          );
        })}
      </svg>

      {/* Service cards — exact same spatial layout, sized compactly on mobile */}
      {BOARD_NODES.map((node) => {
        const active = node.id === selectedId;
        const fixed = Boolean(approvedNodes[node.id]);
        const nodeAccent = fixed ? "#00bb7f" : node.color;
        const statusText = fixed ? "Mitigated" : node.statusLabel;

        return (
          <motion.button
            key={node.id}
            type="button"
            onClick={() => onSelect(node.id)}
            aria-pressed={active}
            whileHover={reducedMotion || compact ? undefined : { y: -1.5 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            style={{
              left: node.pos.x,
              top: node.pos.y,
              borderColor: active
                ? `${nodeAccent}99`
                : "rgba(255, 255, 255, 0.09)",
              boxShadow: active
                ? `inset 0 1px 0 rgba(255,255,255,0.18), 0 0 0 1px ${nodeAccent}33, 0 14px 30px -14px rgba(0,0,0,0.9), 0 0 24px -12px ${nodeAccent}44`
                : "inset 0 1px 0 rgba(255,255,255,0.08), 0 10px 22px -14px rgba(0,0,0,0.8)",
            }}
            className={`group absolute flex w-[35%] cursor-pointer flex-col justify-between overflow-hidden border bg-linear-to-b from-[#1a1c21]/95 via-[#14161a]/95 to-[#101114]/95 text-left backdrop-blur-md transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
              compact
                ? "h-13 rounded-xl px-2.5 py-1.5"
                : "h-22 rounded-2xl px-3 py-2.5"
            } ${
              active ? "z-20" : "z-10 hover:from-[#1f2228]/95 hover:to-[#131519]/95"
            }`}
          >
            <span
              aria-hidden="true"
              style={{
                background: active
                  ? `linear-gradient(90deg, transparent, ${nodeAccent}AA, transparent)`
                  : "linear-gradient(90deg, transparent, rgba(255,255,255,0.16), transparent)",
              }}
              className="pointer-events-none absolute inset-x-3 top-0 h-px"
            />

            {compact ? (
              <div className="flex h-full items-center gap-2">
                <span
                  style={{
                    backgroundColor: `${nodeAccent}1A`,
                    borderColor: `${nodeAccent}3D`,
                  }}
                  className="flex size-6 shrink-0 items-center justify-center rounded-lg border"
                >
                  <NodeIcon id={node.id} color={nodeAccent} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <p className="truncate font-semibold tracking-[-0.01em] text-foreground text-xs/4">
                      {node.name}
                    </p>
                    <span
                      style={{ backgroundColor: nodeAccent }}
                      className="size-1.5 shrink-0 rounded-full"
                    />
                  </div>
                  <p className="truncate text-muted-foreground text-xs/4">
                    {node.tier} · {node.provider}
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2.5">
                  <span
                    style={{
                      backgroundColor: `${nodeAccent}1A`,
                      borderColor: `${nodeAccent}3D`,
                    }}
                    className="flex size-8 shrink-0 items-center justify-center rounded-xl border"
                  >
                    <NodeIcon id={node.id} color={nodeAccent} />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <p className="truncate font-semibold tracking-[-0.01em] text-foreground text-[13px]/4">
                        {node.name}
                      </p>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/6 px-2 py-0.5 text-xs font-medium text-foreground/85">
                        <span
                          style={{ backgroundColor: nodeAccent }}
                          className="size-1.5 rounded-full"
                        />
                        {statusText}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-muted-foreground text-xs/4">
                      {node.tier} · {node.provider}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-white/6 pt-1.5 font-mono text-xs text-muted-foreground">
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <HardDrive className="size-3 shrink-0 opacity-75" strokeWidth={1.5} aria-hidden="true" />
                    <span className="truncate">{node.attachment}</span>
                  </span>
                  <span className="shrink-0 text-foreground/60">{node.region}</span>
                </div>
              </>
            )}
          </motion.button>
        );
      })}
    </>
  );
}

const MOBILE_BOARD_W = 512;

export function HeroSection() {
  const reducedMotion = Boolean(useReducedMotion());
  const heroRef = useRef<HTMLElement>(null);
  const mobileViewportRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: heroRef,
    offset: ["start start", "end start"],
  });
  const parallaxY = useTransform(scrollYProgress, [0, 1], [0, -110]);

  const [selectedId, setSelectedId] = useState<NodeId>("core-api");
  const [approvedNodes, setApprovedNodes] = useState<Record<string, boolean>>({});
  const [zoom, setZoom] = useState(1);
  const [activeNav, setActiveNav] = useState<string>("board");
  const [hasDragged, setHasDragged] = useState(false);
  const [mobileDragMinX, setMobileDragMinX] = useState(-140);

  useEffect(() => {
    const el = mobileViewportRef.current;
    if (!el) return;
    const measure = () => {
      const vw = el.clientWidth;
      setMobileDragMinX(Math.min(0, vw - MOBILE_BOARD_W));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const PROJECT_SIDEBAR_ITEMS = [
    { id: "board", label: "Infra Board", icon: Layers, filledIcon: Layers, badge: false },
    { id: "analytics", label: "Analytics", icon: Chart4, filledIcon: Chart2, badge: false },
    { id: "deployments", label: "Deployments", icon: Rocket, filledIcon: Rocket, badge: false },
    { id: "incidents", label: "Logs & Incidents", icon: Warning, filledIcon: Warning, badge: true },
    { id: "settings", label: "Settings", icon: Settings, filledIcon: Settings, badge: false },
  ];

  const UTILITY_SIDEBAR_ITEMS = [
    { id: "spend", label: "Spend", icon: Coins },
    { id: "audit", label: "Audit Trail", icon: History },
    { id: "mcp", label: "Remote MCP", icon: McpAgent },
  ];

  const selected =
    BOARD_NODES.find((node) => node.id === selectedId) ?? BOARD_NODES[1];
  const isApproved = Boolean(approvedNodes[selected.id]);

  return (
    <section
      ref={heroRef}
      id="hero-section"
      aria-labelledby="hero-title"
      className="px-2 pt-2 sm:px-3 sm:pt-3"
    >
      {/* Exact Arclight hero outer frame & LightField horizon */}
      <div className="relative isolate mx-auto max-w-[1800px] overflow-hidden rounded-[28px] sm:rounded-[36px] lg:rounded-[40px]">
        <LightField
          className="[--field-ceiling:490px] sm:[--field-ceiling:590px] lg:[--field-ceiling:640px]"
          reach={0.66}
          seed={0}
        />

        <div className="relative mx-auto flex max-w-240 flex-col items-center px-5 text-center pt-40">
          <h1
            id="hero-title"
            className="text-[clamp(2.4rem,5vw,4rem)] leading-[1.04] font-medium tracking-[-0.038em] text-balance text-foreground"
          >
            <BurnHeading
              trigger="load"
              delayMs={80}
              segments={[
                { text: "Your AI-first operating layer", breakAfter: "hidden sm:inline" },
                { text: "for live production" },
              ]}
            />
          </h1>

          <p className="mt-5 max-w-150 animate-appear text-[16px] leading-[1.55] text-pretty text-foreground/75 [animation-delay:160ms] sm:text-[18px] sm:leading-[1.55]">
            Stepfield maps your entire multi-provider stack on one read-only live
            board—unifying deployments, streaming logs, analytics, spend, and read-only
            Remote MCP context for Claude Code, Codex, and Cursor.
          </p>

          <div className="mt-8 flex animate-appear flex-wrap items-center justify-center gap-2 [animation-delay:240ms] sm:gap-3">
            <a
              href={CONSOLE_SIGN_UP_URL}
              className="group inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-black/6 bg-white px-3.5 text-[13px]/none font-medium whitespace-nowrap text-[#0c0c0d] transition-[background-color,transform] duration-200 hover:bg-white/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-[0.98] sm:h-12 sm:gap-2 sm:px-6 sm:text-[15px]/none"
            >
              <span className="sm:hidden">Connect stack</span>
              <span className="hidden sm:inline">Connect your stack</span>
              <ArrowRight
                className="size-3.5 transition-transform duration-300 group-hover:translate-x-0.5 sm:size-4"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            </a>
            <Link
              href="/platform"
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full border border-white/15 bg-black/40 px-3.5 text-[13px]/none font-medium whitespace-nowrap text-foreground backdrop-blur-md transition-[background-color,border-color,transform] duration-200 hover:border-white/25 hover:bg-black/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.98] sm:h-12 sm:gap-2 sm:px-6 sm:text-[15px]/none"
            >
              Explore platform
            </Link>
          </div>
        </div>

        {/* Exact Arclight bottom-bleeding clipped frame with smooth scroll-driven parallax */}
        <div className="relative mx-auto mt-12 h-80 max-w-284 animate-appear px-3 [--appear-y:48px] [animation-delay:340ms] sm:mt-14 sm:h-96.25 sm:px-6 lg:h-107.5">
          <motion.div style={reducedMotion ? undefined : { y: parallaxY }}>
            <div className="rounded-[26px] border border-white/8 bg-white/5 p-2 backdrop-blur-md sm:rounded-[30px] sm:p-3">
              <div
                role="group"
                aria-label="Interactive sample Stepfield full-stack production board"
                className="grid grid-cols-[minmax(0,1fr)] overflow-hidden rounded-[18px] border border-white/7 bg-[#0d0d0e] text-left text-foreground text-[13px]/5 sm:h-130 sm:grid-cols-[54px_minmax(0,1fr)] lg:h-135 lg:grid-cols-[54px_minmax(0,1fr)_310px]"
              >
              {/* Collapsed Left Console Rail Sidebar — mirrors the real Project Mode sidebar */}
              <aside
                aria-label="Workspace navigation rail"
                className="hidden flex-col items-center justify-between border-r border-white/8 bg-[#101012] px-1.5 py-2 sm:flex"
              >
                <div className="flex flex-col items-center">
                  {/* Brand mark + Expand + Search */}
                  <span
                    title="Stepfield · acme-prod"
                    className="flex size-7.5 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-white/6"
                  >
                    <StepfieldMark size={15} />
                  </span>

                  <div className="mt-0.5 flex flex-col items-center gap-0.5">
                    <span
                      title="Expand sidebar (⌘B)"
                      aria-hidden="true"
                      className="flex size-7 items-center justify-center rounded-lg text-muted-foreground"
                    >
                      <SidebarRight size={15} weight="Outline" strokeWidth={1.6} />
                    </span>
                    <span
                      title="Search workspace (⌘K)"
                      aria-hidden="true"
                      className="flex size-7 items-center justify-center rounded-lg text-muted-foreground"
                    >
                      <Search size={15} weight="Outline" strokeWidth={1.6} />
                    </span>
                  </div>

                  <span
                    aria-hidden="true"
                    className="my-1.5 h-px w-5 bg-white/8"
                  />

                  {/* Distinct vertical pill capsule (Back to overview + Switch project) */}
                  <div className="flex flex-col items-center gap-0.5 rounded-[14px] border border-white/10 bg-[#151517] p-0.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
                    <span
                      title="Back to overview"
                      aria-hidden="true"
                      className="flex size-7 items-center justify-center rounded-[10px] bg-white/8 text-foreground ring-1 ring-white/8"
                    >
                      <ArrowLeft size={14} weight="Outline" strokeWidth={1.65} />
                    </span>
                    <span
                      title="Switch project · acme-prod"
                      aria-hidden="true"
                      className="flex size-7 items-center justify-center rounded-[10px] text-muted-foreground"
                    >
                      <Folder size={15} weight="Outline" strokeWidth={1.6} />
                    </span>
                  </div>

                  <span
                    aria-hidden="true"
                    className="my-1.5 h-px w-5 bg-white/8"
                  />

                  {/* Project Mode navigation items (exact real console order) */}
                  <div className="flex flex-col items-center gap-0.5">
                    {PROJECT_SIDEBAR_ITEMS.map((item) => {
                      const active = activeNav === item.id;
                      const Icon = active ? item.filledIcon : item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          title={item.label}
                          aria-label={item.label}
                          aria-pressed={active}
                          onClick={() => {
                            setActiveNav(item.id);
                            if (item.id === "incidents") setSelectedId("core-api");
                          }}
                          className={`relative flex size-7 cursor-pointer items-center justify-center rounded-lg transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                            active
                              ? "bg-white/10 text-foreground ring-1 ring-white/10"
                              : "text-muted-foreground hover:bg-white/6 hover:text-foreground"
                          }`}
                        >
                          <Icon
                            size={15}
                            weight={active ? "Filled" : "Outline"}
                            strokeWidth={1.6}
                            aria-hidden="true"
                          />
                          {item.badge ? (
                            <span
                              aria-hidden="true"
                              className="absolute top-1 right-1 size-1.5 rounded-full bg-accent"
                            />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Bottom utility links (Spend, Audit Trail, Remote MCP) + Profile avatar */}
                <div className="flex w-full flex-col items-center border-t border-white/8 pt-1.5">
                  <div className="flex flex-col items-center gap-0.5">
                    {UTILITY_SIDEBAR_ITEMS.map((item) => {
                      const active = activeNav === item.id;
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          title={item.label}
                          aria-label={item.label}
                          aria-pressed={active}
                          onClick={() => setActiveNav(item.id)}
                          className={`flex size-7 cursor-pointer items-center justify-center rounded-lg transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                            active
                              ? "bg-white/10 text-foreground ring-1 ring-white/10"
                              : "text-muted-foreground hover:bg-white/6 hover:text-foreground"
                          }`}
                        >
                          <Icon
                            size={15}
                            weight={active ? "Filled" : "Outline"}
                            strokeWidth={1.6}
                            aria-hidden="true"
                          />
                        </button>
                      );
                    })}
                  </div>

                  <span
                    title="acme-prod · Pro plan"
                    className="mt-1.5 flex size-7 items-center justify-center rounded-full bg-[#1e1f23] font-mono text-xs font-semibold text-foreground ring-1 ring-white/14"
                  >
                    AC
                  </span>
                </div>
              </aside>

              {/* Center Dotted Production Topology Canvas */}
              <div className="sf-board-dots relative flex min-w-0 flex-col overflow-hidden border-b border-white/8 lg:h-full lg:border-r lg:border-b-0">
                {/* Minimal Mobile Console Navbar (< sm) */}
                <div className="relative z-20 flex h-10 items-center justify-between gap-2 border-b border-white/8 bg-[#101012] px-2.5 sm:hidden">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-white/10 bg-white/5 text-foreground">
                      <StepfieldMark size={13} />
                    </span>
                    <span className="relative flex size-1.5 shrink-0">
                      <span className="animate-pulse-ring absolute inline-flex size-full rounded-full bg-accent" />
                      <span className="relative inline-flex size-1.5 rounded-full bg-accent" />
                    </span>
                    <span className="truncate text-xs font-medium text-foreground">
                      acme-prod
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {PROJECT_SIDEBAR_ITEMS.slice(0, 4).map((item) => {
                      const active = activeNav === item.id;
                      const Icon = active ? item.filledIcon : item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-label={item.label}
                          aria-pressed={active}
                          onClick={() => {
                            setActiveNav(item.id);
                            if (item.id === "incidents") setSelectedId("core-api");
                          }}
                          className={`relative flex size-7 cursor-pointer items-center justify-center rounded-md transition-colors ${
                            active
                              ? "bg-white/12 text-white"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <Icon
                            size={14}
                            weight={active ? "Filled" : "Outline"}
                            strokeWidth={1.65}
                            aria-hidden="true"
                          />
                          {item.badge ? (
                            <span
                              aria-hidden="true"
                              className="absolute top-1 right-1 size-1.5 rounded-full bg-accent"
                            />
                          ) : null}
                        </button>
                      );
                    })}
                    <a
                      href={CONSOLE_SIGN_UP_URL}
                      aria-label="Connect provider"
                      className="ml-0.5 flex size-7 cursor-pointer items-center justify-center rounded-md border border-white/12 bg-card text-foreground"
                    >
                      <Plus className="size-3.5" strokeWidth={1.65} aria-hidden="true" />
                    </a>
                  </div>
                </div>

                {/* Desktop Top Bar Inside Board (sm+) */}
                <div className="relative z-20 hidden items-center justify-between gap-2 px-4 pt-3 sm:flex">
                  <div className="inline-flex items-center gap-2 rounded-lg border border-white/8 bg-muted/95 px-2.5 py-1">
                    <span className="relative flex size-2">
                      <span className="animate-pulse-ring absolute inline-flex size-full rounded-full bg-accent" />
                      <span className="relative inline-flex size-2 rounded-full bg-accent" />
                    </span>
                    <span className="text-xs font-medium text-foreground">
                      Always-on Sentinel
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">
                      · acme-prod (sample)
                    </span>
                  </div>

                  <a
                    href={CONSOLE_SIGN_UP_URL}
                    className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-lg border border-white/10 bg-card/95 px-2.5 text-xs font-medium text-foreground/90 transition-colors hover:border-white/25 hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <Plus className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                    Connect
                  </a>
                </div>

                {/* Desktop AgentRelay-style Spatial Topology */}
                <div
                  className="relative hidden flex-1 origin-center transition-transform duration-300 ease-sf sm:block sm:min-h-103.75 lg:min-h-0"
                  style={{ transform: `scale(${zoom})` }}
                >
                  <BoardTopology
                    selectedId={selectedId}
                    selectedColor={selected.color}
                    approvedNodes={approvedNodes}
                    reducedMotion={reducedMotion}
                    onSelect={setSelectedId}
                  />
                </div>

                {/* Compact Draggable Mobile Spatial Topology (exact same board as desktop) */}
                <div
                  ref={mobileViewportRef}
                  className="relative h-66 w-full touch-pan-y overflow-hidden sm:hidden"
                >
                  <motion.div
                    drag="x"
                    dragConstraints={{ left: mobileDragMinX, right: 0 }}
                    dragElastic={0.1}
                    dragMomentum={false}
                    onDragStart={() => setHasDragged(true)}
                    style={{ width: `${MOBILE_BOARD_W}px` }}
                    className="relative h-66 shrink-0 cursor-grab active:cursor-grabbing"
                  >
                    <BoardTopology
                      selectedId={selectedId}
                      selectedColor={selected.color}
                      approvedNodes={approvedNodes}
                      reducedMotion={reducedMotion}
                      compact
                      onSelect={setSelectedId}
                    />
                  </motion.div>

                  {/* Subtle drag affordance pill — fades once user pans the board */}
                  <div
                    aria-hidden="true"
                    className={`pointer-events-none absolute right-2.5 bottom-2.5 z-30 inline-flex items-center gap-1 rounded-full border border-white/14 bg-[#101114]/92 px-2.5 py-1 text-xs font-medium text-foreground/85 backdrop-blur-sm transition-opacity duration-300 ${
                      hasDragged ? "opacity-0" : "opacity-100"
                    }`}
                  >
                    <ArrowSwapHorizontal className="size-3 text-accent" strokeWidth={1.75} />
                    <span>Drag</span>
                  </div>
                </div>

                {/* Bottom-right compact viewport controls (sits cleanly in open pocket below Inngest curve) */}
                <div
                  aria-label="Board viewport controls"
                  className="absolute right-3 bottom-3 z-20 hidden items-center gap-1.5 sm:flex"
                >
                  <div className="flex overflow-hidden rounded-lg border border-border bg-muted/95">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(1.1, +(z + 0.05).toFixed(2)))}
                      aria-label="Zoom in board"
                      className="flex size-7 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:bg-white/7 hover:text-foreground"
                    >
                      <Plus className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(0.9, +(z - 0.05).toFixed(2)))}
                      aria-label="Zoom out board"
                      className="flex size-7 cursor-pointer items-center justify-center border-l border-border text-muted-foreground transition-colors hover:bg-white/7 hover:text-foreground"
                    >
                      <Minus className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(1)}
                      aria-label="Reset board zoom"
                      className="flex size-7 cursor-pointer items-center justify-center border-l border-border text-muted-foreground transition-colors hover:bg-white/7 hover:text-foreground"
                    >
                      <Maximize2 className="size-3" strokeWidth={1.6} aria-hidden="true" />
                    </button>
                  </div>
                  <div className="flex overflow-hidden rounded-lg border border-border bg-muted/95">
                    <span className="flex size-7 items-center justify-center text-muted-foreground">
                      <Grid className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                    </span>
                    <span className="flex size-7 items-center justify-center border-l border-border text-muted-foreground">
                      <Layers className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                    </span>
                  </div>
                </div>
              </div>

              {/* Right Always-On Sentinel Log & MCP Inspector (FIXED HEIGHT — never resizes on selection!) */}
              <div className="flex h-97.5 min-w-0 flex-col bg-muted p-4 lg:h-full">
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border pb-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {selected.name}
                    </p>
                    <p className="truncate font-mono text-xs text-muted-foreground">
                      {selected.tier} · {selected.provider} · {selected.sha}
                    </p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-card px-2.5 py-0.5 font-mono text-xs text-foreground">
                    <Activity className="size-3 text-accent" strokeWidth={1.7} aria-hidden="true" />
                    Live
                  </span>
                </div>

                <AnimatePresence initial={false} mode="wait">
                  <motion.div
                    key={selected.id}
                    initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    className="mt-3.5 flex min-h-0 flex-1 flex-col gap-3"
                  >
                    {/* Sentinel Notification */}
                    <div className="shrink-0 rounded-xl border border-accent/30 bg-accent-soft p-3">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-accent-ink">
                        <Bell className="size-3.5 text-accent" strokeWidth={1.7} aria-hidden="true" />
                        Sentinel AI notification
                      </div>
                      <p className="mt-1.5 line-clamp-3 text-foreground/90 text-xs/relaxed">
                        {selected.sentinelNote}
                      </p>
                    </div>

                    {/* Fixed 3-row Watched Log Stream */}
                    <div className="shrink-0">
                      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                        <TerminalSquare className="size-3.5" strokeWidth={1.6} aria-hidden="true" />
                        Watched log stream
                      </p>
                      <ul className="mt-1.5 flex flex-col gap-1 rounded-xl border border-border bg-background p-2.5 font-mono text-xs/5">
                        {selected.logs.map((entry) => (
                          <li key={entry.time + entry.msg} className="flex gap-2 truncate">
                            <span className="shrink-0 text-muted-foreground tabular-nums">
                              {entry.time}
                            </span>
                            <span
                              className={`truncate ${
                                entry.level === "err"
                                  ? "text-accent-ink"
                                  : entry.level === "warn"
                                    ? "text-status-warn"
                                    : "text-foreground/85"
                              }`}
                            >
                              {entry.msg}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* Fixed-height bottom MCP Action Footer */}
                    <div className="mt-2 shrink-0 border-t border-border pt-3.5">
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <McpAgent className="size-3.5 text-foreground/85" strokeWidth={1.6} aria-hidden="true" />
                          Claude Code · MCP
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono text-xs text-foreground/80">
                          <ShieldCheck className="size-3 text-status-ok" strokeWidth={1.7} aria-hidden="true" />
                          Read-only
                        </span>
                      </div>

                      {selected.mcpAction ? (
                        <button
                          type="button"
                          onClick={() =>
                            setApprovedNodes((prev) => ({
                              ...prev,
                              [selected.id]: !prev[selected.id],
                            }))
                          }
                          className={`mt-2.5 flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                            isApproved
                              ? "bg-status-ok/20 text-status-ok"
                              : "bg-foreground text-background hover:bg-white"
                          }`}
                        >
                          {isApproved ? (
                            <>
                              <Check className="size-3.5" strokeWidth={2} aria-hidden="true" />
                              Trace copied · audited
                            </>
                          ) : (
                            selected.mcpAction
                          )}
                        </button>
                      ) : (
                        <div className="mt-2.5 flex h-9 items-center justify-center rounded-full border border-border bg-card px-3 text-xs text-muted-foreground">
                          Healthy · Read-only sync active
                        </div>
                      )}
                    </div>
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
