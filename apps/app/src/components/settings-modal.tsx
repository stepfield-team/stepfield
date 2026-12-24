import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  InputGroup,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from "@stepfield/ui";
import { StepfieldMark } from "@stepfield/ui/logo";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ComponentType, type FormEvent } from "react";
import Add from "reicon-react/icons/Add";
import Buildings from "reicon-react/icons/Buildings";
import Check from "reicon-react/icons/Check";
import Copy from "reicon-react/icons/Copy";
import CreditCard from "reicon-react/icons/CreditCard";
import Crown from "reicon-react/icons/Crown";
import Folder from "reicon-react/icons/Folder";
import Key from "reicon-react/icons/Key";
import Search from "reicon-react/icons/Search";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import Sun from "reicon-react/icons/Sun";
import User from "reicon-react/icons/User";
import Users from "reicon-react/icons/Users";
import X from "reicon-react/icons/X";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import {
  type ThemeMode,
  useReduceMotionPreference,
  useThemePreference,
} from "~/lib/preferences";
import { BillingPanel, type BillingSubTab } from "./billing-panel";

export type SettingsTab =
  | "profile"
  | "appearance"
  | "security"
  | "organization"
  | "members"
  | "billing";

type MemberSortKey = "name" | "email" | "createdAt" | "role";

type IconComponent = ComponentType<{
  size?: number | string;
  weight?: "Outline" | "Filled";
  className?: string;
  "aria-hidden"?: boolean;
}>;

interface NavEntry {
  id: SettingsTab;
  label: string;
  icon: IconComponent;
  group: "Account" | "Workspace";
}

interface OrgMemberRow {
  id: string;
  name: string;
  email: string;
  role: string;
  createdAt: string;
}

interface OrgInvitationRow {
  id: string;
  email: string;
  role: string;
  status: string;
}

const SETTINGS_NAV: readonly NavEntry[] = [
  { id: "profile", label: "Profile", icon: User, group: "Account" },
  { id: "appearance", label: "Appearance", icon: Sun, group: "Account" },
  { id: "security", label: "Security", icon: ShieldCheck, group: "Account" },
  { id: "organization", label: "Organization", icon: Buildings, group: "Workspace" },
  { id: "members", label: "Members", icon: Users, group: "Workspace" },
  { id: "billing", label: "Billing and usage", icon: CreditCard, group: "Workspace" },
];

const TAB_META: Record<SettingsTab, { title: string; description: string }> = {
  profile: {
    title: "Profile",
    description: "Your account identity across connected Stepfield workspaces.",
  },
  appearance: {
    title: "Appearance",
    description: "Choose how Stepfield Console looks on this device.",
  },
  security: {
    title: "Security",
    description: "Manage hardware keys and passwordless passkeys for your account.",
  },
  organization: {
    title: "Organization",
    description: "Workspace details and defaults.",
  },
  members: {
    title: "Members",
    description: "Invite teammates to inspect deployments and approve proposals.",
  },
  billing: {
    title: "Billing and usage",
    description: "Overview of your plan and live server-enforced quotas.",
  },
};

function getInitials(nameOrEmail: string): string {
  const parts = nameOrEmail.trim().split(/[\s@._-]+/).filter(Boolean);
  if (parts.length === 0) return "S";
  if (parts.length === 1) return parts[0]!.slice(0, 1).toUpperCase();
  return (parts[0]!.slice(0, 1) + parts[1]!.slice(0, 1)).toUpperCase();
}

function formatDate(raw: Date | string | undefined | null): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatRoleLabel(role: string): string {
  const normalized = role.toLowerCase();
  if (normalized === "owner") return "Owner";
  if (normalized === "admin") return "Admin";
  if (normalized === "platform_admin") return "Platform Admin";
  return role.charAt(0).toUpperCase() + role.slice(1);
}

function SortIcon() {
  return (
    <span className="ml-1 inline-block text-muted-foreground/60" aria-hidden="true">
      ↕
    </span>
  );
}

