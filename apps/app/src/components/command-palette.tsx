import { McpAgent } from "@stepfield/icons/McpAgent";
import type { Project } from "@stepfield/contracts";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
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
import ShieldCheck from "reicon-react/icons/ShieldCheck";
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
    section: "approvals",
    label: "Approvals",
    keywords: "queue rollbacks mutations",
    icon: ShieldCheck,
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
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <span className="flex size-10 items-center justify-center rounded-xl border border-sf-line bg-sf-elevated text-muted-foreground">
                <Search size={18} weight="Outline" aria-hidden />
              </span>
              <p className="mt-3.5 text-[14px] font-medium text-foreground">
                Nothing here yet
              </p>
              <p className="mt-1 text-xs text-muted-foreground">Type to search.</p>
            </div>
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
