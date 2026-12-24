import { McpAgent } from "@stepfield/icons/McpAgent";
import { StepfieldMark } from "@stepfield/ui/logo";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@stepfield/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@stepfield/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@stepfield/ui/tooltip";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import Add from "reicon-react/icons/Add";
import Buildings from "reicon-react/icons/Buildings";
import Check from "reicon-react/icons/Check";
import ChevronDown from "reicon-react/icons/ChevronDown";
import ChevronExpandY from "reicon-react/icons/ChevronExpandY";
import ChevronRight from "reicon-react/icons/ChevronRight";
import Coins from "reicon-react/icons/Coins";
import CreditCard from "reicon-react/icons/CreditCard";
import Crown from "reicon-react/icons/Crown";
import DocumentText from "reicon-react/icons/DocumentText";
import Folder from "reicon-react/icons/Folder";
import History from "reicon-react/icons/History";
import Home from "reicon-react/icons/Home";
import Logout from "reicon-react/icons/Logout";
import Menu from "reicon-react/icons/Menu";
import Monitor from "reicon-react/icons/Monitor";
import Moon from "reicon-react/icons/Moon";
import Plug from "reicon-react/icons/Plug";
import Pulse from "reicon-react/icons/Pulse";
import Search from "reicon-react/icons/Search";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import SidebarLeft from "reicon-react/icons/SidebarLeft";
import SidebarRight from "reicon-react/icons/SidebarRight";
import Sun from "reicon-react/icons/Sun";
import User from "reicon-react/icons/User";
import Users from "reicon-react/icons/Users";
import Warning from "reicon-react/icons/Warning";
import X from "reicon-react/icons/X";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { CONSOLE_CONFIG } from "~/lib/config";
import { type ThemeMode, useThemePreference } from "~/lib/preferences";
import { buildWorkspacePath, parseConsolePath } from "~/lib/workspace-routes";
import { CommandPalette } from "./command-palette";
import { CreateProjectDialog } from "./create-project-dialog";
import { SettingsModal, type SettingsTab } from "./settings-modal";
import { WorkspaceTransitionLoader } from "./workspace-transition-loader";

type IconComponent = ComponentType<{
  size?: number | string;
  weight?: "Outline" | "Filled";
  strokeWidth?: number | string;
  className?: string;
  "aria-hidden"?: boolean;
}>;

const PRIMARY_NAV: ReadonlyArray<{ section: string; label: string; icon: IconComponent }> = [
  { section: "", label: "Overview", icon: Home },
  { section: "projects", label: "Projects", icon: Folder },
  { section: "deployments", label: "Deployments", icon: Pulse },
  { section: "incidents", label: "Incidents", icon: Warning },
  { section: "logs", label: "Logs", icon: DocumentText },
  { section: "connections", label: "Connections", icon: Plug },
  { section: "approvals", label: "Approvals", icon: ShieldCheck },
  { section: "mcp", label: "Remote MCP", icon: McpAgent },
];

const SECONDARY_NAV: ReadonlyArray<{ section: string; label: string; icon: IconComponent }> = [
  { section: "spend", label: "Spend", icon: Coins },
  { section: "audit", label: "Audit Trail", icon: History },
];

const SECTION_LABELS: Record<string, string> = {
  "": "Overview",
  projects: "Projects",
  board: "Infra Board",
  deployments: "Deployments",
  incidents: "Incidents",
  logs: "Logs",
  spend: "Spend",
  connections: "Connections",
  approvals: "Approvals",
  mcp: "Remote MCP",
  audit: "Audit Trail",
  billing: "Billing & Plan",
  settings: "Settings",
};

function getInitials(nameOrEmail: string): string {
  const parts = nameOrEmail.trim().split(/[\s@._-]+/).filter(Boolean);
  if (parts.length === 0) return "S";
  if (parts.length === 1) return parts[0]!.slice(0, 1).toUpperCase();
  return (parts[0]!.slice(0, 1) + parts[1]!.slice(0, 1)).toUpperCase();
}

