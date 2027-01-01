import { McpAgent } from "@stepfield/icons/McpAgent";
import type { Project } from "@stepfield/contracts";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useRef, useState, type ComponentType } from "react";
import Add from "reicon-react/icons/Add";
import Coins from "reicon-react/icons/Coins";
import CreditCard from "reicon-react/icons/CreditCard";
import DocumentText from "reicon-react/icons/DocumentText";
import Folder from "reicon-react/icons/Folder";
import History from "reicon-react/icons/History";
import Home from "reicon-react/icons/Home";
import Plug from "reicon-react/icons/Plug";
import Pulse from "reicon-react/icons/Pulse";
import Search from "reicon-react/icons/Search";
import Settings from "reicon-react/icons/Settings";
import Warning from "reicon-react/icons/Warning";
import { api } from "~/lib/api";
import { buildWorkspacePath } from "~/lib/workspace-routes";
import { HorizontalScrollRail } from "./horizontal-scroll-rail";

type IconComponent = ComponentType<{
  size?: number | string;
  weight?: "Outline" | "Filled";
  className?: string;
  "aria-hidden"?: boolean;
}>;

type SearchFilter =
  | "all"
  | "projects"
  | "deployments"
  | "incidents"
  | "connections"
  | "pages";

const FILTERS: ReadonlyArray<{ id: SearchFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "projects", label: "Projects" },
  { id: "deployments", label: "Deployments" },
  { id: "incidents", label: "Incidents" },
  { id: "connections", label: "Connections" },
  { id: "pages", label: "Pages" },
];

const WORKSPACE_PAGES: ReadonlyArray<{
  section: string;
  label: string;
  keywords: string;
  icon: IconComponent;
}> = [
  { section: "", label: "Overview", keywords: "home dashboard", icon: Home },
  { section: "projects", label: "Projects", keywords: "apps services", icon: Folder },
  {
    section: "deployments",
    label: "Deployments",
    keywords: "releases builds commits",
    icon: Pulse,
  },
  { section: "incidents", label: "Incidents", keywords: "alerts errors outages", icon: Warning },
  { section: "logs", label: "Live Logs", keywords: "runtime streams", icon: DocumentText },
  {
    section: "connections",
    label: "Connections",
    keywords: "integrations providers github vercel cloudflare",
    icon: Plug,
  },
  {
    section: "mcp",
    label: "Remote MCP & Policies",
    keywords: "claude codex cursor agents oauth",
    icon: McpAgent,
  },
  { section: "spend", label: "Spend & Scaling", keywords: "cost billing usage", icon: Coins },
  { section: "audit", label: "Audit Trail", keywords: "events security history", icon: History },
  { section: "billing", label: "Billing & Plan", keywords: "quota upgrade plan", icon: CreditCard },
  {
    section: "settings",
    label: "Settings & Security",
    keywords: "profile members keys appearance",
    icon: Settings,
  },
];

interface PaletteItem {
  id: string;
  category: Exclude<SearchFilter, "all">;
  title: string;
  subtitle: string;
  meta?: string;
  icon: IconComponent;
  isAccent?: boolean;
  onSelect: () => void;
}