/** Miniature rendered Stepfield console preview matching the Appearance picker style. */
function ThemePreviewArt({ variant }: { variant: ThemeMode }) {
  const renderHalf = (tone: "dark" | "light") => {
    const isDark = tone === "dark";
    const outerBg = isDark ? "#0d0d0c" : "#efefec";
    const panelBg = isDark ? "#151514" : "#ffffff";
    const bar = isDark ? "rgba(255,255,255,0.14)" : "rgba(20,20,19,0.12)";
    const barSoft = isDark ? "rgba(255,255,255,0.07)" : "rgba(20,20,19,0.07)";
    const border = isDark ? "rgba(255,255,255,0.08)" : "rgba(20,20,19,0.08)";
    const ink = isDark ? "#f6f5f2" : "#141413";
    const curve = isDark ? "rgba(255,255,255,0.14)" : "rgba(20,20,19,0.1)";

    return (
      <div
        className="flex h-full w-full p-2.5 pr-0 pb-0"
        style={{ backgroundColor: outerBg }}
      >
        <div className="flex w-[32%] shrink-0 flex-col gap-2 pr-2.5">
          <div className="mb-1.5 flex items-center gap-1.5" style={{ color: ink }}>
            <StepfieldMark size={11} />
            <span className="text-[11px] font-semibold tracking-tight">Stepfield</span>
          </div>
          {[68, 52, 62, 74, 58, 48, 60].map((w, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <span
                className="size-1.5 shrink-0 rounded-sm"
                style={{ backgroundColor: i === 0 ? "#ff7d42" : barSoft }}
              />
              <span
                className="h-1.5 rounded-full"
                style={{ width: `${w}%`, backgroundColor: i === 0 ? bar : barSoft }}
              />
            </div>
          ))}
        </div>

        <div
          className="flex flex-1 flex-col overflow-hidden rounded-tl-lg border-t border-l"
          style={{ backgroundColor: panelBg, borderColor: border }}
        >
          <div
            className="flex h-5 items-center gap-1.5 border-b px-2.5"
            style={{ borderColor: border }}
          >
            <span className="h-1.5 w-10 rounded-full" style={{ backgroundColor: bar }} />
            <span className="h-1.5 w-6 rounded-full" style={{ backgroundColor: barSoft }} />
          </div>
          <div className="relative flex flex-1 flex-col gap-2 p-2.5">
            <div className="flex gap-1.5">
              <span className="h-2.5 w-9 rounded-sm" style={{ backgroundColor: bar }} />
              <span className="h-2.5 w-6 rounded-sm" style={{ backgroundColor: barSoft }} />
            </div>
            <div
              className="mt-0.5 flex-1 rounded-md border p-2"
              style={{ borderColor: border }}
            >
              <svg viewBox="0 0 120 44" className="h-full w-full" preserveAspectRatio="none">
                <path
                  d="M0 36 C 28 38, 44 10, 74 22 C 94 30, 108 12, 120 8"
                  fill="none"
                  stroke={curve}
                  strokeWidth="1.5"
                />
              </svg>
            </div>
          </div>
        </div>
      </div>
    );
  };

  if (variant === "system") {
    return (
      <div className="relative h-44 w-full overflow-hidden rounded-xl">
        <div className="absolute inset-0">{renderHalf("light")}</div>
        <div className="absolute inset-0" style={{ clipPath: "inset(0 50% 0 0)" }}>
          {renderHalf("dark")}
        </div>
      </div>
    );
  }

  return (
    <div className="h-44 w-full overflow-hidden rounded-xl">
      {renderHalf(variant)}
    </div>
  );
}

