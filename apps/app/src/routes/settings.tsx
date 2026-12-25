import { Badge, Button, Card, Input, Label } from "@stepfield/ui";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useRouterState } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import Key from "reicon-react/icons/Key";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import { PageHeader } from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
import { authClient } from "~/lib/auth-client";
import { buildWorkspacePath } from "~/lib/workspace-routes";

export const Route = createFileRoute("/settings")({
  component: SettingsPage,
});

type SettingsTab = "organization" | "members" | "profile" | "keys";

function parseTab(search: string): SettingsTab {
  const raw = new URLSearchParams(search).get("tab");
  if (raw === "members" || raw === "profile" || raw === "keys") return raw;
  return "organization";
}

export function SettingsPage() {
  const queryClient = useQueryClient();
  const search = useRouterState({ select: (s) => s.location.searchStr });
  const { data: session } = authClient.useSession();
  const { data: orgs } = authClient.useListOrganizations();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const activeOrg = orgs?.find((o) => o.id === orgId) ?? null;
  const activeSlug = activeOrg?.slug ?? "";

  const [tab, setTab] = useState<SettingsTab>(() => parseTab(search));
  const [orgName, setOrgName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [keyName, setKeyName] = useState("");
  const [createdKey, setCreatedKey] = useState("");
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    setTab(parseTab(search));
  }, [search]);

  async function createOrg(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    const slug = orgName
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const res = await authClient.organization.create({
      name: orgName.trim(),
      slug: slug || `org-${Date.now()}`,
    });
    if (res.error) {
      setNotice({
        kind: "error",
        text: res.error.message ?? "Could not create organization.",
      });
      return;
    }
    setOrgName("");
    void queryClient.invalidateQueries({ queryKey: ["billing"] });
    setNotice({ kind: "ok", text: `Created workspace "${res.data?.name}".` });
  }

  async function sendInvite(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    const res = await authClient.organization.inviteMember({
      email: inviteEmail.trim(),
      role: "member",
    });
    if (res.error) {
      setNotice({
        kind: "error",
        text: res.error.message ?? "Could not send invitation.",
      });
      return;
    }
    setInviteEmail("");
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

  async function createApiKey(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    setCreatedKey("");
    const res = await authClient.apiKey.create({
      name: keyName.trim() || "CI Key",
      ...(orgId ? { organizationId: orgId } : {}),
    });
    if (res.error) {
      setNotice({
        kind: "error",
        text: res.error.message ?? "Could not create API key.",
      });
      return;
    }
    setKeyName("");
    if (res.data?.key) setCreatedKey(res.data.key);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Manage organization settings, team members, personal profile security, and org-scoped API keys (sf_org_*)."
        actions={
          <Button asChild variant="secondary" size="sm">
            <WorkspaceLink href={activeSlug ? buildWorkspacePath(activeSlug, "billing") : "/billing"}>
              Billing and usage
            </WorkspaceLink>
          </Button>
        }
      />

      <div
        role="tablist"
        aria-label="Settings sections"
        className="inline-flex flex-wrap rounded-xl border border-white/8 bg-background p-0.5"
      >
        {(
          [
            { id: "organization" as const, label: "Organization" },
            { id: "members" as const, label: "Members" },
            { id: "profile" as const, label: "Profile & security" },
            { id: "keys" as const, label: "API keys" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => {
              setNotice(null);
              setTab(t.id);
              if (typeof window !== "undefined") {
                const url = new URL(window.location.href);
                url.searchParams.set("tab", t.id);
                window.history.replaceState({}, "", url.pathname + url.search);
              }
            }}
            className={`h-8 cursor-pointer rounded-[10px] px-3 text-xs font-medium transition-colors ${
              tab === t.id
                ? "bg-[#232321] text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.45)]"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {notice ? (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-2.5 text-xs ${
            notice.kind === "error"
              ? "border-status-alert/35 bg-accent-soft text-accent-ink"
              : "border-status-ok/30 bg-status-ok/10 text-status-ok"
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {tab === "organization" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card padding="default" className="space-y-3 border-white/8 bg-[#161614]">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-medium text-foreground">Active organization</h2>
              {activeOrg ? (
                <Badge variant="neutral" size="sm">
                  {activeOrg.slug}
                </Badge>
              ) : null}
            </div>
            <p className="text-xs/relaxed text-muted-foreground">
              {activeOrg?.name ?? "Workspace"} scopes your provider credential vault,
              projects, member roles, and immutable audit trail.
            </p>
            <div className="pt-1">
              <Button asChild variant="secondary" size="sm">
                <WorkspaceLink href={activeSlug ? buildWorkspacePath(activeSlug, "projects") : "/projects"}>
                  Manage projects
                </WorkspaceLink>
              </Button>
            </div>
          </Card>

          <Card padding="default" className="border-white/8 bg-[#161614]">
            <form onSubmit={createOrg} className="space-y-3">
              <h2 className="text-sm font-medium text-foreground">Create organization</h2>
              <div>
                <Label htmlFor="new-org-name" className="mb-1.5">
                  Organization name
                </Label>
                <Input
                  id="new-org-name"
                  required
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  placeholder="Acme Staging"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Enforces your plan’s owned-organization limit (1 on Starter, 3 on Pro, unlimited on Team).
              </p>
              <Button type="submit" size="md">
                Create organization
              </Button>
            </form>
          </Card>
        </div>
      ) : null}

      {tab === "members" ? (
        <Card padding="default" className="max-w-lg border-white/8 bg-[#161614]">
          <form onSubmit={sendInvite} className="space-y-3">
            <h2 className="text-sm font-medium text-foreground">Invite teammate</h2>
            <div>
              <Label htmlFor="invite-email" className="mb-1.5">
                Email address
              </Label>
              <Input
                id="invite-email"
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@company.dev"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Teammates join at the organization level and inherit role-based permissions.
              Member limits follow your active plan (2 on Starter, 10 on Pro, unlimited on Team).
            </p>
            <Button type="submit" variant="primary" size="md">
              Send invite
            </Button>
          </form>
        </Card>
      ) : null}

      {tab === "profile" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card padding="default" className="space-y-3 border-white/8 bg-[#161614]">
            <h2 className="text-sm font-medium text-foreground">Your profile</h2>
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between border-b border-white/6 pb-2">
                <span className="text-muted-foreground">Name</span>
                <span className="font-medium text-foreground">
                  {session?.user?.name || "—"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Email</span>
                <span className="font-mono text-foreground">
                  {session?.user?.email ?? "—"}
                </span>
              </div>
            </div>
          </Card>

          <Card padding="default" className="space-y-3 border-white/8 bg-[#161614]">
            <div className="flex items-center gap-2">
              <ShieldCheck size={17} className="text-accent" aria-hidden />
              <h2 className="text-sm font-medium text-foreground">Account security</h2>
            </div>
            <p className="text-xs/relaxed text-muted-foreground">
              Enroll a hardware key or platform passkey for passwordless console access.
            </p>
            <Button variant="secondary" size="md" onClick={() => void registerPasskey()}>
              <Key size={15} aria-hidden />
              Add passkey
            </Button>
          </Card>
        </div>
      ) : null}

      {tab === "keys" ? (
        <Card padding="default" className="max-w-lg border-white/8 bg-[#161614]">
          <form onSubmit={createApiKey} className="space-y-3">
            <h2 className="text-sm font-medium text-foreground">Organization API key</h2>
            <div>
              <Label htmlFor="api-key-name" className="mb-1.5">
                Key label
              </Label>
              <Input
                id="api-key-name"
                required
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                placeholder="GitHub Actions deploy check"
              />
            </div>
            <Button type="submit" variant="primary" size="md">
              Generate sf_org_ key
            </Button>
            {createdKey ? (
              <div className="rounded-lg border border-status-ok/30 bg-status-ok/10 p-3">
                <p className="text-xs text-status-ok">Copy now — shown once:</p>
                <code className="mt-1 block break-all font-mono text-xs text-foreground">
                  {createdKey}
                </code>
              </div>
            ) : null}
          </form>
        </Card>
      ) : null}
    </div>
  );
}