function CommandEmptyGridArt() {
  const uid = useId().replace(/:/g, "");
  const gridCols = [46, 92, 138, 184, 230, 276, 322, 368];
  const gridRows = [46, 92, 138, 184];

  return (
    <div
      className="flex h-full w-full items-center justify-center overflow-hidden px-3 py-2 select-none"
      aria-label="Type to search projects, deployments, incidents, and connections"
    >
      {/* Pure fluid SVG renders at the exact fitted scale on frame 0 — zero resize jump */}
      <svg
        viewBox="0 0 414 230"
        preserveAspectRatio="xMidYMid meet"
        className="block h-full max-h-[230px] w-full max-w-[414px]"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id={`cmd-mask-grad-${uid}`} cx="50%" cy="50%" r="52%">
            <stop offset="48%" stopColor="white" stopOpacity="1" />
            <stop offset="100%" stopColor="white" stopOpacity="0" />
          </radialGradient>
          <mask id={`cmd-grid-mask-${uid}`}>
            <rect width="414" height="230" fill={`url(#cmd-mask-grad-${uid})`} />
          </mask>
          <radialGradient id={`cmd-glow-${uid}`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Fading architectural 9x5 grid lines */}
        <g mask={`url(#cmd-grid-mask-${uid})`} stroke="var(--sf-line)" strokeWidth="1">
          {gridCols.map((x) => (
            <line key={`v-${x}`} x1={x} y1={0} x2={x} y2={230} />
          ))}
          {gridRows.map((y) => (
            <line key={`h-${y}`} x1={0} y1={y} x2={414} y2={y} />
          ))}
        </g>

        {/* Center 3x3 clearing */}
        <rect
          x="138"
          y="46"
          width="138"
          height="138"
          fill="var(--sf-popover)"
          stroke="var(--sf-line)"
          strokeWidth="1"
        />

        {/* Soft center accent glow */}
        <circle cx="207" cy="115" r="64" fill={`url(#cmd-glow-${uid})`} />

        {/* Prominent central accent search tile */}
        <rect
          x="165"
          y="73"
          width="84"
          height="84"
          fill="var(--sf-control)"
          stroke="var(--accent)"
          strokeOpacity="0.6"
          strokeWidth="1"
        />
        <g
          transform="translate(191, 99)"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="14" cy="14" r="10.5" />
          <line x1="21.5" y1="21.5" x2="29" y2="29" />
        </g>

        {/* Left 5 icon tiles */}
        <g fill="var(--sf-control)" stroke="var(--sf-line-strong)" strokeWidth="1">
          <rect x="51" y="5" width="36" height="36" />
          <rect x="97" y="51" width="36" height="36" />
          <rect x="28" y="97" width="36" height="36" />
          <rect x="97" y="143" width="36" height="36" />
          <rect x="51" y="189" width="36" height="36" />
        </g>
        {/* Right 5 icon tiles */}
        <g fill="var(--sf-control)" stroke="var(--sf-line-strong)" strokeWidth="1">
          <rect x="281" y="51" width="36" height="36" />
          <rect x="327" y="5" width="36" height="36" />
          <rect x="350" y="97" width="36" height="36" />
          <rect x="281" y="143" width="36" height="36" />
          <rect x="327" y="189" width="36" height="36" />
        </g>

        {/* Tile glyphs */}
        <g
          fill="none"
          stroke="var(--foreground)"
          strokeOpacity="0.82"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {/* Diamond (51,5) */}
          <rect x="65" y="19" width="8" height="8" transform="rotate(45 69 23)" />

          {/* List + key (97,51) */}
          <g transform="translate(107, 61)">
            <path d="M1.5 3.5h8.5M1.5 7.5h6M1.5 11.5h4.5" />
            <circle cx="11.5" cy="10" r="2.2" />
            <path d="M10 11.6 7.8 13.8M8.7 12.9l1.1 1.1" />
          </g>

          {/* Dashed hexagon (28,97) */}
          <polygon
            points="46,107.5 52.5,111.25 52.5,118.75 46,122.5 39.5,118.75 39.5,111.25"
            strokeDasharray="2.4 2.4"
          />

          {/* Stacked layers (97,143) */}
          <g transform="translate(107, 153)">
            <polygon points="8,1.5 14.5,5 8,8.5 1.5,5" />
            <polyline points="1.5,8.5 8,12 14.5,8.5" />
            <polyline points="1.5,12 8,15.5 14.5,12" />
          </g>

          {/* Devices (51,189) */}
          <g transform="translate(61, 199)">
            <rect x="1" y="2.5" width="11" height="8" rx="1.2" />
            <path d="M4.5 13.5h4" />
            <rect x="10.5" y="7" width="4.5" height="7" rx="1" fill="var(--sf-control)" />
          </g>

          {/* Stopwatch (281,51) */}
          <g transform="translate(291, 61)">
            <circle cx="8" cy="9.5" r="5.5" />
            <path d="M8 9.5V6.8M6 2h4M12.5 4.5l1.2-1.2" />
          </g>

          {/* 3-hexagon cluster (327,5) */}
          <g transform="translate(337, 15)">
            <polygon points="8,1 10.6,2.5 10.6,5.5 8,7 5.4,5.5 5.4,2.5" />
            <polygon points="4.6,7.5 7.2,9 7.2,12 4.6,13.5 2,12 2,9" />
            <polygon points="11.4,7.5 14,9 14,12 11.4,13.5 8.8,12 8.8,9" />
          </g>

          {/* Globe 1 (350,97) */}
          <g transform="translate(360, 107)">
            <circle cx="8" cy="8" r="6" />
            <ellipse cx="8" cy="8" rx="2.6" ry="6" />
            <line x1="2" y1="8" x2="14" y2="8" />
          </g>

          {/* Globe 2 (281,143) */}
          <g transform="translate(291, 153)">
            <circle cx="8" cy="8" r="6" />
            <ellipse cx="8" cy="8" rx="2.6" ry="6" />
            <line x1="2" y1="8" x2="14" y2="8" />
          </g>

          {/* Database (327,189) */}
          <g transform="translate(337, 199)">
            <ellipse cx="8" cy="3.5" rx="5.5" ry="2.2" />
            <path d="M2.5 3.5v9c0 1.2 2.5 2.2 5.5 2.2s5.5-1 5.5-2.2v-9" />
            <path d="M2.5 8c0 1.2 2.5 2.2 5.5 2.2s5.5-1 5.5-2.2" />
          </g>
        </g>
      </svg>
    </div>
  );
}