export function SettingsModal({
  open,
  onOpenChange,
  initialTab = "profile",
  compactSidebar,
  onCompactSidebarChange,
  orgId,
  orgName,
  orgSlug,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  initialTab?: SettingsTab;
  compactSidebar: boolean;
  onCompactSidebarChange: (next: boolean) => void;
  orgId: string | undefined;
  orgName: string;
  orgSlug: string;
}) {
  const queryClient = useQueryClient();
  const { data: session } = authClient.useSession();
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [billingSubTab, setBillingSubTab] = useState<BillingSubTab>("overview");
  const [search, setSearch] = useState("");
  const [memberSearch, setMemberSearch] = useState("");
  const [memberSortKey, setMemberSortKey] = useState<MemberSortKey>("name");
  const [memberSortAsc, setMemberSortAsc] = useState(true);
  const [themeMode, setThemeMode] = useThemePreference();
  const [reduceMotion, setReduceMotion] = useReduceMotionPreference();

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setBillingSubTab("overview");
      setNotice(null);
      setSearch("");
      setMemberSearch("");
    }
  }, [open, initialTab]);

  const billing = useQuery({
    queryKey: ["billing", orgId],
    queryFn: () => api.getBilling(orgId),
    enabled: open && Boolean(orgId),
  });

  const fullOrgQuery = useQuery({
    queryKey: ["org-full", orgId],
    queryFn: async () => {
      const res = await authClient.organization.getFullOrganization();
      if (res.error) throw new Error(res.error.message ?? "Could not load organization members.");
      return res.data;
    },
    enabled: open && Boolean(orgId) && tab === "members",
  });

  const filteredNav = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return SETTINGS_NAV;
    return SETTINGS_NAV.filter((item) => item.label.toLowerCase().includes(q));
  }, [search]);

  const accountItems = filteredNav.filter((i) => i.group === "Account");
  const workspaceItems = filteredNav.filter((i) => i.group === "Workspace");

  const user = session?.user;
  const userName = user?.name || user?.email || "User";
  const userEmail = user?.email ?? "—";
  const userInitials = getInitials(userName);
  const userRole = user?.role === "platform_admin" ? "Platform Admin" : "Owner";
  const billingData = billing.data;
  const planName = billingData?.planName ?? "Starter";
  const projectsUsed = billingData?.usage.projects.used ?? 0;
  const projectsLimit = billingData?.usage.projects.limit ?? 2;
  const projectsLeft =
    projectsLimit === null ? "Unlimited" : `${Math.max(0, projectsLimit - projectsUsed)} left`;
  const membersUsed = billingData?.usage.members.used ?? 1;
  const membersLimit = billingData?.usage.members.limit ?? null;
  const orgsUsed = billingData?.usage.orgsOwned.used ?? 1;
  const orgsLimit = billingData?.usage.orgsOwned.limit ?? null;

  const memberRows = useMemo<OrgMemberRow[]>(() => {
    const raw = (
      fullOrgQuery.data as
        | {
            members?: Array<{
              id: string;
              role: string;
              createdAt?: string | Date;
              user?: { name?: string | null; email?: string | null };
            }>;
          }
        | undefined
    )?.members;

    const list: OrgMemberRow[] =
      raw && raw.length > 0
        ? raw.map((m) => ({
            id: m.id,
            name: m.user?.name || m.user?.email || "Member",
            email: m.user?.email || "—",
            role: m.role || "member",
            createdAt: m.createdAt ? new Date(m.createdAt).toISOString() : "",
          }))
        : user
          ? [
              {
                id: user.id,
                name: userName,
                email: userEmail,
                role: userRole,
                createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : "",
              },
            ]
          : [];

    const q = memberSearch.trim().toLowerCase();
    const filtered = q
      ? list.filter(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            m.email.toLowerCase().includes(q) ||
            m.role.toLowerCase().includes(q),
        )
      : list;

    return [...filtered].sort((a, b) => {
      const av = a[memberSortKey] ?? "";
      const bv = b[memberSortKey] ?? "";
      const cmp = av.localeCompare(bv);
      return memberSortAsc ? cmp : -cmp;
    });
  }, [fullOrgQuery.data, user, userName, userEmail, userRole, memberSearch, memberSortKey, memberSortAsc]);

  const pendingInvites = useMemo<OrgInvitationRow[]>(() => {
    const raw = (
      fullOrgQuery.data as
        | {
            invitations?: Array<{
              id: string;
              email: string;
              role?: string;
              status?: string;
            }>;
          }
        | undefined
    )?.invitations;
    if (!raw) return [];
    return raw
      .filter((inv) => inv.status === "pending")
      .map((inv) => ({
        id: inv.id,
        email: inv.email,
        role: inv.role ?? "member",
        status: inv.status ?? "pending",
      }));
  }, [fullOrgQuery.data]);

  const workspaceUrl = `console.stepfield.dev/${orgSlug}`;
  const meta = TAB_META[tab];

  const dynamicDescription =
    tab === "members"
      ? `${membersUsed} of ${membersLimit === null ? "unlimited" : membersLimit} members on the ${planName.toLowerCase()} plan.`
      : tab === "organization"
        ? `Workspace details and defaults for everyone in ${orgName}.`
        : meta.description;

  function toggleMemberSort(key: MemberSortKey) {
    if (memberSortKey === key) {
      setMemberSortAsc((v) => !v);
    } else {
      setMemberSortKey(key);
      setMemberSortAsc(true);
    }
  }

  async function copyWorkspaceUrl() {
    await navigator.clipboard.writeText(`https://${workspaceUrl}`);
    setCopiedUrl(true);
    window.setTimeout(() => setCopiedUrl(false), 1600);
  }

  async function sendInvite(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    const res = await authClient.organization.inviteMember({
      email: inviteEmail.trim(),
      role: inviteRole,
    });
    if (res.error) {
      setNotice({
        kind: "error",
        text: res.error.message ?? "Could not send invitation.",
      });
      return;
    }
    setInviteEmail("");
    setInviteRole("member");
    setInviteOpen(false);
    void queryClient.invalidateQueries({ queryKey: ["org-full", orgId] });
    void queryClient.invalidateQueries({ queryKey: ["billing", orgId] });
    setNotice({ kind: "ok", text: "Invitation queued." });
  }

  async function registerPasskey() {
    setNotice(null);
    const res = await authClient.passkey.addPasskey({
      name: `Stepfield (${navigator.platform || "device"})`,
    });
    if (res?.error) {
      setNotice({
        kind: "error",
        text: res.error.message ?? "Could not register passkey.",
      });
      return;
    }
    setNotice({ kind: "ok", text: "Passkey registered." });
  }

  function renderNavGroup(title: string, items: readonly NavEntry[]) {
    if (items.length === 0) return null;
    return (
      <div className="mt-4 first:mt-0">
        <p className="mb-1.5 px-2.5 text-xs font-medium text-muted-foreground">
          {title}
        </p>
        <div className="flex flex-col gap-0.5">
          {items.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setNotice(null);
                  setTab(item.id);
                }}
                className={`flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 text-left text-[13px] transition-colors ${
                  active
                    ? "bg-sf-elevated font-medium text-foreground"
                    : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                }`}
              >
                <Icon
                  size={16}
                  weight={active ? "Filled" : "Outline"}
                  className={active ? "shrink-0 text-foreground" : "shrink-0 text-muted-foreground"}
                  aria-hidden
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          showClose={false}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="flex h-[min(700px,calc(100dvh-2.5rem))] w-[calc(100%-1.5rem)] max-w-285 flex-col overflow-hidden rounded-2xl border-sf-line-strong bg-sf-panel p-0 sm:flex-row"
        >
          <DialogTitle className="sr-only">Workspace settings</DialogTitle>

          {/* Left rail inside Settings modal */}
          <aside className="flex w-full shrink-0 flex-col border-b border-sf-line bg-muted/60 p-3.5 sm:w-60 sm:border-r sm:border-b-0">
            <div className="flex items-center gap-2.5 px-1 pb-3">
              <span className="flex size-8.5 shrink-0 items-center justify-center rounded-full bg-sf-elevated text-xs font-semibold text-foreground ring-1 ring-sf-line">
                {userInitials}
              </span>
              <div className="min-w-0">
                <p className="truncate text-[13px] font-medium text-foreground">{userName}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {orgName} · {planName}
                </p>
              </div>
            </div>

            <InputGroup
              size="sm"
              leading={<Search size={14} className="text-muted-foreground" aria-hidden />}
              className="mb-4"
            >
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search"
                aria-label="Search settings"
                className="h-full min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
            </InputGroup>

            <nav
              aria-label="Settings sections"
              className="flex min-h-0 flex-1 flex-row gap-1 overflow-x-auto pb-1 sm:flex-col sm:gap-0 sm:overflow-y-auto sm:pb-2"
            >
              <div className="hidden sm:block">
                {renderNavGroup("Account", accountItems)}
                {renderNavGroup("Workspace", workspaceItems)}
              </div>

              <div className="flex gap-1 sm:hidden">
                {filteredNav.map((item) => {
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setNotice(null);
                        setTab(item.id);
                      }}
                      className={`h-8 shrink-0 cursor-pointer rounded-lg px-2.5 text-xs font-medium whitespace-nowrap ${
                        active
                          ? "bg-sf-elevated text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </nav>

            <div className="mt-3 hidden rounded-xl border border-sf-line bg-sf-panel p-3 sm:block">
              <div className="mb-2.5 flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <Folder size={13} className="text-muted-foreground" aria-hidden />
                  Projects
                </span>
                <span className="font-mono tabular-nums text-muted-foreground">
                  {projectsLeft}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setTab("billing");
                  setBillingSubTab("plan");
                }}
                className="flex h-8.5 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-sf-line bg-sf-elevated text-xs font-medium text-foreground transition-colors hover:bg-sf-hover"
              >
                <Crown size={13} weight="Filled" className="text-[#d98a1c]" aria-hidden />
                <span>{planName === "Team" ? "Manage plan" : "Upgrade plan"}</span>
              </button>
            </div>
          </aside>

          {/* Right scrollable detail pane */}
          <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-sf-panel">
            <div className="flex shrink-0 items-start justify-between gap-4 px-7 pt-6 pb-4">
              <div className="min-w-0">
                <h2 className="text-lg font-medium tracking-[-0.02em] text-foreground">
                  {meta.title}
                </h2>
                {tab !== "billing" ? (
                  <p className="mt-1 text-[13px] text-muted-foreground">
                    {dynamicDescription}
                  </p>
                ) : null}
              </div>
              <DialogClose
                aria-label="Close settings"
                className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
              >
                <X size={16} aria-hidden />
              </DialogClose>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-7 pb-7">
              {notice ? (
                <div
                  role={notice.kind === "error" ? "alert" : "status"}
                  className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs ${
                    notice.kind === "error"
                      ? "border-status-alert/35 bg-accent-soft text-accent-ink"
                      : "border-status-ok/30 bg-status-ok/10 text-status-ok"
                  }`}
                >
                  {notice.text}
                </div>
              ) : null}

              {/* PROFILE */}
              {tab === "profile" ? (
                <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-control">
                  <div className="relative flex h-24 items-center justify-end overflow-hidden bg-sf-inset px-6">
                    <div className="flex items-center gap-3 opacity-10 select-none">
                      <StepfieldMark size={48} />
                      <span className="text-4xl font-semibold tracking-[-0.04em]">
                        Stepfield
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line bg-sf-panel px-5 py-4">
                    <div className="flex min-w-0 items-center gap-3.5">
                      <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-sf-elevated text-sm font-semibold text-foreground ring-1 ring-sf-line">
                        {userInitials}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[15px] font-medium text-foreground">
                          {userName}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">{userEmail}</p>
                      </div>
                    </div>
                    <Badge variant="neutral" size="md">
                      {userRole}
                    </Badge>
                  </div>

                  <dl className="divide-y divide-sf-line bg-sf-panel text-[13px]">
                    {[
                      { label: "Name", value: userName },
                      { label: "Email address", value: userEmail, mono: true },
                      { label: "Role", value: userRole },
                      { label: "Workspace", value: `${orgName} (/${orgSlug})` },
                      { label: "Joined on", value: formatDate(user?.createdAt) },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="grid grid-cols-1 gap-1 px-5 py-3.5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-center"
                      >
                        <dt className="text-xs text-muted-foreground">{row.label}</dt>
                        <dd
                          className={`truncate text-foreground ${
                            row.mono ? "font-mono text-xs" : ""
                          }`}
                        >
                          {row.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ) : null}

              {/* APPEARANCE */}
              {tab === "appearance" ? (
                <div className="space-y-5">
                  <div className="grid gap-3.5 sm:grid-cols-3">
                    {(
                      [
                        { id: "dark" as const, label: "Dark" },
                        { id: "light" as const, label: "Light" },
                        { id: "system" as const, label: "System" },
                      ] as const
                    ).map((opt) => {
                      const selected = themeMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setThemeMode(opt.id)}
                          className="group cursor-pointer text-left focus-visible:outline-none"
                        >
                          <div
                            className={`rounded-xl border p-0.5 transition-colors ${
                              selected
                                ? "border-foreground ring-1 ring-foreground/20"
                                : "border-sf-line hover:border-sf-line-strong"
                            }`}
                          >
                            <ThemePreviewArt variant={opt.id} />
                          </div>

                          <div className="mt-2.5 flex items-center gap-2">
                            <span
                              className={`flex size-4 items-center justify-center rounded-full border transition-colors ${
                                selected
                                  ? "border-foreground"
                                  : "border-sf-line-strong group-hover:border-muted-foreground"
                              }`}
                            >
                              {selected ? (
                                <span className="size-2 rounded-full bg-foreground" />
                              ) : null}
                            </span>
                            <span
                              className={`text-[13px] font-medium ${
                                selected ? "text-foreground" : "text-muted-foreground"
                              }`}
                            >
                              {opt.label}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
                    <div className="flex items-center justify-between gap-4 px-5 py-4">
                      <div>
                        <p className="text-[13px] font-medium text-foreground">
                          Reduce motion
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          Turn off non-essential animations
                        </p>
                      </div>
                      <Switch
                        aria-label="Reduce motion"
                        checked={reduceMotion}
                        onCheckedChange={setReduceMotion}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-4 px-5 py-4">
                      <div>
                        <p className="text-[13px] font-medium text-foreground">
                          Compact sidebar
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          Show icons only in the navigation rail
                        </p>
                      </div>
                      <Switch
                        aria-label="Compact sidebar"
                        checked={compactSidebar}
                        onCheckedChange={onCompactSidebarChange}
                      />
                    </div>
                  </div>
                </div>
              ) : null}

              {/* SECURITY */}
              {tab === "security" ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-sf-line bg-sf-panel p-5">
                    <div className="max-w-lg">
                      <h3 className="text-[14px] font-medium text-foreground">Passkeys</h3>
                      <p className="mt-1 text-xs/relaxed text-muted-foreground">
                        Enroll a hardware security key or platform passkey for passwordless
                        console sign-in.
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void registerPasskey()}
                    >
                      <Key size={14} aria-hidden />
                      Add passkey
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-sf-line bg-sf-panel p-5">
                    <div className="max-w-lg">
                      <div className="flex items-center gap-2">
                        <h3 className="text-[14px] font-medium text-foreground">
                          Account verification
                        </h3>
                        <Badge
                          variant={user?.emailVerified ? "neutral" : "accent"}
                          size="sm"
                        >
                          {user?.emailVerified ? "Verified" : "Pending"}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs/relaxed text-muted-foreground">
                        Primary sign-in address:{" "}
                        <span className="font-mono text-foreground/90">{userEmail}</span>.
                      </p>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* ORGANIZATION (matches screenshot 2 layout) */}
              {tab === "organization" ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-sf-line bg-sf-panel p-5">
                    <h3 className="text-[14px] font-medium text-foreground">Workspace</h3>
                    <div className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
                      <div>
                        <p className="text-xs text-muted-foreground">Name</p>
                        <p className="mt-1 text-[13px] font-medium text-foreground">
                          {orgName}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">URL</p>
                        <div className="mt-1 flex items-center gap-2">
                          <span className="truncate font-mono text-[13px] text-foreground">
                            {workspaceUrl}
                          </span>
                          <button
                            type="button"
                            onClick={() => void copyWorkspaceUrl()}
                            aria-label="Copy workspace URL"
                            className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                          >
                            {copiedUrl ? (
                              <Check size={13} className="text-status-ok" aria-hidden />
                            ) : (
                              <Copy size={13} aria-hidden />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-sf-line bg-sf-panel p-5">
                    <div className="max-w-lg">
                      <h3 className="text-[14px] font-medium text-foreground">
                        Additional workspace
                      </h3>
                      <p className="mt-1 text-xs/relaxed text-muted-foreground">
                        Create an isolated organization with its own provider vault,
                        projects, member roles, and immutable audit trail.
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1.5">
                      <Button asChild variant="secondary" size="sm">
                        <a href="/workspace-setup?new=1" onClick={() => onOpenChange(false)}>
                          <Add size={14} aria-hidden />
                          Create organization
                        </a>
                      </Button>
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">
                        {orgsUsed} of {orgsLimit === null ? "unlimited" : orgsLimit} used
                      </span>
                    </div>
                  </div>

                  <div className="pt-1">
                    <p className="mb-2 text-xs font-medium text-muted-foreground">
                      Workspace preferences
                    </p>
                    <div className="flex items-center justify-between gap-4 rounded-xl border border-sf-line bg-sf-panel p-5">
                      <div className="max-w-lg">
                        <h3 className="text-[14px] font-medium text-foreground">
                          Compact sidebar
                        </h3>
                        <p className="mt-1 text-xs/relaxed text-muted-foreground">
                          Collapse the console navigation rail to icons only on this device.
                        </p>
                      </div>
                      <Switch
                        aria-label="Compact sidebar"
                        checked={compactSidebar}
                        onCheckedChange={onCompactSidebarChange}
                      />
                    </div>
                  </div>
                </div>
              ) : null}

              {/* MEMBERS (matches screenshot 1 layout) */}
              {tab === "members" ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="relative w-full sm:w-68">
                      <Search
                        size={14}
                        className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
                        aria-hidden
                      />
                      <input
                        type="search"
                        value={memberSearch}
                        onChange={(e) => setMemberSearch(e.target.value)}
                        placeholder="Search members"
                        aria-label="Search members"
                        className="h-8.5 w-full rounded-lg border border-sf-line bg-sf-control pr-3 pl-8 text-xs text-foreground placeholder:text-muted-foreground/80 transition-colors focus:border-sf-line-strong focus:bg-sf-panel focus:outline-none"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => setInviteOpen(true)}
                      className="inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-foreground px-3.5 text-xs font-medium text-background transition-opacity hover:opacity-90"
                    >
                      <Add size={14} aria-hidden />
                      Invite member
                    </button>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-sf-line bg-sf-panel">
                    <table className="w-full min-w-140 text-left text-[13px]">
                      <thead className="border-b border-sf-line bg-sf-inset/60 text-xs text-muted-foreground">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">
                            <button
                              type="button"
                              onClick={() => toggleMemberSort("name")}
                              className="cursor-pointer transition-colors hover:text-foreground"
                            >
                              Name
                              <SortIcon />
                            </button>
                          </th>
                          <th className="px-4 py-2.5 font-medium">
                            <button
                              type="button"
                              onClick={() => toggleMemberSort("email")}
                              className="cursor-pointer transition-colors hover:text-foreground"
                            >
                              Email
                              <SortIcon />
                            </button>
                          </th>
                          <th className="px-4 py-2.5 font-medium">
                            <button
                              type="button"
                              onClick={() => toggleMemberSort("createdAt")}
                              className="cursor-pointer transition-colors hover:text-foreground"
                            >
                              Joined on
                              <SortIcon />
                            </button>
                          </th>
                          <th className="px-4 py-2.5 font-medium">
                            <button
                              type="button"
                              onClick={() => toggleMemberSort("role")}
                              className="cursor-pointer transition-colors hover:text-foreground"
                            >
                              Role
                              <SortIcon />
                            </button>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-sf-line">
                        {memberRows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={4}
                              className="px-4 py-8 text-center text-xs text-muted-foreground"
                            >
                              No members match your search.
                            </td>
                          </tr>
                        ) : (
                          memberRows.map((member) => (
                            <tr key={member.id} className="hover:bg-sf-hover">
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-2.5">
                                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-sf-line bg-sf-elevated text-xs font-semibold text-foreground">
                                    {getInitials(member.name)}
                                  </span>
                                  <span className="truncate font-medium text-foreground">
                                    {member.name}
                                  </span>
                                </div>
                              </td>
                              <td className="px-4 py-3 text-muted-foreground">
                                {member.email}
                              </td>
                              <td className="px-4 py-3 tabular-nums text-muted-foreground">
                                {formatDate(member.createdAt)}
                              </td>
                              <td className="px-4 py-3 font-medium text-foreground">
                                {formatRoleLabel(member.role)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  {pendingInvites.length > 0 ? (
                    <div className="pt-1">
                      <p className="mb-2 text-xs font-medium text-muted-foreground">
                        Pending invitations
                      </p>
                      <div className="divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
                        {pendingInvites.map((inv) => (
                          <div
                            key={inv.id}
                            className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                          >
                            <span className="font-mono text-foreground">{inv.email}</span>
                            <div className="flex items-center gap-2">
                              <Badge variant="neutral" size="sm">
                                {formatRoleLabel(inv.role)}
                              </Badge>
                              <span className="text-muted-foreground capitalize">
                                {inv.status}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* BILLING AND USAGE — shared BillingPanel (Overview & Plan only) */}
              {tab === "billing" ? (
                <BillingPanel
                  orgId={orgId}
                  orgName={orgName}
                  subTab={billingSubTab}
                  onSubTabChange={setBillingSubTab}
                  onViewMembers={() => setTab("members")}
                />
              ) : null}
            </div>
          </section>
        </DialogContent>
      </Dialog>

      {/* Invite Member Modal */}
      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Invite member</DialogTitle>
            <DialogDescription>
              Add a teammate to {orgName}. Plan limit: {membersUsed} of{" "}
              {membersLimit === null ? "unlimited" : membersLimit}.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={sendInvite} className="mt-4 space-y-3.5">
            <div>
              <Label htmlFor="modal-invite-email" className="mb-1.5">
                Email address
              </Label>
              <Input
                id="modal-invite-email"
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@company.dev"
              />
            </div>
            <div>
              <Label htmlFor="modal-invite-role" className="mb-1.5">
                Role
              </Label>
              <Select
                value={inviteRole}
                onValueChange={(v) => setInviteRole(v as "member" | "admin")}
              >
                <SelectTrigger id="modal-invite-role" size="md">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="member">Member</SelectItem>
                  <SelectItem value="admin">Admin</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button variant="secondary" size="sm" onClick={() => setInviteOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm">
                Send invite
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
