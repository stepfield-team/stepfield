import { McpAgent } from "@stepfield/icons/McpAgent";
import type { Project } from "@stepfield/contracts";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  Database,
  Globe,
  Layers,
  MonitorSmartphone,
  Search as LucideSearch,
  Timer,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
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
  return (
    <div
      className="relative flex h-full w-full items-center justify-center overflow-hidden select-none"
      aria-label="Type to search projects, deployments, incidents, and connections"
    >
      {/* Fading architectural 9x5 grid canvas */}
      <div className="relative h-[230px] w-[414px] max-w-full">
        {/* Background grid lines with radial edge fade */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              "linear-gradient(to right, var(--sf-line) 1px, transparent 1px), linear-gradient(to bottom, var(--sf-line) 1px, transparent 1px)",
            backgroundSize: "46px 46px",
            maskImage:
              "radial-gradient(ellipse 76% 78% at 50% 50%, black 42%, transparent 98%)",
            WebkitMaskImage:
              "radial-gradient(ellipse 76% 78% at 50% 50%, black 42%, transparent 98%)",
          }}
        />

        {/* Center 3x3 clearing covering interior grid lines */}
        <div
          aria-hidden="true"
          className="absolute top-[46px] left-[138px] flex h-[138px] w-[138px] items-center justify-center border border-sf-line bg-sf-popover"
        >
          {/* Prominent central accent search tile */}
          <div className="flex size-[84px] items-center justify-center border border-accent/55 bg-sf-control/90 shadow-[0_0_30px_-12px_color-mix(in_srgb,var(--accent)_45%,transparent)]">
            <LucideSearch
              className="size-8 text-accent"
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </div>
        </div>

        {/* Left 5 icon tiles */}
        {/* Col 2, Row 1: Diamond */}
        <div
          aria-hidden="true"
          className="absolute top-[5px] left-[51px] flex size-[36px] items-center justify-center border border-sf-line-strong bg-sf-control text-foreground/85"
        >
          <svg
            viewBox="0 0 20 20"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          >
            <rect x="6" y="6" width="8" height="8" transform="rotate(45 10 10)" />
          </svg>
        </div>

        {/* Col 3, Row 2: List + key */}
        <div
          aria-hidden="true"
          className="absolute top-[51px] left-[97px] flex size-[36px] items-center justify-center border border-sf-line-strong bg-sf-control text-foreground/85"
        >
          <svg
            viewBox="0 0 20 20"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3.5 5.5h8.5M3.5 9.5h6M3.5 13.5h4.5" />
            <circle cx="13.5" cy="12" r="2.2" />
            <path d="M12 13.6 9.8 15.8M10.7 14.9l1.1 1.1" />
          </svg>
        </div>

        {/* Col 1, Row 3: Dashed hexagon */}
        <div
          aria-hidden="true"
          className="absolute top-[97px] left-[28px] flex size-[36px] items-center justify-center border border-sf-line-strong bg-sf-control text-foreground/85"
        >
          <svg
            viewBox="0 0 20 20"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="2.5 2.5"
          >
            <polygon points="10,2.5 16.5,6.25 16.5,13.75 10,17.5 3.5,13.75 3.5,6.25" />
          </svg>
        </div>

        {/* Col 3, Row 4: Stacked layers */}
        <div
          aria-hidden="true"
          className="absolute top-[143px] left-[97px] flex size-[36px] items-center justify-center border border-sf-line-strong bg-sf-control text-foreground/85"
        >
          <Layers className="size-4" strokeWidth={1.6} />
        </div>

        {/* Col 2, Row 5: Devices */}
        <div
          aria-hidden="true"
          className="absolute top-[189px] left-[51px] flex size-[36px] items-center justify-center border border-sf-line-strong bg-sf-control text-foreground/85"
        >
          <MonitorSmartphone className="size-4" strokeWidth={1.6} />
        </div>

        {/* Right 5 icon tiles */}
        {/* Col 7, Row 2: Stopwatch */}
        <div
          aria-hidden="true"
          className="absolute top-[51px] left-[281px] flex size-[36px] items-center justify-center border border-sf-line-strong bg-sf-control text-foreground/85"
        >
          <Timer className="size-4" strokeWidth={1.6} />
        </div>

        {/* Col 8, Row 1: 3-hexagon cluster */}
        <div
          aria-hidden="true"
          className="absolute top-[5px] left-[327px] flex size-[36px] items-center justify-center border border-sf-line-strong bg-sf-control text-foreground/85"
        >
          <svg
            viewBox="0 0 20 20"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          >
            <polygon points="10,3 12.6,4.5 12.6,7.5 10,9 7.4,7.5 7.4,4.5" />
            <polygon points="6.6,9.5 9.2,11 9.2,14 6.6,15.5 4,14 4,11" />
            <polygon points="13.4,9.5 16,11 16,14 13.4,15.5 10.8,14 10.8,11" />
          </svg>
        </div>

        {/* Col 9, Row 3: Globe */}
        <div
          aria-hidden="true"
          className="absolute top-[97px] left-[350px] flex size-[36px] items-center justify-center border border-sf-line-strong bg-sf-control text-foreground/85"
        >
          <Globe className="size-4" strokeWidth={1.6} />
        </div>

        {/* Col 7, Row 4: Globe */}
        <div
          aria-hidden="true"
          className="absolute top-[143px] left-[281px] flex size-[36px] items-center justify-center border border-sf-line-strong bg-sf-control text-foreground/85"
        >
          <Globe className="size-4" strokeWidth={1.6} />
        </div>

        {/* Col 8, Row 5: Database */}
        <div
          aria-hidden="true"
          className="absolute top-[189px] left-[327px] flex size-[36px] items-center justify-center border border-sf-line-strong bg-sf-control text-foreground/85"
        >
          <Database className="size-4" strokeWidth={1.6} />
        </div>
      </div>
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
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-4 pt-[13vh] backdrop-blur-xs"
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
        <div
          role="group"
          aria-label="Filter search results"
          className="flex items-center gap-1.5 overflow-x-auto border-b border-sf-line px-4 pb-3"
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
        </div>

        {/* Results / empty state viewport */}
        <div className="h-76 overflow-y-auto p-2">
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