export function CommandPalette({
  open,
  onOpenChange,
  orgId,
  orgSlug,
  projects = [],
  onCreateProject,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  orgId?: string;
  orgSlug: string;
  projects?: Project[];
  onCreateProject?: () => void;
}) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const [query, setQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<SearchFilter>("all");
  const [activeIndex, setActiveIndex] = useState(0);

  const deploymentsQuery = useQuery({
    queryKey: ["deployments", orgId, ""],
    queryFn: () => api.listDeployments(orgId, null),
    enabled: open && Boolean(orgId),
  });

  const incidentsQuery = useQuery({
    queryKey: ["incidents", orgId, ""],
    queryFn: () => api.listIncidents(orgId, null),
    enabled: open && Boolean(orgId),
  });

  const connectionsQuery = useQuery({
    queryKey: ["connections", orgId],
    queryFn: () => api.listConnections(orgId),
    enabled: open && Boolean(orgId),
  });

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenChange(!open);
      } else if (e.key === "Escape" && open) {
        onOpenChange(false);
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveFilter("all");
      setActiveIndex(0);
      const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
      return () => window.clearTimeout(timer);
    }
  }, [open]);

  const showEmptyPrompt = query.trim().length === 0 && activeFilter === "all";
  const isFetching =
    (activeFilter === "all" || activeFilter === "deployments") && deploymentsQuery.isLoading
      ? true
      : (activeFilter === "all" || activeFilter === "incidents") && incidentsQuery.isLoading
        ? true
        : (activeFilter === "all" || activeFilter === "connections") && connectionsQuery.isLoading;

  const results = useMemo<PaletteItem[]>(() => {
    if (showEmptyPrompt) return [];
    const q = query.trim().toLowerCase();
    const matches = (haystack: string) => !q || haystack.toLowerCase().includes(q);
    const items: PaletteItem[] = [];

    if (activeFilter === "all" || activeFilter === "projects") {
      if (onCreateProject && activeFilter === "all" && q && matches("create new project add")) {
        items.push({
          id: "action-create-project",
          category: "projects",
          title: "Create new project",
          subtitle: "Action",
          icon: Add,
          isAccent: true,
          onSelect: () => {
            onOpenChange(false);
            onCreateProject();
          },
        });
      }
      for (const p of projects) {
        if (matches(`${p.name} ${p.slug} ${p.environment} ${p.repoFullName ?? ""}`)) {
          items.push({
            id: `project-${p.id}`,
            category: "projects",
            title: p.name,
            subtitle: p.repoFullName ?? p.slug,
            meta: p.environment,
            icon: Folder,
            onSelect: () => {
              void navigate({ href: buildWorkspacePath(orgSlug, `projects/${p.slug}`) });
              onOpenChange(false);
            },
          });
        }
      }
    }

    if (activeFilter === "all" || activeFilter === "deployments") {
      for (const d of deploymentsQuery.data?.items ?? []) {
        const sha = d.commitSha?.slice(0, 7) ?? d.externalDeploymentId.slice(0, 8);
        const label = d.commitMessage ?? `${d.provider} deployment`;
        if (matches(`${sha} ${label} ${d.provider} ${d.environment} ${d.status}`)) {
          items.push({
            id: `dep-${d.id}`,
            category: "deployments",
            title: label,
            subtitle: `${d.provider} · ${sha}`,
            meta: d.status,
            icon: Pulse,
            onSelect: () => {
              void navigate({ href: buildWorkspacePath(orgSlug, "deployments") });
              onOpenChange(false);
            },
          });
        }
      }
    }

    if (activeFilter === "all" || activeFilter === "incidents") {
      for (const inc of incidentsQuery.data?.items ?? []) {
        if (
          matches(
            `${inc.title} ${inc.summary} ${inc.severity} ${inc.status} ${inc.rootCauseCommitSha ?? ""}`,
          )
        ) {
          items.push({
            id: `inc-${inc.id}`,
            category: "incidents",
            title: inc.title,
            subtitle: inc.summary,
            meta: inc.severity,
            icon: Warning,
            onSelect: () => {
              void navigate({ href: buildWorkspacePath(orgSlug, "incidents") });
              onOpenChange(false);
            },
          });
        }
      }
    }

    if (activeFilter === "all" || activeFilter === "connections") {
      for (const conn of connectionsQuery.data?.items ?? []) {
        if (matches(`${conn.displayName} ${conn.provider} ${conn.status}`)) {
          items.push({
            id: `conn-${conn.id}`,
            category: "connections",
            title: conn.displayName,
            subtitle: `${conn.provider} · KEK v${conn.kmsKeyVersion}`,
            meta: conn.status,
            icon: Plug,
            onSelect: () => {
              void navigate({ href: buildWorkspacePath(orgSlug, "connections") });
              onOpenChange(false);
            },
          });
        }
      }
    }

    if (activeFilter === "all" || activeFilter === "pages") {
      for (const page of WORKSPACE_PAGES) {
        if (matches(`${page.label} ${page.section} ${page.keywords}`)) {
          items.push({
            id: `page-${page.section || "overview"}`,
            category: "pages",
            title: page.label,
            subtitle: `/${orgSlug}${page.section ? `/${page.section}` : ""}`,
            icon: page.icon,
            onSelect: () => {
              void navigate({ href: buildWorkspacePath(orgSlug, page.section) });
              onOpenChange(false);
            },
          });
        }
      }
    }

    return items.slice(0, 40);
  }, [
    showEmptyPrompt,
    query,
    activeFilter,
    projects,
    deploymentsQuery.data,
    incidentsQuery.data,
    connectionsQuery.data,
    onCreateProject,
    navigate,
    orgSlug,
    onOpenChange,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, activeFilter]);

  useEffect(() => {
    const activeItem = results[activeIndex];
    if (!activeItem) return;
    itemRefs.current.get(activeItem.id)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, results]);

  if (!open) return null;

  function cycleFilter(direction: 1 | -1) {
    const idx = FILTERS.findIndex((f) => f.id === activeFilter);
    const nextIdx = (idx + direction + FILTERS.length) % FILTERS.length;
    setActiveFilter(FILTERS[nextIdx]!.id);
    inputRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Tab") {
      e.preventDefault();
      cycleFilter(e.shiftKey ? -1 : 1);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (results.length === 0) return;
      setActiveIndex((prev) => (prev + 1) % results.length);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (results.length === 0) return;
      setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
      return;
    }
    if (e.key === "Enter") {
      const target = results[activeIndex];
      if (target) {
        e.preventDefault();
        target.onSelect();
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-3 pt-[8vh] backdrop-blur-xs sm:px-4 sm:pt-[13vh]"
      onClick={() => onOpenChange(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search workspace"
        onKeyDown={handleKeyDown}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-sf-line-strong bg-sf-popover shadow-[0_28px_72px_-20px_rgba(0,0,0,0.55)]"
      >
        {/* Top search input row */}
        <div className="flex items-center gap-3 px-4 py-3">
          <Search
            size={18}
            weight="Outline"
            className="shrink-0 text-muted-foreground"
            aria-hidden
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects, deployments, incidents and connections"
            aria-label="Search projects, deployments, incidents and connections"
            className="h-7 min-w-0 flex-1 bg-transparent text-[14px] text-foreground focus:outline-none"
          />
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Close search"
            className="inline-flex h-6 shrink-0 cursor-pointer items-center rounded-md border border-sf-line bg-sf-control px-2 font-mono text-xs text-muted-foreground transition-colors hover:border-sf-line-strong hover:text-foreground"
          >
            Esc
          </button>
        </div>

        {/* Filter pills row */}
        <div className="border-b border-sf-line pb-3">
          <HorizontalScrollRail
            role="group"
            ariaLabel="Filter search results"
            prevLabel="Previous filters"
            nextLabel="More filters"
            railClassName="scroll-px-9 gap-1.5 px-4 py-0.5"
          >
            {FILTERS.map((filter) => {
              const active = activeFilter === filter.id;
              return (
                <button
                  key={filter.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setActiveFilter(filter.id);
                    inputRef.current?.focus();
                  }}
                  className={`h-7 shrink-0 cursor-pointer rounded-lg px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    active
                      ? "bg-foreground text-background"
                      : "border border-sf-line bg-transparent text-foreground/85 hover:border-sf-line-strong hover:bg-sf-hover"
                  }`}
                >
                  {filter.label}
                </button>
              );
            })}
          </HorizontalScrollRail>
        </div>

        {/* Results / empty state viewport */}
        <div className="h-56 overflow-y-auto p-2 sm:h-76">
          {showEmptyPrompt ? (
            <CommandEmptyGridArt />
          ) : results.length === 0 && isFetching ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <span className="flex size-10 items-center justify-center rounded-xl border border-sf-line bg-sf-elevated text-muted-foreground">
                <Search size={18} weight="Outline" aria-hidden />
              </span>
              <p className="mt-3.5 text-[14px] font-medium text-foreground">
                Searching workspace…
              </p>
            </div>
          ) : results.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <span className="flex size-10 items-center justify-center rounded-xl border border-sf-line bg-sf-elevated text-muted-foreground">
                <Search size={18} weight="Outline" aria-hidden />
              </span>
              <p className="mt-3.5 text-[14px] font-medium text-foreground">
                No results found
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Try another search term or switch filters.
              </p>
            </div>
          ) : (
            <ul role="listbox" aria-label="Search results" className="space-y-0.5">
              {results.map((item, idx) => {
                const Icon = item.icon;
                const selected = idx === activeIndex;
                return (
                  <li key={item.id} role="option" aria-selected={selected}>
                    <button
                      ref={(el) => {
                        if (el) itemRefs.current.set(item.id, el);
                        else itemRefs.current.delete(item.id);
                      }}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={item.onSelect}
                      className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
                        selected ? "bg-sf-hover ring-1 ring-sf-line" : "hover:bg-sf-hover"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon
                          size={16}
                          className={`shrink-0 ${
                            item.isAccent ? "text-accent" : "text-muted-foreground"
                          }`}
                          aria-hidden
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] font-medium text-foreground">
                            {item.title}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {item.subtitle}
                          </span>
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">
                        {item.meta ?? item.category}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer keyboard hints */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-sf-line bg-sf-inset px-4 py-2.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <kbd className="inline-flex size-5 items-center justify-center rounded-md border border-sf-line bg-sf-control font-mono text-xs text-foreground/80">
              ↑
            </kbd>
            <kbd className="inline-flex size-5 items-center justify-center rounded-md border border-sf-line bg-sf-control font-mono text-xs text-foreground/80">
              ↓
            </kbd>
            <span>Move</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <kbd className="inline-flex h-5 items-center rounded-md border border-sf-line bg-sf-control px-1.5 font-mono text-xs text-foreground/80">
              Enter
            </kbd>
            <span>Open</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <kbd className="inline-flex h-5 items-center rounded-md border border-sf-line bg-sf-control px-1.5 font-mono text-xs text-foreground/80">
              Tab
            </kbd>
            <span>Next filter</span>
          </span>
        </div>
      </div>
    </div>
  );
}
