import { McpAgent } from "@stepfield/icons/McpAgent";
import { Button, toast } from "@stepfield/ui";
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
import { Link, useCanGoBack, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { Cpu, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import Add from "reicon-react/icons/Add";
import ArrowLeft from "reicon-react/icons/ArrowLeft";
import Buildings from "reicon-react/icons/Buildings";
import DiagramTree from "reicon-react/icons/DiagramTree";
import Grid4 from "reicon-react/icons/Grid4";
import ChatRoundLine from "reicon-react/icons/ChatRoundLine";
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
import Rocket from "reicon-react/icons/Rocket";
import Search from "reicon-react/icons/Search";
import Settings from "reicon-react/icons/Settings";
import SidebarLeft from "reicon-react/icons/SidebarLeft";
import SidebarRight from "reicon-react/icons/SidebarRight";
import Sort from "reicon-react/icons/Sort";
import Sun from "reicon-react/icons/Sun";
import User from "reicon-react/icons/User";
import Users from "reicon-react/icons/Users";
import Warning from "reicon-react/icons/Warning";
import X from "reicon-react/icons/X";
import { previewEnabled, previewStore } from "~/lib/chat-preview";
import { api } from "~/lib/api";
import { projectViews, type ProjectView } from "~/lib/project-views";
import { authClient } from "~/lib/auth-client";
import { CONSOLE_CONFIG } from "~/lib/config";
import { captureConsoleEvent, resetConsoleAnalytics } from "~/lib/posthog";
import { type ThemeMode, useThemePreference } from "~/lib/preferences";
import { buildProjectPath, buildWorkspacePath, parseConsolePath } from "~/lib/workspace-routes";
import { CommandPalette } from "./command-palette";
import type { SettingsTab } from "./settings-modal";
import {
  WorkspaceTransitionLoader,
  formatWorkspaceTarget,
} from "./workspace-transition-loader";

const CreateProjectDialog = lazy(() =>
  import("./create-project-dialog").then((m) => ({ default: m.CreateProjectDialog })),
);
const SettingsModal = lazy(() =>
  import("./settings-modal").then((m) => ({ default: m.SettingsModal })),
);

type IconComponent = ComponentType<{
  size?: number | string;
  weight?: "Outline" | "Filled";
  strokeWidth?: number | string;
  className?: string;
  "aria-hidden"?: boolean;
}>;

const NAV_GROUPS: ReadonlyArray<{
  id: string;
  label: string;
  items: ReadonlyArray<{ section: string; label: string; icon: IconComponent }>;
}> = [
  {
    id: "workspace",
    label: "Workspace",
    items: [
      { section: "", label: "Overview", icon: Home },
      { section: "projects", label: "Projects", icon: Folder },
    ],
  },
  {
    id: "operations",
    label: "Operations",
    items: [
      { section: "deployments", label: "Deployments", icon: Rocket },
      { section: "incidents", label: "Incidents", icon: Warning },
      { section: "logs", label: "Logs", icon: DocumentText },
    ],
  },
  {
    id: "control",
    label: "Control",
    items: [
      { section: "connections", label: "Connections", icon: Plug },
    ],
  },
];

const SECONDARY_NAV: ReadonlyArray<{ section: string; label: string; icon: IconComponent }> = [
  { section: "spend", label: "Spend", icon: Coins },
  { section: "audit", label: "Audit Trail", icon: History },
];

const BOTTOM_MCP_ITEM: { section: string; label: string; icon: IconComponent } = {
  section: "mcp",
  label: "Remote MCP",
  icon: McpAgent,
};

type ProjectTabId =
  | "board"
  | "overview"
  | "api"
  | "frontend"
  | "database"
  | "cache"
  | "jobs"
  | "deployments"
  | "logs"
  | "incidents"
  | "connections"
  | "spend"
  | "settings";

type SidebarProjectItemId =
  | "board"
  | "overview"
  | "deployments"
  | "logs"
  | "incidents"
  | "connections"
  | "settings";

const PROJECT_NAV_ITEMS: ReadonlyArray<{
  id: SidebarProjectItemId;
  label: string;
  icon: IconComponent;
  filledIcon?: IconComponent;
}> = [
  { id: "overview", label: "Overview", icon: Grid4 },
  { id: "board", label: "Infra Board", icon: DiagramTree },
  { id: "deployments", label: "Deployments", icon: Rocket },
  { id: "logs", label: "Logs", icon: DocumentText },
  { id: "incidents", label: "Incidents", icon: Warning },
  { id: "settings", label: "Settings", icon: Settings },
];

const PROJECT_CONTROL_ITEM: {
  id: SidebarProjectItemId;
  label: string;
  icon: IconComponent;
} = {
  id: "connections",
  label: "Connections",
  icon: Plug,
};

function isOverviewSubTab(tab: ProjectTabId): tab is ProjectView {
  return (
    tab === "overview" ||
    tab === "api" ||
    tab === "frontend" ||
    tab === "database" ||
    tab === "cache" ||
    tab === "jobs"
  );
}

const PROJECT_TAB_LABELS: Record<ProjectTabId, string> = {
  board: "Infra Board",
  overview: "Overview",
  api: "API",
  frontend: "Frontend",
  database: "Database",
  cache: "Cache",
  jobs: "Jobs",
  deployments: "Deployments",
  logs: "Logs",
  incidents: "Incidents",
  connections: "Connections",
  spend: "Spend",
  settings: "Settings",
};

function normalizeProjectTab(raw: string | null | undefined): ProjectTabId | null {
  if (!raw) return null;
  if (raw === "analytics" || raw === "overview") return "overview";
  if (
    raw === "board" ||
    raw === "api" ||
    raw === "frontend" ||
    raw === "database" ||
    raw === "cache" ||
    raw === "jobs" ||
    raw === "deployments" ||
    raw === "logs" ||
    raw === "incidents" ||
    raw === "connections" ||
    raw === "spend" ||
    raw === "settings"
  ) {
    return raw;
  }
  return null;
}

function parseProjectTab(projectTab: string | null, searchStr: string): ProjectTabId {
  const fromPath = normalizeProjectTab(projectTab);
  if (fromPath) return fromPath;
  const fromQuery = normalizeProjectTab(new URLSearchParams(searchStr).get("tab"));
  if (fromQuery) return fromQuery;
  return "overview";
}

type ChatSortMode = "recent" | "title_asc" | "title_desc" | "messages" | "credits";

const CHAT_SORT_OPTIONS: ReadonlyArray<{ id: ChatSortMode; label: string }> = [
  { id: "recent", label: "Latest activity" },
  { id: "title_asc", label: "Title (A–Z)" },
  { id: "title_desc", label: "Title (Z–A)" },
  { id: "messages", label: "Most messages" },
  { id: "credits", label: "Most credits" },
];

const CHATS_SORT_KEY = "sf-sidebar-chats-sort";

const SECTION_LABELS: Record<string, string> = {
  "": "Overview",
  chats: "Chats",
  projects: "Projects",
  board: "Infra Board",
  deployments: "Deployments",
  incidents: "Incidents",
  logs: "Logs",
  spend: "Spend",
  connections: "Connections",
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

function ProjectViewSelect({
  orgId,
  projectId,
  view,
  onChange,
}: {
  orgId?: string;
  projectId?: string;
  view: ProjectView;
  onChange: (value: ProjectView) => void;
}) {
  // Subscribe to the same service list as the page, including changes to board membership.
  const { data } = useQuery({
    queryKey: ["services", orgId, projectId],
    queryFn: () => api.listServices(orgId, projectId!),
    enabled: Boolean(orgId && projectId),
  });
  const views = projectViews(data?.items ?? []);
  views.add(view);
  return (
    <Select value={view} onValueChange={(next) => onChange(next as ProjectView)}>
      <SelectTrigger
        aria-label="Project view"
        variant="ghost"
        size="sm"
        className="h-9 w-auto shrink-0 gap-1 bg-sf-control px-1.5 sm:h-8 sm:bg-transparent sm:px-2"
      >
        {PROJECT_TAB_LABELS[view]}
      </SelectTrigger>
      <SelectContent>
        {Array.from(views).map((id) => (
          <SelectItem key={id} value={id}>
            {PROJECT_TAB_LABELS[id]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function NavIcon({
  icon: Icon,
  filledIcon,
  size,
  active,
}: {
  icon: IconComponent;
  filledIcon?: IconComponent;
  size: number;
  active: boolean;
}) {
  const FilledIcon = filledIcon ?? Icon;
  if (active) {
    return (
      <FilledIcon
        size={size}
        weight="Filled"
        className="shrink-0 text-foreground transition-colors duration-200 ease-out"
        aria-hidden
      />
    );
  }
  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      aria-hidden
    >
      <Icon
        size={size}
        weight="Outline"
        strokeWidth={1.6}
        className="absolute inset-0 text-muted-foreground opacity-100 transition-opacity duration-200 ease-out group-hover:opacity-0 group-focus-visible:opacity-0 motion-reduce:transition-none"
        aria-hidden
      />
      <FilledIcon
        size={size}
        weight="Filled"
        className="absolute inset-0 text-foreground opacity-0 transition-opacity duration-200 ease-out group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
        aria-hidden
      />
    </span>
  );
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
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const queryClient = useQueryClient();
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const { data: orgs, isPending: orgsPending } = authClient.useListOrganizations();
  const activatingOrgIdRef = useRef<string | null>(null);

  const [cmdOpen, setCmdOpen] = useState(false);
  // Mount on first use, then keep the dialogs mounted for exit animations.
  const [createProjectOpen, setCreateProjectOpen] = useState<boolean | null>(null);
  const [settingsOpen, setSettingsOpen] = useState<boolean | null>(null);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("profile");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [chatsExpanded, setChatsExpanded] = useState(true);
  const [chatsSort, setChatsSort] = useState<ChatSortMode>("recent");
  const [chatsSortOpen, setChatsSortOpen] = useState(false);
  const [mobileChatsSortOpen, setMobileChatsSortOpen] = useState(false);
  const [chatMenu, setChatMenu] = useState<{ id: string; mobile: boolean } | null>(null);
  const [renamingChat, setRenamingChat] = useState<{ id: string; value: string } | null>(null);
  const renameSavingRef = useRef(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [mobileAccountOpen, setMobileAccountOpen] = useState(false);
  const [appearanceMenuOpen, setAppearanceMenuOpen] = useState(false);
  const [mobileAppearanceMenuOpen, setMobileAppearanceMenuOpen] = useState(false);
  const [switchingOrg, setSwitchingOrg] = useState<{ name: string; slug: string } | null>(null);
  const [themeMode, setThemeMode] = useThemePreference();
  const [liveStatus, setLiveStatus] = useState<"connecting" | "live" | "offline">(
    "connecting",
  );
  const appearanceTimerRef = useRef<number | null>(null);
  const hasBootedRef = useRef(false);

  // Restore saved compact sidebar and chat sort preferences cleanly
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.localStorage.getItem("sf-sidebar-collapsed") === "true") {
      setCollapsed(true);
    }
    const storedSort = window.localStorage.getItem(CHATS_SORT_KEY);
    if (
      storedSort === "recent" ||
      storedSort === "title_asc" ||
      storedSort === "title_desc" ||
      storedSort === "messages" ||
      storedSort === "credits"
    ) {
      setChatsSort(storedSort);
    }
  }, []);

  const updateChatsSort = (next: ChatSortMode) => {
    setChatsSort(next);
    setChatsSortOpen(false);
    setMobileChatsSortOpen(false);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(CHATS_SORT_KEY, next);
    }
  };

  const setCompactSidebar = (next: boolean) => {
    setCollapsed(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("sf-sidebar-collapsed", next ? "true" : "false");
    }
  };

  const openSettings = (nextTab: SettingsTab) => {
    setAccountOpen(false);
    setMobileAccountOpen(false);
    setAppearanceMenuOpen(false);
    setMobileAppearanceMenuOpen(false);
    setMobileOpen(false);
    setSettingsTab(nextTab);
    setSettingsOpen(true);
  };

  // Close mobile drawer cleanly on Escape and reset mobile popover state when closed
  useEffect(() => {
    if (!mobileOpen) {
      setMobileAccountOpen(false);
      setMobileAppearanceMenuOpen(false);
      setMobileChatsSortOpen(false);
      setChatMenu((cur) => (cur?.mobile ? null : cur));
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  const activeOrgId = session?.session?.activeOrganizationId ?? "";
  const orgList = orgs ?? [];
  const hasOrgs = orgList.length > 0;
  const {
    slug: urlSlug,
    section: currentSection,
    projectSlug,
    projectTab: urlProjectTab,
  } = parseConsolePath(pathname);
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });

  // Open the Settings modal automatically when visiting /$orgSlug/settings or returning from payment checkout
  useEffect(() => {
    const sp = new URLSearchParams(searchStr);
    if (sp.has("checkout")) {
      setSettingsTab("billing");
      setSettingsOpen(true);
      return;
    }
    if (currentSection === "settings") {
      const raw = sp.get("tab");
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
  const effectiveOrgId =
    (urlOrg ? (urlOrg.id === activeOrgId ? activeOrgId : undefined) : activeOrgId || activeOrg?.id) ||
    undefined;

  const projectsQuery = useQuery({
    queryKey: ["projects", effectiveOrgId],
    queryFn: () => api.listProjects(effectiveOrgId),
    enabled: Boolean(session?.user && effectiveOrgId),
  });

  const billingQuery = useQuery({
    queryKey: ["billing", effectiveOrgId],
    queryFn: () => api.getBilling(effectiveOrgId),
    enabled: Boolean(session?.user && effectiveOrgId),
  });

  const previews = previewStore(effectiveOrgId, session?.user.id);
  const previewKey = ["preview-chats", effectiveOrgId, session?.user.id];
  const previewChats = useQuery({
    queryKey: previewKey,
    queryFn: previews.list,
    enabled: previewEnabled && Boolean(session?.user && effectiveOrgId),
  });

  const aiChatsQuery = useQuery({
    queryKey: ["ai-chats", effectiveOrgId],
    queryFn: () => api.listAiChats(effectiveOrgId),
    enabled: Boolean(session?.user && effectiveOrgId),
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

    if (urlOrg && urlOrg.id !== activeOrgId && activatingOrgIdRef.current !== urlOrg.id) {
      const targetOrgId = urlOrg.id;
      activatingOrgIdRef.current = targetOrgId;
      void authClient.organization
        .setActive({ organizationId: targetOrgId })
        .then(async () => {
          queryClient.removeQueries({
            predicate: (q) => q.queryKey[0] !== "project-detected-apps",
          });
          await authClient.getSession().catch(() => undefined);
        })
        .catch(() => undefined)
        .finally(() => {
          if (activatingOrgIdRef.current === targetOrgId) {
            activatingOrgIdRef.current = null;
          }
        });
      return;
    }

    if (!activeOrgId && activeOrg && activatingOrgIdRef.current !== activeOrg.id) {
      const targetOrgId = activeOrg.id;
      activatingOrgIdRef.current = targetOrgId;
      void authClient.organization
        .setActive({ organizationId: targetOrgId })
        .then(async () => {
          queryClient.removeQueries({
            predicate: (q) => q.queryKey[0] !== "project-detected-apps",
          });
          await authClient.getSession().catch(() => undefined);
        })
        .catch(() => undefined)
        .finally(() => {
          if (activatingOrgIdRef.current === targetOrgId) {
            activatingOrgIdRef.current = null;
          }
        });
      return;
    }

    if (activeOrg && (!urlSlug || !urlOrg)) {
      // If the user opened `console.stepfield.dev/<project-slug>` directly, wait briefly for
      // projectsQuery so we can route them straight to `/<orgSlug>/projects/<projectSlug>`.
      if (urlSlug && !urlOrg && projectsQuery.isLoading) {
        return;
      }
      const search = typeof window !== "undefined" ? window.location.search : "";
      const matchedProject =
        urlSlug && !urlOrg
          ? (projectsQuery.data?.items ?? []).find(
              (p) => p.slug.toLowerCase() === urlSlug.toLowerCase() || p.id === urlSlug,
            )
          : null;
      const targetSection = matchedProject
        ? `projects/${matchedProject.slug}`
        : projectSlug
          ? `projects/${projectSlug}`
          : currentSection;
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
    projectsQuery.isLoading,
    projectsQuery.data?.items,
    queryClient,
    navigate,
  ]);

  useEffect(() => {
    if (!session?.user?.id || !activeOrgId) return;
    const source = new EventSource(`${CONSOLE_CONFIG.apiUrl}/api/v1/stream/events`, {
      withCredentials: true,
    });

    const pendingKeys = new Set<string>();
    let flushTimer: number | null = null;
    const scheduleInvalidate = (keys: readonly string[]) => {
      for (const k of keys) pendingKeys.add(k);
      if (flushTimer !== null) return;
      flushTimer = window.setTimeout(() => {
        flushTimer = null;
        const batch = new Set(pendingKeys);
        pendingKeys.clear();
        void queryClient.invalidateQueries({
          predicate: ({ queryKey }) => typeof queryKey[0] === "string" && batch.has(queryKey[0]),
        });
      }, 400);
    };

    source.addEventListener("connected", () => setLiveStatus("live"));
    source.addEventListener("heartbeat", () => setLiveStatus("live"));
    source.addEventListener("deployment.updated", () =>
      scheduleInvalidate(["deployments", "project-board", "overview", "projects"]),
    );
    source.addEventListener("incident.updated", () =>
      scheduleInvalidate(["incidents", "overview", "projects"]),
    );
    source.addEventListener("connection.synced", () =>
      scheduleInvalidate(["connections", "services", "linkable-resources", "project-board"]),
    );
    source.addEventListener("connection.updated", () =>
      scheduleInvalidate(["connections", "project-board"]),
    );
    source.addEventListener("topology.updated", () =>
      scheduleInvalidate(["project-board", "services"]),
    );
    source.addEventListener("analytics.synced", () => scheduleInvalidate(["analytics"]));
    source.addEventListener("chat.updated", () =>
      scheduleInvalidate(["ai-chats", "ai-chat"]),
    );
    source.addEventListener("billing.updated", (event) => {
      try {
        const parsed = JSON.parse((event as MessageEvent<string>).data) as {
          payload?: { source?: string };
        };
        if (parsed?.payload?.source === "ai_credits") {
          scheduleInvalidate(["ai-credits", "billing"]);
          return;
        }
      } catch {
        // Fall through to full plan invalidation on non-JSON payloads
      }
      scheduleInvalidate([
        "billing",
        "ai-credits",
        "overview",
        "analytics",
        "projects",
        "connections",
        "services",
        "policies",
        "audit",
        "logs",
      ]);
    });
    source.onerror = () => setLiveStatus("offline");

    return () => {
      if (flushTimer !== null) window.clearTimeout(flushTimer);
      source.close();
    };
  }, [session?.user?.id, activeOrgId, queryClient]);

  async function switchOrg(nextOrgId: string) {
    const targetOrg = orgList.find((o) => o.id === nextOrgId);
    if (!targetOrg || nextOrgId === activeOrgId) return;
    setSwitchingOrg({ name: targetOrg.name, slug: targetOrg.slug });
    const minHold = new Promise((r) => setTimeout(r, 450));
    try {
      await Promise.all([
        authClient.organization.setActive({ organizationId: nextOrgId }),
        minHold,
      ]);
      queryClient.removeQueries({
        predicate: (q) => q.queryKey[0] !== "project-detected-apps",
      });
      await authClient.getSession().catch(() => undefined);
      captureConsoleEvent("workspace_switched", {
        organization_id: targetOrg.id,
        organization_slug: targetOrg.slug,
      });
      const nextSection = projectSlug ? "" : currentSection;
      void navigate({ href: buildWorkspacePath(targetOrg.slug, nextSection) });
    } finally {
      window.setTimeout(() => setSwitchingOrg(null), 160);
    }
  }

  async function handleSignOut() {
    captureConsoleEvent("auth_signed_out");
    resetConsoleAnalytics();
    await authClient.signOut();
    window.location.href = "/sign-in";
  }

  const rawProjectList = projectsQuery.data?.items ?? [];
  const projectList = useMemo(() => {
    const copy = [...rawProjectList];
    const timestamp = (val: string | null | undefined) => {
      if (!val) return 0;
      const ms = Date.parse(val);
      return Number.isFinite(ms) ? ms : 0;
    };
    return copy.sort(
      (a, b) =>
        timestamp(b.latestDeploymentAt ?? b.updatedAt ?? b.createdAt) -
        timestamp(a.latestDeploymentAt ?? a.updatedAt ?? a.createdAt),
    );
  }, [rawProjectList]);

  const rawChatList = useMemo(
    () => [...(previewChats.data ?? []), ...(aiChatsQuery.data?.items ?? [])],
    [previewChats.data, aiChatsQuery.data],
  );
  const chatList = useMemo(() => {
    const copy = [...rawChatList];
    const ts = (val: string | null | undefined) => {
      if (!val) return 0;
      const ms = Date.parse(val);
      return Number.isFinite(ms) ? ms : 0;
    };
    switch (chatsSort) {
      case "title_asc":
        return copy.sort((a, b) => a.title.localeCompare(b.title));
      case "title_desc":
        return copy.sort((a, b) => b.title.localeCompare(a.title));
      case "messages":
        return copy.sort(
          (a, b) => b.messageCount - a.messageCount || ts(b.lastMessageAt) - ts(a.lastMessageAt),
        );
      case "credits":
        return copy.sort(
          (a, b) =>
            b.totalCreditsUsed - a.totalCreditsUsed || ts(b.lastMessageAt) - ts(a.lastMessageAt),
        );
      case "recent":
      default:
        return copy.sort((a, b) => ts(b.lastMessageAt) - ts(a.lastMessageAt));
    }
  }, [rawChatList, chatsSort]);

  if (sessionPending && !hasBootedRef.current) {
    return (
      <WorkspaceTransitionLoader
        title="Opening your workspace"
        description="Checking your account session…"
        workspaceTarget={urlSlug ? formatWorkspaceTarget(urlSlug) : null}
        pathname={pathname}
      />
    );
  }
  if (!sessionPending && !session?.user) {
    return (
      <WorkspaceTransitionLoader
        title="Redirecting to sign in"
        description="This takes a few seconds"
        pathname={pathname}
      />
    );
  }
  if (orgsPending && !hasBootedRef.current) {
    return (
      <WorkspaceTransitionLoader
        title="Loading your workspaces"
        description="This takes a few seconds"
        workspaceTarget={urlSlug ? formatWorkspaceTarget(urlSlug) : null}
        pathname={pathname}
      />
    );
  }
  if (!hasOrgs || !activeOrg) {
    return (
      <WorkspaceTransitionLoader
        title="Opening workspace setup"
        description="Preparing your organization settings…"
        pathname={pathname}
      />
    );
  }
  if (switchingOrg) {
    return (
      <WorkspaceTransitionLoader
        title="Opening your workspace"
        workspaceTarget={formatWorkspaceTarget(switchingOrg.slug)}
        description="This takes a few seconds"
        pathname={buildWorkspacePath(switchingOrg.slug, projectSlug ? "" : currentSection)}
      />
    );
  }
  // Always hold rendering when the URL points to a different org than the active session org
  // so old-org dashboard views never flash while Better Auth switches activeOrganizationId.
  if (urlOrg && urlOrg.id !== activeOrgId) {
    return (
      <WorkspaceTransitionLoader
        title="Opening your workspace"
        workspaceTarget={formatWorkspaceTarget(urlOrg.slug)}
        description="This takes a few seconds"
        pathname={pathname}
      />
    );
  }
  if ((!activeOrgId || !urlOrg) && !hasBootedRef.current) {
    const targetSlug = urlOrg?.slug ?? activeOrg.slug;
    return (
      <WorkspaceTransitionLoader
        title="Opening your workspace"
        workspaceTarget={targetSlug ? formatWorkspaceTarget(targetSlug) : null}
        description="This takes a few seconds"
        pathname={pathname}
      />
    );
  }

  hasBootedRef.current = true;
  const resolvedSlug = urlOrg?.slug ?? activeOrg.slug;
  const planName = billingQuery.data?.planName ?? "Starter";
  const projectsUsed = billingQuery.data?.usage.projects.used ?? projectList.length;
  const projectsLimit = billingQuery.data ? billingQuery.data.usage.projects.limit : null;
  const projectsRatio =
    projectsLimit === null || projectsLimit === 0
      ? 0.16
      : Math.min(1, projectsUsed / projectsLimit);
  const projectsAtLimit = projectsLimit !== null && projectsUsed >= projectsLimit;
  const aiCreditsUsed = billingQuery.data?.usage.aiCredits?.used ?? 0;
  const aiCreditsLimit = billingQuery.data?.usage.aiCredits?.limit ?? 50;
  const aiCreditsRatio =
    aiCreditsLimit === null || aiCreditsLimit === 0
      ? 0
      : Math.min(1, aiCreditsUsed / aiCreditsLimit);
  const aiCreditsAtLimit = aiCreditsLimit !== null && aiCreditsUsed >= aiCreditsLimit;
  const pathParts = pathname.split("/").filter(Boolean);
  const activeChatId =
    currentSection === "chats"
      ? (urlSlug ? pathParts[2] : pathParts[1]) ?? null
      : null;
  const activeProject = projectSlug
    ? projectList.find((p) => p.slug === projectSlug) ?? null
    : null;
  const isProjectView = Boolean(currentSection === "projects" && projectSlug);
  const activeProjectTab = parseProjectTab(urlProjectTab, searchStr);
  const isFullBleedBoard = isProjectView && activeProjectTab === "board";
  const isChatViewport = currentSection === "chats" && Boolean(activeChatId);
  const isFixedViewport = isFullBleedBoard || isChatViewport;

  const userEmail = session?.user?.email ?? "";
  const userDisplay = session?.user?.name || userEmail;
  const userInitials = getInitials(userDisplay);

  const navigateTo = (section: string) => {
    setMobileOpen(false);
    void navigate({ href: buildWorkspacePath(resolvedSlug, section) });
  };

  const navigateProjectTab = (nextTab: ProjectTabId) => {
    if (!projectSlug) return;
    setMobileOpen(false);
    void navigate({ href: buildProjectPath(resolvedSlug, projectSlug, nextTab) });
  };

  const switchProject = (nextSlug: string) => {
    setMobileOpen(false);
    if (!isProjectView || isOverviewSubTab(activeProjectTab)) {
      void navigate({ href: buildProjectPath(resolvedSlug, nextSlug) });
      return;
    }
    void navigate({ href: buildProjectPath(resolvedSlug, nextSlug, activeProjectTab) });
  };

  function organizationSwitcher(drawer: boolean) {
    return (
      <Select
        value={activeOrgId}
        onValueChange={(nextId) => {
          setMobileOpen(false);
          void switchOrg(nextId);
        }}
      >
        <SelectTrigger
          id={drawer ? "sf-drawer-org-switch" : "sf-org-switch"}
          aria-label="Active organization"
          variant="ghost"
          size="sm"
          className={drawer ? "w-full justify-between px-2" : "w-auto max-w-full gap-1.5 px-2"}
        >
          <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
            <Buildings size={14} className="shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate">
              <SelectValue placeholder="Workspace" />
            </span>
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
            <SelectItem key={org.id} value={org.id} description={org.slug} monoDescription>
              {org.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  function goBack() {
    if (canGoBack) {
      router.history.back();
      return;
    }
    // Direct links have no prior console page. Step up one level without a back loop.
    const parent =
      projectSlug && activeProjectTab !== "overview"
        ? buildProjectPath(resolvedSlug, projectSlug)
        : buildWorkspacePath(resolvedSlug, "projects");
    void navigate({ href: parent, replace: true });
  }

  function renderSidebar(isMobileDrawer: boolean) {
    const isNarrow = !isMobileDrawer && collapsed;
    const isAccountOpen = isMobileDrawer ? mobileAccountOpen : accountOpen;
    const setIsAccountOpen = isMobileDrawer ? setMobileAccountOpen : setAccountOpen;
    const isAppearanceOpen = isMobileDrawer ? mobileAppearanceMenuOpen : appearanceMenuOpen;
    const setIsAppearanceOpen = isMobileDrawer
      ? setMobileAppearanceMenuOpen
      : setAppearanceMenuOpen;
    const isChatsSortOpen = isMobileDrawer ? mobileChatsSortOpen : chatsSortOpen;
    const setIsChatsSortOpen = isMobileDrawer ? setMobileChatsSortOpen : setChatsSortOpen;

    return (
      <div className="flex h-full flex-col bg-background text-foreground">
        {/* Top header — uniform sizing in closed rail, aligned h-12 baseline when open */}
        {isNarrow ? (
          <div className="flex shrink-0 flex-col items-center px-2 pt-2.5 pb-1">
            <RailTooltip enabled label="Stepfield Overview">
              <Link
                to="/$orgSlug"
                params={{ orgSlug: resolvedSlug }}
                aria-label="Stepfield Overview"
                className="flex size-9.5 items-center justify-center rounded-xl text-foreground transition-colors hover:bg-sf-hover"
              >
                <StepfieldMark size={19} />
              </Link>
            </RailTooltip>

            <div className="mt-1 flex flex-col items-center gap-0.5">
              <RailTooltip enabled label="Expand sidebar" shortcut={["⌘", "B"]}>
                <button
                  type="button"
                  onClick={() => setCompactSidebar(false)}
                  aria-label="Expand sidebar"
                  className="group flex size-9.5 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <NavIcon icon={SidebarRight} size={19} active={false} />
                </button>
              </RailTooltip>

              <RailTooltip enabled label="Search workspace" shortcut={["⌘", "K"]}>
                <button
                  type="button"
                  onClick={() => setCmdOpen(true)}
                  aria-label="Search workspace"
                  className="group flex size-9.5 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <NavIcon icon={Search} size={19} active={false} />
                </button>
              </RailTooltip>
            </div>

            <div className="mt-2 h-px w-5 bg-sf-line" aria-hidden="true" />
          </div>
        ) : (
          <div className="flex h-12 shrink-0 items-center justify-between px-3">
            <Link
              to="/$orgSlug"
              params={{ orgSlug: resolvedSlug }}
              onClick={() => setMobileOpen(false)}
              className="inline-flex min-w-0 items-center gap-2 rounded-xl px-1.5 py-1 text-[14px] font-semibold tracking-[-0.02em] text-foreground transition-colors hover:bg-sf-hover"
            >
              <StepfieldMark size={16} className="shrink-0 text-foreground" />
              <span className="truncate">Stepfield</span>
            </Link>

            <div className="flex items-center gap-0.5">
              {isMobileDrawer ? (
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close navigation"
                  className="flex size-7.5 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <X size={16} weight="Outline" aria-hidden />
                </button>
              ) : (
                <>
                  <RailTooltip enabled side="bottom" label="Collapse sidebar" shortcut={["⌘", "B"]}>
                    <button
                      type="button"
                      onClick={() => setCompactSidebar(true)}
                      aria-label="Collapse sidebar"
                      className="group flex size-7.5 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                    >
                      <NavIcon icon={SidebarLeft} size={16} active={false} />
                    </button>
                  </RailTooltip>
                  <RailTooltip enabled side="bottom" label="Search workspace" shortcut={["⌘", "K"]}>
                    <button
                      type="button"
                      onClick={() => setCmdOpen(true)}
                      aria-label="Search workspace"
                      className="group flex size-7.5 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                    >
                      <NavIcon icon={Search} size={16} active={false} />
                    </button>
                  </RailTooltip>
                </>
              )}
            </div>
          </div>
        )}

        {/* Grouped scrollable sidebar nav — switches cleanly to Project Mode when a project is open */}
        <nav
          aria-label={isProjectView ? "Project navigation" : "Console navigation"}
          className={`min-h-0 flex-1 overflow-y-auto pb-2 ${isNarrow ? "px-2 pt-1.5" : "px-2.5 pt-1"}`}
        >
          {isProjectView && (
            <div className="mb-3">
              {isMobileDrawer && <div className="mb-1 sm:hidden">{organizationSwitcher(true)}</div>}
              <div className={`rounded-xl inset-ring inset-ring-sf-line-strong ${isNarrow ? "mx-auto w-fit" : ""}`}>
                <RailTooltip enabled={isNarrow} label="Back to workspace">
                  <Link
                    to="/$orgSlug"
                    params={{ orgSlug: resolvedSlug }}
                    aria-label="Back to workspace"
                    onClick={() => setMobileOpen(false)}
                    className={`group flex items-center rounded-xl bg-sf-hover text-[13px] font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent ${isNarrow ? "size-9.5 justify-center" : "h-8.5 gap-2.5 px-2.5"}`}
                  >
                    <NavIcon icon={ArrowLeft} size={isNarrow ? 19 : 16} active={false} />
                    {!isNarrow && "Back to workspace"}
                  </Link>
                </RailTooltip>
              </div>
            </div>
          )}
          {isProjectView ? (
            isNarrow ? (
              <div className="flex flex-col items-center">
                <div className="flex flex-col items-center gap-0.5">
                  {PROJECT_NAV_ITEMS.map((item) => {
                    const active =
                      item.id === "overview"
                        ? isOverviewSubTab(activeProjectTab)
                        : activeProjectTab === item.id;
                    const openIncidents = activeProject?.counts?.openIncidents ?? 0;
                    const showIncidentDot = item.id === "incidents" && openIncidents > 0;
                    return (
                      <Fragment key={item.id}>
                        <RailTooltip
                          enabled
                          label={
                            showIncidentDot
                              ? `${item.label} (${openIncidents} open)`
                              : item.label
                          }
                        >
                          <a
                            href={buildProjectPath(resolvedSlug, projectSlug!, item.id)}
                            aria-label={item.label}
                            aria-current={active ? "page" : undefined}
                            onClick={(e) => {
                              e.preventDefault();
                              navigateProjectTab(item.id);
                            }}
                            className={`group relative flex size-9.5 items-center justify-center rounded-xl transition-colors ${
                              active
                                ? "bg-sf-elevated text-foreground ring-1 ring-sf-line"
                                : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                            }`}
                          >
                            <NavIcon
                              icon={item.icon}
                              filledIcon={item.filledIcon}
                              size={19}
                              active={active}
                            />
                            {showIncidentDot ? (
                              <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-accent" />
                            ) : null}
                          </a>
                        </RailTooltip>
                        {item.id === "board" && (
                          <div className="my-1.5 h-px w-5 bg-sf-line" aria-hidden="true" />
                        )}
                      </Fragment>
                    );
                  })}
                </div>

                <div className="my-2 h-px w-5 bg-sf-line" aria-hidden="true" />

                <RailTooltip enabled label={PROJECT_CONTROL_ITEM.label}>
                  <a
                    href={buildProjectPath(resolvedSlug, projectSlug!, PROJECT_CONTROL_ITEM.id)}
                    aria-label={PROJECT_CONTROL_ITEM.label}
                    aria-current={activeProjectTab === PROJECT_CONTROL_ITEM.id ? "page" : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      navigateProjectTab(PROJECT_CONTROL_ITEM.id);
                    }}
                    className={`group flex size-9.5 items-center justify-center rounded-xl transition-colors ${
                      activeProjectTab === PROJECT_CONTROL_ITEM.id
                        ? "bg-sf-elevated text-foreground ring-1 ring-sf-line"
                        : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                    }`}
                  >
                    <NavIcon
                      icon={PROJECT_CONTROL_ITEM.icon}
                      size={19}
                      active={activeProjectTab === PROJECT_CONTROL_ITEM.id}
                    />
                  </a>
                </RailTooltip>
              </div>
            ) : (
              <div>
                <p className="mb-1.5 px-2.5 text-xs font-medium text-muted-foreground/75">
                  Project
                </p>

                <div className="flex flex-col gap-0.5">
                  {PROJECT_NAV_ITEMS.map((item) => {
                    const active =
                      item.id === "overview"
                        ? isOverviewSubTab(activeProjectTab)
                        : activeProjectTab === item.id;
                    const depCount = activeProject?.counts?.deployments ?? 0;
                    const openIncidents = activeProject?.counts?.openIncidents ?? 0;

                    return (
                      <Fragment key={item.id}>
                        <a
                          href={buildProjectPath(resolvedSlug, projectSlug!, item.id)}
                          aria-current={active ? "page" : undefined}
                          onClick={(e) => {
                            e.preventDefault();
                            navigateProjectTab(item.id);
                          }}
                          className={`group flex h-8.5 items-center justify-between gap-2 rounded-xl px-2.5 text-[13px] transition-colors ${
                            active
                              ? "bg-sf-elevated font-medium text-foreground ring-1 ring-sf-line"
                              : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                          }`}
                        >
                          <span className="inline-flex min-w-0 items-center gap-2.5">
                            <NavIcon
                              icon={item.icon}
                              filledIcon={item.filledIcon}
                              size={16}
                              active={active}
                            />
                            <span className="truncate">{item.label}</span>
                          </span>

                          {item.id === "deployments" && depCount > 0 ? (
                            <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground/80">
                              {depCount}
                            </span>
                          ) : item.id === "incidents" && openIncidents > 0 ? (
                            <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs tabular-nums text-accent-ink">
                              {openIncidents}
                              <span className="size-1.5 rounded-full bg-accent" />
                            </span>
                          ) : null}
                        </a>
                        {item.id === "board" && (
                          <div className="my-1.5 h-px bg-sf-line" aria-hidden="true" />
                        )}
                      </Fragment>
                    );
                  })}
                </div>

                <div className="mt-4 border-t border-sf-line pt-3">
                  <p className="mb-1 px-2.5 text-xs font-medium text-muted-foreground/75">
                    Control
                  </p>
                  <a
                    href={buildProjectPath(resolvedSlug, projectSlug!, PROJECT_CONTROL_ITEM.id)}
                    aria-current={activeProjectTab === PROJECT_CONTROL_ITEM.id ? "page" : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      navigateProjectTab(PROJECT_CONTROL_ITEM.id);
                    }}
                    className={`group flex h-8.5 items-center gap-2.5 rounded-xl px-2.5 text-[13px] transition-colors ${
                      activeProjectTab === PROJECT_CONTROL_ITEM.id
                        ? "bg-sf-elevated font-medium text-foreground ring-1 ring-sf-line"
                        : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                    }`}
                  >
                    <NavIcon
                      icon={PROJECT_CONTROL_ITEM.icon}
                      size={16}
                      active={activeProjectTab === PROJECT_CONTROL_ITEM.id}
                    />
                    <span className="truncate">{PROJECT_CONTROL_ITEM.label}</span>
                  </a>
                </div>
              </div>
            )
          ) : (
            <>
              {NAV_GROUPS.map((group, groupIndex) => (
                <div
                  key={group.id}
                  className={
                    isNarrow
                      ? "flex flex-col items-center"
                      : groupIndex === 0
                        ? ""
                        : "mt-3.5"
                  }
                >
                  {isNarrow ? (
                    groupIndex > 0 ? (
                      <div className="my-1.5 h-px w-5 bg-sf-line" aria-hidden="true" />
                    ) : null
                  ) : (
                    <p className="mb-1 px-2.5 text-xs font-medium text-muted-foreground/75">
                      {group.label}
                    </p>
                  )}

                  <div className={`flex flex-col gap-0.5 ${isNarrow ? "items-center" : ""}`}>
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active =
                        item.section === "projects"
                          ? currentSection === "projects" && !projectSlug
                          : currentSection === item.section;

                      return (
                        <RailTooltip key={item.section || "overview"} enabled={isNarrow} label={item.label}>
                          <a
                            href={buildWorkspacePath(resolvedSlug, item.section)}
                            aria-label={isNarrow ? item.label : undefined}
                            onClick={(e) => {
                              e.preventDefault();
                              navigateTo(item.section);
                            }}
                            className={`group relative flex items-center rounded-xl text-[13px] transition-colors ${
                              isNarrow ? "size-9.5 justify-center" : "h-8 justify-between gap-2 px-2.5"
                            } ${
                              active
                                ? "bg-sf-elevated font-medium text-foreground ring-1 ring-sf-line"
                                : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                            }`}
                          >
                            <span className={`inline-flex min-w-0 items-center ${isNarrow ? "" : "gap-2.5"}`}>
                              <NavIcon icon={Icon} size={isNarrow ? 19 : 16} active={active} />
                              {!isNarrow ? <span className="truncate">{item.label}</span> : null}
                            </span>
                          </a>
                        </RailTooltip>
                      );
                    })}
                  </div>
                </div>
              ))}

              {/* Chats section with Sort menu */}
              {!isNarrow ? (
                <div className="mt-4 border-t border-sf-line pt-3">
                  <div className="mb-1 flex items-center justify-between px-2.5">
                    <button
                      type="button"
                      onClick={() => setChatsExpanded((v) => !v)}
                      className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground/75 transition-colors hover:text-foreground"
                    >
                      <span>Chats</span>
                      {chatsExpanded ? (
                        <ChevronDown size={12} weight="Outline" aria-hidden />
                      ) : (
                        <ChevronRight size={12} weight="Outline" aria-hidden />
                      )}
                    </button>
                    <div className="flex items-center gap-1">
                      <Popover open={isChatsSortOpen} onOpenChange={setIsChatsSortOpen}>
                        <RailTooltip enabled={!isChatsSortOpen} side="top" label="Sort chats">
                          <PopoverTrigger asChild>
                            <button
                              type="button"
                              aria-label="Sort chats"
                              className="flex size-5.5 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
                            >
                              <Sort size={13} weight="Outline" aria-hidden />
                            </button>
                          </PopoverTrigger>
                        </RailTooltip>
                        <PopoverContent
                          side={isMobileDrawer ? "bottom" : "right"}
                          align="start"
                          sideOffset={8}
                          className="w-46 p-1.5"
                        >
                          <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
                            Sort chats
                          </p>
                          <div className="mt-0.5 space-y-0.5">
                            {CHAT_SORT_OPTIONS.map((opt) => {
                              const selected = chatsSort === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => updateChatsSort(opt.id)}
                                  className={`flex h-7.5 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 text-left text-xs transition-colors hover:bg-sf-hover ${
                                    selected
                                      ? "font-medium text-foreground"
                                      : "text-muted-foreground hover:text-foreground"
                                  }`}
                                >
                                  <span>{opt.label}</span>
                                  {selected ? (
                                    <Check size={13} className="shrink-0 text-accent" aria-hidden />
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        </PopoverContent>
                      </Popover>
                      <RailTooltip enabled side="top" label="New chat">
                        <button
                          type="button"
                          aria-label="New chat"
                          onClick={() => navigateTo("")}
                          className="flex size-5.5 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
                        >
                          <Add size={13} aria-hidden />
                        </button>
                      </RailTooltip>
                    </div>
                  </div>

                  {chatsExpanded ? (
                    chatList.length === 0 ? (
                      <div className="px-1 py-0.5">
                        <button
                          type="button"
                          onClick={() => navigateTo("")}
                          className="flex h-7.5 w-full cursor-pointer items-center gap-2 rounded-xl px-2 text-left text-xs text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                        >
                          <ChatRoundLine
                            size={15}
                            weight="Outline"
                            className="shrink-0 opacity-75"
                            aria-hidden
                          />
                          <span className="truncate">No chats yet — start one</span>
                        </button>
                      </div>
                    ) : (
                      <ul className="space-y-0.5">
                        {chatList.slice(0, 12).map((chat) => {
                          const isActive = activeChatId === chat.id;
                          const isMenuOpen =
                            chatMenu?.id === chat.id && chatMenu.mobile === isMobileDrawer;
                          const isRenaming = renamingChat?.id === chat.id;

                          const commitRename = async () => {
                            if (renameSavingRef.current) return;
                            const nextTitle = (renamingChat?.value ?? "").trim();
                            setRenamingChat(null);
                            if (!nextTitle || nextTitle === chat.title) return;
                            renameSavingRef.current = true;
                            try {
                              if (chat.id.startsWith("preview-")) {
                                previews.update(chat.id, { chat: { ...chat, title: nextTitle } });
                                void queryClient.invalidateQueries({ queryKey: previewKey });
                              } else {
                                await api.updateAiChat(chat.id, { title: nextTitle }, effectiveOrgId);
                                void queryClient.invalidateQueries({
                                  queryKey: ["ai-chats", effectiveOrgId],
                                });
                              }
                              void queryClient.invalidateQueries({
                                queryKey: ["ai-chat", effectiveOrgId, chat.id],
                              });
                            } catch (err) {
                              toast.error("Could not rename chat", {
                                description:
                                  err instanceof Error ? err.message : "Please try again.",
                              });
                            } finally {
                              renameSavingRef.current = false;
                            }
                          };

                          return (
                            <li key={chat.id} className="group/chat relative">
                              {isRenaming ? (
                                <div className="flex h-7.5 items-center gap-1.5 rounded-xl bg-sf-elevated px-2 ring-1 ring-accent/70">
                                  <ChatRoundLine
                                    size={14}
                                    weight="Outline"
                                    className="shrink-0 text-muted-foreground"
                                    aria-hidden
                                  />
                                  <input
                                    type="text"
                                    autoFocus
                                    value={renamingChat.value}
                                    aria-label="Rename chat"
                                    maxLength={120}
                                    onFocus={(e) => e.currentTarget.select()}
                                    onChange={(e) =>
                                      setRenamingChat({ id: chat.id, value: e.target.value })
                                    }
                                    onBlur={() => void commitRename()}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        void commitRename();
                                      } else if (e.key === "Escape") {
                                        e.preventDefault();
                                        setRenamingChat(null);
                                      }
                                    }}
                                    className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground focus:outline-none"
                                  />
                                </div>
                              ) : (
                                <>
                                  <a
                                    href={buildWorkspacePath(resolvedSlug, `chats/${chat.id}`)}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      navigateTo(`chats/${chat.id}`);
                                    }}
                                    className={`flex h-7.5 items-center gap-2 rounded-xl pr-7 pl-2.5 text-[13px] transition-colors ${
                                      isActive
                                        ? "bg-sf-elevated font-medium text-foreground ring-1 ring-sf-line"
                                        : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                                    }`}
                                  >
                                    <ChatRoundLine
                                      size={15}
                                      weight={isActive ? "Filled" : "Outline"}
                                      className="shrink-0 opacity-80"
                                      aria-hidden
                                    />
                                    <span className="truncate">
                                      {chat.id.startsWith("preview-") && "Preview · "}
                                      {chat.title}
                                    </span>
                                  </a>

                                  <Popover
                                    open={isMenuOpen}
                                    onOpenChange={(open) =>
                                      setChatMenu(
                                        open ? { id: chat.id, mobile: isMobileDrawer } : null,
                                      )
                                    }
                                  >
                                    <PopoverTrigger asChild>
                                      <button
                                        type="button"
                                        aria-label={`Chat options for ${chat.title}`}
                                        onClick={(e) => e.stopPropagation()}
                                        className={`absolute top-1/2 right-1.5 flex size-5.5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-sf-hover hover:text-foreground focus-visible:opacity-100 ${
                                          isMenuOpen
                                            ? "bg-sf-hover text-foreground opacity-100"
                                            : "opacity-0 group-hover/chat:opacity-100"
                                        }`}
                                      >
                                        <MoreHorizontal className="size-3.5" aria-hidden />
                                      </button>
                                    </PopoverTrigger>
                                    <PopoverContent
                                      side={isMobileDrawer ? "bottom" : "right"}
                                      align="start"
                                      sideOffset={6}
                                      className="w-36 p-1"
                                    >
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setChatMenu(null);
                                          setRenamingChat({ id: chat.id, value: chat.title });
                                        }}
                                        className="flex h-7.5 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-xs text-foreground transition-colors hover:bg-sf-hover"
                                      >
                                        <Pencil
                                          className="size-3.5 shrink-0 text-muted-foreground"
                                          strokeWidth={1.75}
                                          aria-hidden
                                        />
                                        <span>Rename</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setChatMenu(null);
                                          const local = chat.id.startsWith("preview-");
                                          const removal = local
                                            ? previews.remove(chat.id)
                                            : api.deleteAiChat(chat.id, effectiveOrgId);
                                          void removal
                                            .then(() => {
                                              void queryClient.invalidateQueries({
                                                queryKey: local ? previewKey : ["ai-chats", effectiveOrgId],
                                              });
                                              if (isActive) navigateTo("");
                                            })
                                            .catch((err) => {
                                              toast.error("Could not delete chat", {
                                                description:
                                                  err instanceof Error
                                                    ? err.message
                                                    : "Please try again.",
                                              });
                                            });
                                        }}
                                        className="flex h-7.5 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-xs text-status-alert transition-colors hover:bg-status-alert/10"
                                      >
                                        <Trash2
                                          className="size-3.5 shrink-0"
                                          strokeWidth={1.75}
                                          aria-hidden
                                        />
                                        <span>Delete</span>
                                      </button>
                                    </PopoverContent>
                                  </Popover>
                                </>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </nav>

        {/* Bottom utility links (Spend is project-scoped in Project Mode) + rich Org-aware Profile popover */}
        <div className={`shrink-0 ${isNarrow ? "px-2 pb-2" : "px-2.5 pb-2"}`}>
          {isNarrow ? (
            <div className="mx-auto mb-2 h-px w-5 bg-sf-line" aria-hidden="true" />
          ) : (
            <div className="border-t border-sf-line pt-2.5">
              <p className="mb-1 px-2.5 text-xs font-medium text-muted-foreground/75">
                Usage &amp; audit
              </p>
            </div>
          )}
          <div className={`flex flex-col gap-0.5 pb-2 ${isNarrow ? "items-center" : ""}`}>
            {SECONDARY_NAV.map((item) => {
              const Icon = item.icon;
              const isProjectSpend = isProjectView && item.section === "spend";
              const active = isProjectSpend
                ? activeProjectTab === "spend"
                : currentSection === item.section;
              const href = isProjectSpend
                ? buildProjectPath(resolvedSlug, projectSlug!, "spend")
                : buildWorkspacePath(resolvedSlug, item.section);
              return (
                <RailTooltip key={item.section} enabled={isNarrow} label={item.label}>
                  <a
                    href={href}
                    aria-label={isNarrow ? item.label : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      if (isProjectSpend) {
                        navigateProjectTab("spend");
                      } else {
                        navigateTo(item.section);
                      }
                    }}
                    className={`group flex items-center rounded-xl text-[13px] transition-colors ${
                      isNarrow ? "size-9.5 justify-center" : "h-8 gap-2.5 px-2.5"
                    } ${
                      active
                        ? "bg-sf-elevated font-medium text-foreground ring-1 ring-sf-line"
                        : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                    }`}
                  >
                    <NavIcon icon={Icon} size={isNarrow ? 19 : 16} active={active} />
                    {!isNarrow ? <span className="truncate">{item.label}</span> : null}
                  </a>
                </RailTooltip>
              );
            })}

            {(() => {
              const McpIcon = BOTTOM_MCP_ITEM.icon;
              const active = currentSection === BOTTOM_MCP_ITEM.section;
              return (
                <RailTooltip enabled={isNarrow} label={BOTTOM_MCP_ITEM.label}>
                  <a
                    href={buildWorkspacePath(resolvedSlug, BOTTOM_MCP_ITEM.section)}
                    aria-label={isNarrow ? BOTTOM_MCP_ITEM.label : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      navigateTo(BOTTOM_MCP_ITEM.section);
                    }}
                    className={`group flex items-center rounded-xl text-[13px] transition-colors ${
                      isNarrow ? "size-9.5 justify-center" : "h-8 gap-2.5 px-2.5"
                    } ${
                      active
                        ? "bg-sf-elevated font-medium text-foreground ring-1 ring-sf-line"
                        : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                    }`}
                  >
                    <NavIcon icon={McpIcon} size={isNarrow ? 19 : 16} active={active} />
                    {!isNarrow ? <span className="truncate">{BOTTOM_MCP_ITEM.label}</span> : null}
                  </a>
                </RailTooltip>
              );
            })()}
          </div>

          {/* Portaled Radix Popover — isolated state per desktop/mobile instance */}
          <Popover
            open={isAccountOpen}
            onOpenChange={(next) => {
              setIsAccountOpen(next);
              if (!next) setIsAppearanceOpen(false);
            }}
          >
            <RailTooltip
              enabled={isNarrow && !isAccountOpen}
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
                    className="inline-flex h-7.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-foreground px-3 text-xs font-medium text-background transition-opacity hover:opacity-90"
                  >
                    <Crown size={13} weight="Filled" className="text-[#d98a1c]" aria-hidden />
                    <span>{planName === "Team" ? "Manage" : "Upgrade"}</span>
                  </button>
                </div>
              </div>

              {/* Live quota bars */}
              <div className="space-y-2.5 px-2.5 pt-3 pb-2.5">
                <div>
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

                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <Cpu className="size-3" strokeWidth={1.8} aria-hidden />
                      AI credits
                    </span>
                    <span className="font-mono tabular-nums text-foreground/90">
                      {aiCreditsUsed} of {aiCreditsLimit === null ? "∞" : aiCreditsLimit}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-sf-chip">
                    <div
                      className={`h-full rounded-full transition-[width] duration-300 ${
                        aiCreditsAtLimit ? "bg-accent" : "bg-foreground/80"
                      }`}
                      style={{
                        width: `${aiCreditsUsed === 0 ? 0 : Math.max(6, Math.round(aiCreditsRatio * 100))}%`,
                      }}
                    />
                  </div>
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

                {/* Appearance submenu — flyout on desktop, inline accordion on mobile */}
                <div
                  className="relative"
                  onMouseEnter={() => {
                    if (isMobileDrawer) return;
                    if (appearanceTimerRef.current) {
                      window.clearTimeout(appearanceTimerRef.current);
                      appearanceTimerRef.current = null;
                    }
                    setIsAppearanceOpen(true);
                  }}
                  onMouseLeave={() => {
                    if (isMobileDrawer) return;
                    appearanceTimerRef.current = window.setTimeout(
                      () => setIsAppearanceOpen(false),
                      120,
                    );
                  }}
                >
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={isAppearanceOpen}
                    onClick={() => setIsAppearanceOpen((v) => !v)}
                    className={`flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 text-left text-[13px] text-foreground/90 transition-colors hover:bg-sf-hover ${
                      isAppearanceOpen ? "bg-sf-hover" : ""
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
                      <ChevronRight
                        size={13}
                        className={`transition-transform duration-150 ${
                          isMobileDrawer && isAppearanceOpen ? "rotate-90" : ""
                        }`}
                        aria-hidden
                      />
                    </span>
                  </button>

                  {isAppearanceOpen ? (
                    <div
                      className={
                        isMobileDrawer
                          ? "mt-1 pl-2"
                          : "absolute -bottom-1 left-full z-100 pl-2.5"
                      }
                    >
                      <div
                        role="menu"
                        aria-label="Theme mode"
                        data-state="open"
                        className={
                          isMobileDrawer
                            ? "rounded-xl border border-sf-line bg-sf-inset/75 p-1"
                            : "sf-submenu-content w-44 rounded-xl border border-sf-line-strong bg-sf-popover p-1.5 shadow-[0_20px_50px_-14px_rgba(0,0,0,0.45)]"
                        }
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
                                setIsAppearanceOpen(false);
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
                            setIsAppearanceOpen(false);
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

        {/* Animated mobile slide-over drawer */}
        <div
          aria-hidden={!mobileOpen}
          className={`fixed inset-0 z-40 flex lg:hidden transition-[visibility] duration-300 ${
            mobileOpen ? "visible pointer-events-auto" : "invisible pointer-events-none"
          }`}
        >
          <div
            onClick={() => setMobileOpen(false)}
            className={`fixed inset-0 bg-black/65 backdrop-blur-xs transition-opacity duration-300 ease-sf motion-reduce:transition-none ${
              mobileOpen ? "opacity-100" : "opacity-0"
            }`}
          />
          <aside
            aria-label="Mobile navigation"
            className={`relative z-10 h-dvh w-72 max-w-[85vw] border-r border-sf-line-strong bg-background shadow-[20px_0_50px_-15px_rgba(0,0,0,0.65)] transition-transform duration-300 ease-sf will-change-transform motion-reduce:transition-none ${
              mobileOpen ? "translate-x-0" : "-translate-x-full"
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebar(true)}
          </aside>
        </div>

        {/* Fixed inset rounded main workspace container */}
        <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:p-2 lg:pl-0">
          <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-sf-line bg-sf-canvas lg:rounded-2xl lg:border">
            <header className="flex h-14 shrink-0 items-center justify-between gap-1 border-b border-sf-line bg-sf-canvas px-2 sm:gap-3 sm:px-6 lg:h-12">
              <div className="flex min-w-0 items-center gap-1 sm:gap-2">
                <button
                  type="button"
                  onClick={() => setMobileOpen(true)}
                  aria-label="Open navigation"
                  className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-sf-line-strong bg-sf-control text-foreground transition-colors hover:bg-sf-hover lg:hidden"
                >
                  <Menu size={17} aria-hidden />
                </button>

                {isProjectView ? (
                  <>
                    <RailTooltip enabled side="bottom" label="Go back">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label="Go back"
                        onClick={goBack}
                        className="group size-9 shrink-0 px-0 sm:h-8 sm:w-auto sm:px-2"
                      >
                        <ArrowLeft
                          size={15}
                          weight="Outline"
                          className="shrink-0 transition-transform duration-150 motion-safe:group-hover:-translate-x-0.5"
                          aria-hidden
                        />
                        <span className="hidden md:inline">Back</span>
                      </Button>
                    </RailTooltip>
                    <span className="hidden h-4 w-px bg-sf-line sm:block" aria-hidden="true" />
                  </>
                ) : null}

                <div className={isProjectView ? "hidden min-w-0 max-w-44 sm:block" : "min-w-0 max-w-44"}>
                  {organizationSwitcher(false)}
                </div>

                {isProjectView ? (
                  <>
                    <span className="hidden text-muted-foreground/45 sm:inline">/</span>
                    <div className="min-w-0 max-w-48">
                      <Select
                        value={activeProject?.slug ?? projectSlug ?? ""}
                        onValueChange={(nextSlug) => switchProject(nextSlug)}
                      >
                        <SelectTrigger
                          id="sf-project-switch"
                          aria-label="Active project"
                          variant="ghost"
                          size="sm"
                          className="h-9 w-auto max-w-full gap-0.5 px-1 sm:h-8 sm:gap-1.5 sm:px-2"
                        >
                          <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
                            <Folder size={14} className="hidden shrink-0 text-muted-foreground sm:block" aria-hidden />
                            <span className="truncate"><SelectValue placeholder={activeProject?.name ?? projectSlug ?? "Project"} /></span>
                          </span>
                        </SelectTrigger>
                        <SelectContent
                          footer={
                            <div className="space-y-0.5">
                              <button
                                type="button"
                                onClick={() => setCreateProjectOpen(true)}
                                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                              >
                                <Add size={14} aria-hidden />
                                New project
                              </button>
                              <a
                                href={buildWorkspacePath(resolvedSlug, "projects")}
                                onClick={(e) => {
                                  e.preventDefault();
                                  navigateTo("projects");
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                              >
                                <Folder size={14} aria-hidden />
                                View all projects
                              </a>
                            </div>
                          }
                        >
                          {projectList.map((proj) => (
                            <SelectItem
                              key={proj.id}
                              value={proj.slug}
                              description={proj.environment || proj.slug}
                              monoDescription={!proj.environment}
                            >
                              {proj.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <span className="hidden text-muted-foreground/45 md:inline">/</span>
                    {isOverviewSubTab(activeProjectTab) ? (
                      <ProjectViewSelect
                        orgId={effectiveOrgId}
                        projectId={activeProject?.id}
                        view={activeProjectTab}
                        onChange={navigateProjectTab}
                      />
                    ) : (
                      <span className="shrink-0 text-xs font-medium text-muted-foreground">
                        {PROJECT_TAB_LABELS[activeProjectTab]}
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <span className="hidden text-muted-foreground/45 sm:inline">/</span>
                    <span className="hidden truncate text-xs font-medium text-foreground sm:inline">
                      {sectionLabel}
                    </span>
                  </>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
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
                  aria-label="Search workspace"
                  className="inline-flex size-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-sf-line-strong bg-sf-control text-xs text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground sm:w-auto sm:px-2.5 lg:h-8"
                >
                  <Search size={15} aria-hidden />
                  <kbd className="hidden font-mono text-xs text-muted-foreground/80 sm:inline">⌘K</kbd>
                </button>
              </div>
            </header>

            <main
              className={
                isFixedViewport
                  ? "relative min-h-0 flex-1 overflow-hidden"
                  : "min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]"
              }
            >
              {isFixedViewport ? (
                <div className="flex h-full min-h-0 w-full flex-col">
                  {children}
                </div>
              ) : (
                <div className="mx-auto flex min-h-full w-full max-w-360 flex-col px-4 py-4 sm:px-5 lg:px-6 lg:py-5">
                  {children}
                </div>
              )}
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

        {createProjectOpen !== null && (
          <Suspense fallback={null}>
            <CreateProjectDialog
              open={createProjectOpen}
              onOpenChange={setCreateProjectOpen}
              orgId={activeOrgId}
              orgSlug={resolvedSlug}
              onCreated={(slug) => navigateTo(`projects/${slug}`)}
            />
          </Suspense>
        )}

        {settingsOpen !== null && (
          <Suspense fallback={null}>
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
          </Suspense>
        )}
      </div>
    </TooltipProvider>
  );
}