function RailTooltip({
  enabled,
  label,
  shortcut,
  side = "right",
  children,
}: {
  enabled: boolean;
  label: string;
  shortcut?: string | string[];
  side?: "top" | "right" | "bottom" | "left";
  children: ReactNode;
}) {
  if (!enabled) return <>{children}</>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} shortcut={shortcut}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const { data: orgs, isPending: orgsPending } = authClient.useListOrganizations();
  const activatingRef = useRef(false);

  const [cmdOpen, setCmdOpen] = useState(false);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("profile");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [projectsExpanded, setProjectsExpanded] = useState(true);
  const [accountOpen, setAccountOpen] = useState(false);
  const [appearanceMenuOpen, setAppearanceMenuOpen] = useState(false);
  const [switchingOrgName, setSwitchingOrgName] = useState<string | null>(null);
  const [themeMode, setThemeMode] = useThemePreference();
  const [liveStatus, setLiveStatus] = useState<"connecting" | "live" | "offline">(
    "connecting",
  );
  const appearanceTimerRef = useRef<number | null>(null);

  // Restore saved compact sidebar preference cleanly
  useEffect(() => {
    if (typeof window !== "undefined" && window.localStorage.getItem("sf-sidebar-collapsed") === "true") {
      setCollapsed(true);
    }
  }, []);

  const setCompactSidebar = (next: boolean) => {
    setCollapsed(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("sf-sidebar-collapsed", next ? "true" : "false");
    }
  };

  const openSettings = (nextTab: SettingsTab) => {
    setAccountOpen(false);
    setMobileOpen(false);
    setSettingsTab(nextTab);
    setSettingsOpen(true);
  };

  const activeOrgId = session?.session?.activeOrganizationId ?? "";
  const orgList = orgs ?? [];
  const hasOrgs = orgList.length > 0;
  const { slug: urlSlug, section: currentSection, projectSlug } = parseConsolePath(pathname);
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });

  // Open the Settings modal automatically when visiting /$orgSlug/settings directly
  useEffect(() => {
    if (currentSection === "settings") {
      const raw = new URLSearchParams(searchStr).get("tab");
      const mapped: SettingsTab =
        raw === "appearance" ||
        raw === "security" ||
        raw === "organization" ||
        raw === "members" ||
        raw === "billing"
          ? raw
          : "profile";
      setSettingsTab(mapped);
      setSettingsOpen(true);
    }
  }, [currentSection, searchStr]);

  // Global keyboard shortcut: Cmd/Ctrl + B toggles sidebar rail cleanly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setCollapsed((v) => {
          const next = !v;
          if (typeof window !== "undefined") {
            window.localStorage.setItem("sf-sidebar-collapsed", next ? "true" : "false");
          }
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const activeOrg =
    orgList.find((org) => org.id === activeOrgId) ?? orgList[0] ?? null;
  const urlOrg = urlSlug ? orgList.find((org) => org.slug === urlSlug) : null;
  const resolvedOrgId = urlOrg?.id === activeOrgId ? activeOrgId : undefined;

  const projectsQuery = useQuery({
    queryKey: ["projects", resolvedOrgId],
    queryFn: () => api.listProjects(resolvedOrgId),
    enabled: Boolean(session?.user && resolvedOrgId),
  });

  const billingQuery = useQuery({
    queryKey: ["billing", resolvedOrgId],
    queryFn: () => api.getBilling(resolvedOrgId),
    enabled: Boolean(session?.user && resolvedOrgId),
  });

  const overviewQuery = useQuery({
    queryKey: ["overview", resolvedOrgId],
    queryFn: () => api.getOverview(resolvedOrgId),
    enabled: Boolean(session?.user && resolvedOrgId),
  });

  useEffect(() => {
    if (!sessionPending && !session?.user) {
      const search = typeof window !== "undefined" ? window.location.search : "";
      const next = `${pathname}${search}`;
      const target =
        next && next !== "/" ? `/sign-in?next=${encodeURIComponent(next)}` : "/sign-in";
      window.location.replace(target);
    }
  }, [sessionPending, session?.user, pathname]);

  useEffect(() => {
    if (!sessionPending && !orgsPending && session?.user && orgs && orgs.length === 0) {
      window.location.replace("/workspace-setup");
    }
  }, [sessionPending, orgsPending, session?.user, orgs]);

  useEffect(() => {
    if (sessionPending || orgsPending || !session?.user || !hasOrgs) return;

    if (urlOrg && urlOrg.id !== activeOrgId && !activatingRef.current) {
      activatingRef.current = true;
      void authClient.organization
        .setActive({ organizationId: urlOrg.id })
        .then(() => queryClient.invalidateQueries())
        .finally(() => {
          activatingRef.current = false;
        });
      return;
    }

    if (!activeOrgId && activeOrg && !activatingRef.current) {
      activatingRef.current = true;
      void authClient.organization
        .setActive({ organizationId: activeOrg.id })
        .then(() => queryClient.invalidateQueries())
        .finally(() => {
          activatingRef.current = false;
        });
      return;
    }

    if (activeOrg && (!urlSlug || !urlOrg)) {
      const search = typeof window !== "undefined" ? window.location.search : "";
      const targetSection = projectSlug ? `projects/${projectSlug}` : currentSection;
      const targetPath = buildWorkspacePath(activeOrg.slug, targetSection);
      void navigate({ href: `${targetPath}${search}`, replace: true });
    }
  }, [
    sessionPending,
    orgsPending,
    session?.user,
    hasOrgs,
    urlSlug,
    urlOrg,
    activeOrgId,
    activeOrg,
    currentSection,
    projectSlug,
    queryClient,
    navigate,
  ]);

  useEffect(() => {
    if (!session?.user || !activeOrgId) return;
    const source = new EventSource(`${CONSOLE_CONFIG.apiUrl}/api/v1/stream/events`, {
      withCredentials: true,
    });

    source.addEventListener("connected", () => setLiveStatus("live"));
    source.addEventListener("heartbeat", () => setLiveStatus("live"));
    const refresh = () => {
      void queryClient.invalidateQueries();
    };
    source.addEventListener("deployment.updated", refresh);
    source.addEventListener("incident.updated", refresh);
    source.addEventListener("approval.created", refresh);
    source.addEventListener("approval.decided", refresh);
    source.addEventListener("connection.synced", refresh);
    source.onerror = () => setLiveStatus("offline");

    return () => source.close();
  }, [session?.user, activeOrgId, queryClient]);

  async function switchOrg(nextOrgId: string) {
    const targetOrg = orgList.find((o) => o.id === nextOrgId);
    if (!targetOrg || nextOrgId === activeOrgId) return;
    setSwitchingOrgName(targetOrg.name);
    const minHold = new Promise((r) => setTimeout(r, 650));
    try {
      await Promise.all([
        authClient.organization.setActive({ organizationId: nextOrgId }),
        minHold,
      ]);
      await queryClient.invalidateQueries();
      void navigate({ href: buildWorkspacePath(targetOrg.slug, currentSection) });
    } finally {
      window.setTimeout(() => setSwitchingOrgName(null), 260);
    }
  }

  async function handleSignOut() {
    await authClient.signOut();
    window.location.href = "/sign-in";
  }

  if (sessionPending) {
    return (
      <WorkspaceTransitionLoader
        title="Opening your workspace"
        description="Checking your account session…"
      />
    );
  }
  if (!session?.user) {
    return (
      <WorkspaceTransitionLoader
        title="Redirecting to sign in"
        description="This takes a few seconds"
      />
    );
  }
  if (orgsPending) {
    return (
      <WorkspaceTransitionLoader
        title="Loading your workspaces"
        description="This takes a few seconds"
      />
    );
  }
  if (!hasOrgs || !activeOrg) {
    return (
      <WorkspaceTransitionLoader
        title="Opening workspace setup"
        description="Preparing your organization settings…"
      />
    );
  }
  if (switchingOrgName) {
    return (
      <WorkspaceTransitionLoader
        title={`Opening ${switchingOrgName}`}
        description="Applying your workspace settings…"
      />
    );
  }
  if (!activeOrgId || !urlOrg || urlOrg.id !== activeOrgId) {
    return (
      <WorkspaceTransitionLoader
        title="Opening your workspace"
        description="Applying your workspace settings…"
      />
    );
  }

  const resolvedSlug = urlOrg.slug;
  const projectList = projectsQuery.data?.items ?? [];
  const planName = billingQuery.data?.planName ?? "Starter";
  const projectsUsed = billingQuery.data?.usage.projects.used ?? projectList.length;
  const projectsLimit = billingQuery.data?.usage.projects.limit ?? 2;
  const projectsRatio =
    projectsLimit === null || projectsLimit === 0
      ? 0.16
      : Math.min(1, projectsUsed / projectsLimit);
  const projectsAtLimit = projectsLimit !== null && projectsUsed >= projectsLimit;
  const pendingApprovals = overviewQuery.data?.counts.pendingApprovals ?? 0;
  const activeConnections = overviewQuery.data?.counts.connections ?? 0;
  const activeProject = projectSlug
    ? projectList.find((p) => p.slug === projectSlug) ?? null
    : null;

  const userEmail = session.user.email;
  const userDisplay = session.user.name || userEmail;
  const userInitials = getInitials(userDisplay);

  const navigateTo = (section: string) => {
    setMobileOpen(false);
    void navigate({ href: buildWorkspacePath(resolvedSlug, section) });
  };

  function renderSidebar(isMobileDrawer: boolean) {
    const isNarrow = !isMobileDrawer && collapsed;

    return (
      <div className="flex h-full flex-col bg-background text-foreground">
        {/* Top header — exact optical height & rhythm */}
        {isNarrow ? (
          <div className="flex shrink-0 flex-col items-center gap-1 px-2 pt-3 pb-2">
            <RailTooltip enabled label="Stepfield Overview">
              <Link
                to="/$orgSlug"
                params={{ orgSlug: resolvedSlug }}
                aria-label="Stepfield Overview"
                className="flex size-9.5 items-center justify-center rounded-xl text-foreground transition-colors hover:bg-sf-hover"
              >
                <StepfieldMark size={18} />
              </Link>
            </RailTooltip>

            <RailTooltip enabled label="Expand sidebar" shortcut={["⌘", "B"]}>
              <button
                type="button"
                onClick={() => setCompactSidebar(false)}
                aria-label="Expand sidebar"
                className="flex size-9.5 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
              >
                <SidebarRight size={18} weight="Outline" strokeWidth={1.6} aria-hidden />
              </button>
            </RailTooltip>

            <RailTooltip enabled label="Search workspace" shortcut={["⌘", "K"]}>
              <button
                type="button"
                onClick={() => setCmdOpen(true)}
                aria-label="Search workspace"
                className="flex size-9.5 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
              >
                <Search size={18} weight="Outline" strokeWidth={1.6} aria-hidden />
              </button>
            </RailTooltip>
          </div>
        ) : (
          <div className="flex h-14 shrink-0 items-center justify-between px-4">
            <Link
              to="/$orgSlug"
              params={{ orgSlug: resolvedSlug }}
              onClick={() => setMobileOpen(false)}
              className="inline-flex min-w-0 items-center gap-2.5 text-[15px] font-semibold tracking-[-0.02em] text-foreground"
            >
              <StepfieldMark size={17} className="shrink-0 text-foreground" />
              <span className="truncate">Stepfield</span>
            </Link>

            <div className="flex items-center gap-1">
              {isMobileDrawer ? (
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close navigation"
                  className="flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <X size={17} weight="Outline" aria-hidden />
                </button>
              ) : (
                <>
                  <RailTooltip enabled side="bottom" label="Collapse sidebar" shortcut={["⌘", "B"]}>
                    <button
                      type="button"
                      onClick={() => setCompactSidebar(true)}
                      aria-label="Collapse sidebar"
                      className="flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                    >
                      <SidebarLeft size={17} weight="Outline" strokeWidth={1.6} aria-hidden />
                    </button>
                  </RailTooltip>
                  <RailTooltip enabled side="bottom" label="Search workspace" shortcut={["⌘", "K"]}>
                    <button
                      type="button"
                      onClick={() => setCmdOpen(true)}
                      aria-label="Search workspace"
                      className="flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                    >
                      <Search size={17} weight="Outline" strokeWidth={1.6} aria-hidden />
                    </button>
                  </RailTooltip>
                </>
              )}
            </div>
          </div>
        )}

        {/* Unified scrollable sidebar nav — identical h-9.5 & gap-1 in BOTH open and closed states */}
        <nav
          aria-label="Console navigation"
          className={`min-h-0 flex-1 overflow-y-auto pb-3 ${isNarrow ? "px-2 pt-1" : "px-3 pt-1"}`}
        >
          <div className={`flex flex-col gap-1 ${isNarrow ? "items-center" : ""}`}>
            {PRIMARY_NAV.map((item) => {
              const Icon = item.icon;
              const active =
                item.section === "projects"
                  ? currentSection === "projects" && !projectSlug
                  : currentSection === item.section;

              const badgeDot =
                item.section === "approvals" && pendingApprovals > 0
                  ? "ember"
                  : item.section === "connections" && activeConnections > 0
                    ? "ok"
                    : null;

              const tooltipText =
                item.section === "approvals" && pendingApprovals > 0
                  ? `Approvals (${pendingApprovals})`
                  : item.label;

              return (
                <RailTooltip key={item.section || "overview"} enabled={isNarrow} label={tooltipText}>
                  <a
                    href={buildWorkspacePath(resolvedSlug, item.section)}
                    aria-label={isNarrow ? item.label : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      navigateTo(item.section);
                    }}
                    className={`relative flex items-center rounded-xl text-[13px] transition-colors ${
                      isNarrow ? "size-9.5 justify-center" : "h-9.5 justify-between gap-2 px-3"
                    } ${
                      active
                        ? "bg-sf-elevated font-medium text-foreground ring-1 ring-sf-line"
                        : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                    }`}
                  >
                    <span className={`inline-flex min-w-0 items-center ${isNarrow ? "" : "gap-3"}`}>
                      <Icon
                        size={18}
                        weight={active ? "Filled" : "Outline"}
                        strokeWidth={1.6}
                        className={active ? "shrink-0 text-foreground" : "shrink-0 text-muted-foreground"}
                        aria-hidden
                      />
                      {!isNarrow ? <span className="truncate">{item.label}</span> : null}
                    </span>

                    {!isNarrow && badgeDot === "ember" ? (
                      <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs tabular-nums text-accent-ink">
                        {pendingApprovals}
                        <span className="size-1.5 rounded-full bg-accent" />
                      </span>
                    ) : !isNarrow && badgeDot === "ok" ? (
                      <span className="size-1.5 shrink-0 rounded-full bg-status-ok" />
                    ) : isNarrow && badgeDot ? (
                      <span
                        className={`absolute top-1.5 right-1.5 size-1.5 rounded-full ${
                          badgeDot === "ember" ? "bg-accent" : "bg-status-ok"
                        }`}
                      />
                    ) : null}
                  </a>
                </RailTooltip>
              );
            })}
          </div>

          {/* Projects quick-list section */}
          {!isNarrow ? (
            <div className="mt-5">
              <div className="mb-1.5 flex items-center justify-between px-2.5">
                <button
                  type="button"
                  onClick={() => setProjectsExpanded((v) => !v)}
                  className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  <span>Projects</span>
                  {projectsExpanded ? (
                    <ChevronDown size={13} weight="Outline" aria-hidden />
                  ) : (
                    <ChevronRight size={13} weight="Outline" aria-hidden />
                  )}
                </button>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-xs tabular-nums text-muted-foreground/80">
                    {projectsUsed}/{projectsLimit === null ? "∞" : projectsLimit}
                  </span>
                  <RailTooltip enabled side="top" label="Create project">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileOpen(false);
                        setCreateProjectOpen(true);
                      }}
                      aria-label="Create project"
                      className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                    >
                      <Add size={14} weight="Outline" aria-hidden />
                    </button>
                  </RailTooltip>
                </div>
              </div>

              {projectsExpanded ? (
                projectList.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOpen(false);
                      setCreateProjectOpen(true);
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                  >
                    <Add size={13} aria-hidden />
                    <span>No projects yet — add one</span>
                  </button>
                ) : (
                  <ul className="space-y-0.5">
                    {projectList.slice(0, 8).map((proj) => {
                      const active = currentSection === "projects" && projectSlug === proj.slug;
                      const dotTone =
                        proj.latestDeploymentStatus === "error" ||
                        (proj.counts?.openIncidents ?? 0) > 0
                          ? "bg-accent"
                          : proj.latestDeploymentStatus === "ready"
                            ? "bg-status-ok"
                            : "bg-muted-foreground/40";
                      return (
                        <li key={proj.id}>
                          <a
                            href={buildWorkspacePath(resolvedSlug, `projects/${proj.slug}`)}
                            onClick={(e) => {
                              e.preventDefault();
                              navigateTo(`projects/${proj.slug}`);
                            }}
                            className={`flex h-8.5 items-center justify-between gap-2 rounded-lg px-2.5 text-[13px] transition-colors ${
                              active
                                ? "bg-sf-elevated font-medium text-foreground ring-1 ring-sf-line"
                                : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                            }`}
                          >
                            <span className="inline-flex min-w-0 items-center gap-2.5">
                              <span
                                className={`size-1.5 shrink-0 rounded-full ${dotTone}`}
                                aria-hidden="true"
                              />
                              <span className="truncate">{proj.name}</span>
                            </span>
                            {(proj.counts?.deployments ?? 0) > 0 ? (
                              <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground/75">
                                {proj.counts?.deployments}
                              </span>
                            ) : null}
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                )
              ) : null}
            </div>
          ) : null}
        </nav>

        {/* Bottom utility links (Spend, Audit Trail) + rich Org-aware Profile popover */}
        <div className={`shrink-0 border-t border-sf-line ${isNarrow ? "px-2 py-2.5" : "px-3 py-2.5"}`}>
          <div className={`flex flex-col gap-1 pb-2 ${isNarrow ? "items-center" : ""}`}>
            {SECONDARY_NAV.map((item) => {
              const Icon = item.icon;
              const active = currentSection === item.section;
              return (
                <RailTooltip key={item.section} enabled={isNarrow} label={item.label}>
                  <a
                    href={buildWorkspacePath(resolvedSlug, item.section)}
                    aria-label={isNarrow ? item.label : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      navigateTo(item.section);
                    }}
                    className={`flex items-center rounded-xl text-[13px] transition-colors ${
                      isNarrow ? "size-9.5 justify-center" : "h-9 gap-3 px-3"
                    } ${
                      active
                        ? "bg-sf-elevated font-medium text-foreground ring-1 ring-sf-line"
                        : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                    }`}
                  >
                    <Icon
                      size={18}
                      weight={active ? "Filled" : "Outline"}
                      strokeWidth={1.6}
                      className={active ? "shrink-0 text-foreground" : "shrink-0 text-muted-foreground"}
                      aria-hidden
                    />
                    {!isNarrow ? <span className="truncate">{item.label}</span> : null}
                  </a>
                </RailTooltip>
              );
            })}
          </div>

          {/* Portaled Radix Popover — animated open/close, never clipped */}
          <Popover
            open={accountOpen}
            onOpenChange={(next) => {
              setAccountOpen(next);
              if (!next) setAppearanceMenuOpen(false);
            }}
          >
            <RailTooltip
              enabled={isNarrow && !accountOpen}
              label={`${userDisplay} · ${planName} plan`}
            >
              <PopoverTrigger asChild>
                {isNarrow ? (
                  <button
                    type="button"
                    aria-label={`${userDisplay} organization and account menu`}
                    className="mx-auto flex size-8.5 cursor-pointer items-center justify-center rounded-full bg-sf-elevated text-xs font-semibold text-foreground ring-1 ring-sf-line-strong transition-all hover:scale-[1.03] hover:ring-foreground/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    {userInitials}
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label={`${userDisplay} organization and account menu`}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl border border-sf-line bg-sf-control px-2.5 py-2 text-left transition-colors hover:border-sf-line-strong hover:bg-sf-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    <span className="flex size-7.5 shrink-0 items-center justify-center rounded-full bg-sf-elevated text-xs font-semibold text-foreground ring-1 ring-sf-line">
                      {userInitials}
                    </span>
                    <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
                      <span className="truncate text-[13px] font-medium text-foreground">
                        {userDisplay}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {planName}
                      </span>
                    </span>
                    <ChevronExpandY
                      size={14}
                      weight="Outline"
                      className="shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                  </button>
                )}
              </PopoverTrigger>
            </RailTooltip>

            <PopoverContent
              side={isNarrow ? "right" : "top"}
              align={isNarrow ? "end" : "start"}
              sideOffset={isNarrow ? 12 : 8}
              className="w-72"
            >
              {/* Top organization card + Upgrade pill */}
              <div className="rounded-xl border border-sf-line bg-sf-elevated p-3">
                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-sf-line bg-sf-inset text-foreground">
                      <Buildings size={17} weight="Outline" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-foreground">
                        {activeOrg.name}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {planName} plan
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => openSettings("billing")}
                    className="inline-flex h-7.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background transition-opacity hover:opacity-90"
                  >
                    <Crown size={13} weight="Filled" className="text-[#d98a1c]" aria-hidden />
                    <span>{planName === "Team" ? "Manage" : "Upgrade"}</span>
                  </button>
                </div>
              </div>

              {/* Live quota bar */}
              <div className="px-2.5 pt-3 pb-2.5">
                <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Folder size={13} weight="Outline" aria-hidden />
                    Projects
                  </span>
                  <span className="font-mono tabular-nums text-foreground/90">
                    {projectsUsed} of {projectsLimit === null ? "∞" : projectsLimit}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-sf-chip">
                  <div
                    className={`h-full rounded-full transition-[width] duration-300 ${
                      projectsAtLimit ? "bg-accent" : "bg-foreground/80"
                    }`}
                    style={{
                      width: `${projectsUsed === 0 ? 0 : Math.max(8, Math.round(projectsRatio * 100))}%`,
                    }}
                  />
                </div>
              </div>

              <div className="my-1 h-px bg-sf-line" />

              <div className="space-y-0.5 py-0.5">
                <button
                  type="button"
                  onClick={() => openSettings("profile")}
                  className="flex h-9 w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 text-left text-[13px] text-foreground/90 transition-colors hover:bg-sf-hover"
                >
                  <User size={16} weight="Outline" className="text-muted-foreground" aria-hidden />
                  <span>Profile</span>
                </button>

                {/* Appearance flyout submenu opening smoothly on the right */}
                <div
                  className="relative"
                  onMouseEnter={() => {
                    if (appearanceTimerRef.current) {
                      window.clearTimeout(appearanceTimerRef.current);
                      appearanceTimerRef.current = null;
                    }
                    setAppearanceMenuOpen(true);
                  }}
                  onMouseLeave={() => {
                    appearanceTimerRef.current = window.setTimeout(
                      () => setAppearanceMenuOpen(false),
                      120,
                    );
                  }}
                >
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={appearanceMenuOpen}
                    onClick={() => setAppearanceMenuOpen((v) => !v)}
                    className={`flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 text-left text-[13px] text-foreground/90 transition-colors hover:bg-sf-hover ${
                      appearanceMenuOpen ? "bg-sf-hover" : ""
                    }`}
                  >
                    <span className="inline-flex items-center gap-3">
                      {themeMode === "light" ? (
                        <Sun size={16} weight="Outline" className="text-muted-foreground" aria-hidden />
                      ) : themeMode === "system" ? (
                        <Monitor size={16} weight="Outline" className="text-muted-foreground" aria-hidden />
                      ) : (
                        <Moon size={16} weight="Outline" className="text-muted-foreground" aria-hidden />
                      )}
                      <span>Appearance</span>
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground capitalize">
                      {themeMode}
                      <ChevronRight size={13} aria-hidden />
                    </span>
                  </button>

                  {appearanceMenuOpen ? (
                    <div className="absolute -bottom-1 left-full z-100 pl-2.5">
                      <div
                        role="menu"
                        aria-label="Theme mode"
                        data-state="open"
                        className="sf-submenu-content w-44 rounded-xl border border-sf-line-strong bg-sf-popover p-1.5 shadow-[0_20px_50px_-14px_rgba(0,0,0,0.45)]"
                      >
                        {(
                          [
                            { id: "dark" as ThemeMode, label: "Dark", icon: Moon },
                            { id: "light" as ThemeMode, label: "Light", icon: Sun },
                            { id: "system" as ThemeMode, label: "System", icon: Monitor },
                          ] as const
                        ).map((opt) => {
                          const OptIcon = opt.icon;
                          const active = themeMode === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={active}
                              onClick={() => {
                                setThemeMode(opt.id);
                                setAppearanceMenuOpen(false);
                              }}
                              className={`flex h-8.5 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 text-left text-[13px] transition-colors hover:bg-sf-hover ${
                                active ? "font-medium text-foreground" : "text-foreground/85"
                              }`}
                            >
                              <span className="inline-flex items-center gap-2.5">
                                <OptIcon
                                  size={15}
                                  weight={active ? "Filled" : "Outline"}
                                  className={active ? "text-foreground" : "text-muted-foreground"}
                                  aria-hidden
                                />
                                <span>{opt.label}</span>
                              </span>
                              {active ? (
                                <Check size={14} className="text-accent" aria-hidden />
                              ) : null}
                            </button>
                          );
                        })}
                        <div className="my-1 h-px bg-sf-line" />
                        <button
                          type="button"
                          onClick={() => {
                            setAppearanceMenuOpen(false);
                            openSettings("appearance");
                          }}
                          className="flex h-8 w-full cursor-pointer items-center rounded-lg px-2.5 text-left text-xs text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                        >
                          More preferences…
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>

                <button
                  type="button"
                  onClick={() => openSettings("organization")}
                  className="flex h-9 w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 text-left text-[13px] text-foreground/90 transition-colors hover:bg-sf-hover"
                >
                  <Buildings size={16} weight="Outline" className="text-muted-foreground" aria-hidden />
                  <span>Organization settings</span>
                </button>

                <button
                  type="button"
                  onClick={() => openSettings("members")}
                  className="flex h-9 w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 text-left text-[13px] text-foreground/90 transition-colors hover:bg-sf-hover"
                >
                  <Users size={16} weight="Outline" className="text-muted-foreground" aria-hidden />
                  <span>Members</span>
                </button>

                <button
                  type="button"
                  onClick={() => openSettings("billing")}
                  className="flex h-9 w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 text-left text-[13px] text-foreground/90 transition-colors hover:bg-sf-hover"
                >
                  <CreditCard size={16} weight="Outline" className="text-muted-foreground" aria-hidden />
                  <span>Billing and usage</span>
                </button>
              </div>

              <div className="my-1 h-px bg-sf-line" />

              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="flex h-9 w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 text-left text-[13px] text-foreground/90 transition-colors hover:bg-sf-hover"
              >
                <Logout size={16} weight="Outline" className="text-muted-foreground" aria-hidden />
                <span>Log out</span>
              </button>
            </PopoverContent>
          </Popover>
        </div>
      </div>
    );
  }

  const sectionLabel = activeProject
    ? activeProject.name
    : projectSlug
      ? projectSlug
      : (SECTION_LABELS[currentSection] ?? "Overview");

  return (
    <TooltipProvider>
      <div className="flex h-dvh overflow-hidden bg-background text-foreground">
        {/* Desktop rail */}
        <aside
          className={`hidden h-full shrink-0 overflow-hidden transition-[width] duration-200 ease-out lg:block ${
            collapsed ? "w-16" : "w-64"
          }`}
        >
          {renderSidebar(false)}
        </aside>

        {/* Mobile drawer */}
        {mobileOpen ? (
          <div
            className="fixed inset-0 z-40 flex bg-black/70 lg:hidden"
            onClick={() => setMobileOpen(false)}
          >
            <div
              className="h-dvh w-68 border-r border-white/8"
              onClick={(e) => e.stopPropagation()}
            >
              {renderSidebar(true)}
            </div>
          </div>
        ) : null}

        {/* Fixed inset rounded main workspace container */}
        <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:p-2 lg:pl-0">
          <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-sf-line bg-sf-canvas lg:rounded-2xl lg:border">
            <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-sf-line bg-sf-canvas px-4 sm:px-6">
              <div className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMobileOpen(true)}
                  aria-label="Open navigation"
                  className="flex size-8 cursor-pointer items-center justify-center rounded-lg border border-sf-line bg-sf-chip text-foreground lg:hidden"
                >
                  <Menu size={17} aria-hidden />
                </button>

                <div className="w-38 sm:w-44">
                  <Select
                    value={activeOrgId}
                    onValueChange={(nextId) => void switchOrg(nextId)}
                  >
                    <SelectTrigger
                      id="sf-org-switch"
                      aria-label="Active organization"
                      size="xs"
                      className="border-sf-line bg-transparent hover:border-sf-line-strong hover:bg-sf-hover"
                    >
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <Buildings size={14} className="shrink-0 text-muted-foreground" aria-hidden />
                        <SelectValue placeholder="Workspace" />
                      </span>
                    </SelectTrigger>
                    <SelectContent
                      footer={
                        <a
                          href="/workspace-setup?new=1"
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                        >
                          <Add size={14} aria-hidden />
                          New organization
                        </a>
                      }
                    >
                      {orgList.map((org) => (
                        <SelectItem
                          key={org.id}
                          value={org.id}
                          description={org.slug}
                          monoDescription
                        >
                          {org.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <span className="hidden text-muted-foreground/50 sm:inline">/</span>
                <span className="hidden truncate text-xs font-medium text-muted-foreground sm:inline">
                  {sectionLabel}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-2.5">
                <span
                  className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:inline-flex"
                  title={`Event stream: ${liveStatus}`}
                >
                  <span
                    className={`size-1.5 rounded-full ${
                      liveStatus === "live"
                        ? "bg-status-ok"
                        : liveStatus === "offline"
                          ? "bg-status-alert"
                          : "bg-status-warn"
                    }`}
                  />
                  {liveStatus === "live"
                    ? "Live"
                    : liveStatus === "offline"
                      ? "Offline"
                      : "Connecting"}
                </span>

                <button
                  type="button"
                  onClick={() => setCmdOpen(true)}
                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-sf-line bg-sf-chip px-2.5 text-xs text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <Search size={13} aria-hidden />
                  <span className="hidden sm:inline">Jump</span>
                  <kbd className="font-mono text-xs text-muted-foreground/80">⌘K</kbd>
                </button>
              </div>
            </header>

            <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <div className="mx-auto flex min-h-full w-full max-w-7xl flex-col px-4 py-6 sm:px-7 lg:px-10 lg:py-8">
                {children}
              </div>
            </main>
          </div>
        </div>

        <CommandPalette
          open={cmdOpen}
          onOpenChange={setCmdOpen}
          orgId={activeOrgId}
          orgSlug={resolvedSlug}
          projects={projectList}
          onCreateProject={() => setCreateProjectOpen(true)}
        />

        <CreateProjectDialog
          open={createProjectOpen}
          onOpenChange={setCreateProjectOpen}
          orgId={activeOrgId}
          orgSlug={resolvedSlug}
          onCreated={(slug) => navigateTo(`projects/${slug}`)}
        />

        <SettingsModal
          open={settingsOpen}
          onOpenChange={(next) => {
            setSettingsOpen(next);
            if (!next && currentSection === "settings") {
              void navigate({ href: buildWorkspacePath(resolvedSlug), replace: true });
            }
          }}
          initialTab={settingsTab}
          compactSidebar={collapsed}
          onCompactSidebarChange={setCompactSidebar}
          orgId={activeOrgId}
          orgName={activeOrg.name}
          orgSlug={resolvedSlug}
        />
      </div>
    </TooltipProvider>
  );
}
