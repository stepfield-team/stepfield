import { McpAgent } from "@stepfield/icons/McpAgent";
import Add from "reicon-react/icons/Add";
import ArrowRight from "reicon-react/icons/ArrowRight";
import ArrowUp from "reicon-react/icons/ArrowUp";
import Folder from "reicon-react/icons/Folder";
import FolderAdd from "reicon-react/icons/FolderAdd";
import Github from "reicon-react/icons/Github";
import Plug from "reicon-react/icons/Plug";
import Pulse from "reicon-react/icons/Pulse";
import ShieldAlert from "reicon-react/icons/ShieldAlert";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import { Badge, Button, Card } from "@stepfield/ui";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { CreateProjectDialog } from "~/components/create-project-dialog";
import { ProjectFilter } from "~/components/project-filter";
import { OverviewSkeleton } from "~/components/section-skeletons";
import { StatusPill, formatRelative } from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { buildWorkspacePath } from "~/lib/workspace-routes";

export const Route = createFileRoute("/")({
  component: OverviewPage,
});

export function OverviewPage() {
  const navigate = useNavigate();
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const { data: orgs } = authClient.useListOrganizations();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const activeOrg = orgs?.find((o) => o.id === orgId) ?? null;
  const activeSlug = activeOrg?.slug ?? "";
  const wsHref = (section: string) =>
    activeSlug ? buildWorkspacePath(activeSlug, section) : `/${section}`;

  const [queryText, setQueryText] = useState("");
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [createOpen, setCreateOpen] = useState(false);

  const overview = useQuery({
    queryKey: ["overview", orgId, selectedProjectId],
    queryFn: () => api.getOverview(orgId, selectedProjectId || null),
    enabled: Boolean(session?.user && orgId),
  });

  const billing = useQuery({
    queryKey: ["billing", orgId],
    queryFn: () => api.getBilling(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const projects = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => api.listProjects(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  if (
    sessionPending ||
    !session?.user ||
    !orgId ||
    ((overview.isLoading || billing.isLoading) && !overview.data && !billing.data)
  ) {
    return <OverviewSkeleton />;
  }

  const projectsUsed = billing.data?.usage.projects.used ?? projects.data?.items.length ?? 0;
  const projectsLimit = billing.data?.usage.projects.limit ?? 2;
  const connsUsed = billing.data?.usage.connections.used ?? overview.data?.counts.connections ?? 0;
  const connsLimit = billing.data?.usage.connections.limit ?? 5;
  const planName = billing.data?.planName ?? "Starter";
  const selectedProject = (projects.data?.items ?? []).find((p) => p.id === selectedProjectId) ?? null;

  function handleCommandSubmit(e: FormEvent) {
    e.preventDefault();
    const q = queryText.trim().toLowerCase();
    if (!q) {
      void navigate({
        href: selectedProject
          ? wsHref(`projects/${selectedProject.slug}`)
          : wsHref("deployments"),
      });
      return;
    }

    const matchingProject = (projects.data?.items ?? []).find(
      (p) => p.name.toLowerCase().includes(q) || p.slug.toLowerCase().includes(q),
    );
    if (matchingProject) {
      void navigate({ href: wsHref(`projects/${matchingProject.slug}`) });
      return;
    }
    if (q.includes("incident") || q.includes("error")) {
      void navigate({ href: wsHref("incidents") });
    } else if (q.includes("log")) {
      void navigate({ href: wsHref("logs") });
    } else if (q.includes("mcp") || q.includes("claude") || q.includes("agent")) {
      void navigate({ href: wsHref("mcp") });
    } else if (q.includes("bill") || q.includes("plan") || q.includes("quota")) {
      void navigate({ href: wsHref("billing") });
    } else if (q.includes("connect") || q.includes("github") || q.includes("vercel")) {
      void navigate({ href: wsHref("connections") });
    } else if (q.includes("approve")) {
      void navigate({ href: wsHref("approvals") });
    } else {
      void navigate({ href: wsHref("deployments") });
    }
  }

  const recentDeps = overview.data?.recentDeployments ?? [];
  const openIncs = overview.data?.openIncidents ?? [];

  return (
    <div className="mx-auto flex w-full max-w-220 flex-1 flex-col justify-center py-6 sm:py-10">
      {/* Pending approval banner (only shown when real approvals exist) */}
      {(overview.data?.pendingApprovalsCount ?? 0) > 0 ? (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-status-warn/30 bg-status-warn/8 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-foreground">
            <ShieldAlert size={16} weight="Filled" className="text-status-warn" aria-hidden />
            <span>
              <strong className="font-medium tabular-nums">
                {overview.data?.pendingApprovalsCount}
              </strong>{" "}
              pending production approval
              {overview.data?.pendingApprovalsCount === 1 ? "" : "s"} waiting for review.
            </span>
          </div>
          <WorkspaceLink
            href={wsHref("approvals")}
            className="font-medium text-accent hover:text-accent-hover"
          >
            Review queue →
          </WorkspaceLink>
        </div>
      ) : null}

      {/* Centered focal operational prompt & quick-action workspace */}
      <section className="text-center">
        <h1 className="text-[clamp(1.65rem,3vw,2.25rem)] leading-[1.15] font-medium tracking-[-0.03em] text-foreground">
          {selectedProject
            ? `Inspect ${selectedProject.name}`
            : `What should ${activeOrg?.name ?? "Stepfield"} inspect?`}
        </h1>

        <form
          onSubmit={handleCommandSubmit}
          className="mt-6 overflow-hidden rounded-2xl border border-sf-line-strong bg-sf-control text-left shadow-[0_18px_40px_-28px_rgba(0,0,0,0.28)]"
        >
          <div className="px-4 pt-3.5 pb-2.5 sm:px-5 sm:pt-4">
            <input
              type="text"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Search projects, deploys, incidents, or MCP…"
              aria-label="Quick workspace jump"
              className="h-9 w-full bg-transparent text-[14px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-3 sm:px-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                title="Create project"
                aria-label="Create project"
                className="flex size-8 cursor-pointer items-center justify-center rounded-lg border border-sf-line-strong bg-sf-hover text-foreground transition-colors hover:border-sf-line-strong hover:bg-sf-chip"
              >
                <Add size={15} aria-hidden />
              </button>

              <ProjectFilter
                orgId={orgId}
                value={selectedProjectId}
                onChange={setSelectedProjectId}
                size="sm"
                className="w-40"
              />

              <span className="hidden items-center gap-1.5 rounded-lg border border-sf-line bg-sf-inset px-2.5 py-1.5 font-mono text-xs tabular-nums text-muted-foreground sm:inline-flex">
                Projects: {projectsUsed}/{projectsLimit === null ? "∞" : projectsLimit}
              </span>
            </div>

            <button
              type="submit"
              aria-label="Go"
              className="flex size-8 cursor-pointer items-center justify-center rounded-lg bg-foreground text-background transition-colors hover:opacity-90 active:scale-[0.97]"
            >
              <ArrowUp size={16} aria-hidden />
            </button>
          </div>

          {/* Attached slim status bar echoing the reference composer base */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-sf-line bg-sf-inset px-4 py-2 text-xs text-muted-foreground sm:px-5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <span className="font-medium text-foreground/85">{planName} plan</span>
              </span>
              <span className="font-mono tabular-nums">
                {connsUsed}/{connsLimit === null ? "∞" : connsLimit} providers
              </span>
              <span className="font-mono tabular-nums">
                {(() => {
                  const n = overview.data?.counts.services ?? 0;
                  return `${n} ${n === 1 ? "service" : "services"}`;
                })()}
              </span>
              <span className="font-mono tabular-nums">
                {(() => {
                  const n = overview.data?.counts.deployments24h ?? 0;
                  return `${n} ${n === 1 ? "deploy" : "deploys"} (24h)`;
                })()}
              </span>
            </div>
            <WorkspaceLink
              href={wsHref("billing")}
              className="font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              Quotas →
            </WorkspaceLink>
          </div>
        </form>

        {/* 4 compact quick-action pills matching reference rhythm */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setCreateOpen(true)}
            className="rounded-lg border-sf-line-strong bg-sf-control"
          >
            <FolderAdd size={15} aria-hidden />
            Create project
          </Button>
          <Button
            asChild
            variant="secondary"
            size="sm"
            className="rounded-lg border-sf-line-strong bg-sf-control"
          >
            <WorkspaceLink href={wsHref("connections")}>
              <Plug size={15} aria-hidden />
              Connect GitHub / Vercel
            </WorkspaceLink>
          </Button>
          <Button
            asChild
            variant="secondary"
            size="sm"
            className="rounded-lg border-sf-line-strong bg-sf-control"
          >
            <WorkspaceLink href={wsHref("approvals")}>
              <ShieldCheck size={15} aria-hidden />
              Review approvals
            </WorkspaceLink>
          </Button>
        </div>
      </section>

      {/* Recommended / Quick operational workflows (3-card rhythm from reference) */}
      <section className="mt-12">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[13px] font-medium text-foreground/90">
            Quick workflows
          </h2>
          <WorkspaceLink
            href={wsHref("projects")}
            className="text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            All projects
          </WorkspaceLink>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <WorkspaceLink
            href={wsHref("connections")}
            className="group flex flex-col justify-between rounded-2xl border border-sf-line bg-sf-panel p-5 transition-colors hover:border-sf-line-strong hover:bg-sf-panel-hover"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="flex size-8 items-center justify-center rounded-lg border border-sf-line-strong bg-sf-chip text-foreground">
                  <Plug size={17} aria-hidden />
                </span>
                <Github size={17} weight="Filled" className="text-muted-foreground" aria-hidden />
              </div>
              <h3 className="mt-4 text-[14px] font-medium text-foreground">
                Connect your stack
              </h3>
              <p className="mt-1.5 text-xs/relaxed text-muted-foreground">
                Verify GitHub, Vercel, or Cloudflare DNS-only tokens in the encrypted
                organization vault to stream live releases.
              </p>
            </div>
            <div className="mt-5 flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-mono tabular-nums">
                {connsUsed}/{connsLimit === null ? "∞" : connsLimit} connected
              </span>
                <ArrowRight
                  size={14}
                  className="transition-transform group-hover:translate-x-0.5"
                  aria-hidden
                />
            </div>
          </WorkspaceLink>

          <WorkspaceLink
            href={wsHref("mcp")}
            className="group flex flex-col justify-between rounded-2xl border border-sf-line bg-sf-panel p-5 transition-colors hover:border-sf-line-strong hover:bg-sf-panel-hover"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="flex size-8 items-center justify-center rounded-lg border border-sf-line-strong bg-sf-chip text-foreground">
                  <McpAgent size={17} aria-hidden />
                </span>
                <Badge variant="neutral" size="sm">
                  OAuth 2.1
                </Badge>
              </div>
              <h3 className="mt-4 text-[14px] font-medium text-foreground">
                Configure Remote MCP
              </h3>
              <p className="mt-1.5 text-xs/relaxed text-muted-foreground">
                Attach Claude Code, Codex, or Cursor with Monitor or Deploy policies so
                mutations wait for human approval.
              </p>
            </div>
            <div className="mt-5 flex items-center justify-between text-xs text-muted-foreground">
              <span>Monitor &amp; Deploy profiles</span>
                <ArrowRight
                  size={14}
                  className="transition-transform group-hover:translate-x-0.5"
                  aria-hidden
                />
            </div>
          </WorkspaceLink>

          <WorkspaceLink
            href={wsHref("projects")}
            className="group flex flex-col justify-between rounded-2xl border border-sf-line bg-sf-panel p-5 transition-colors hover:border-sf-line-strong hover:bg-sf-panel-hover"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="flex size-8 items-center justify-center rounded-lg border border-sf-line-strong bg-sf-chip text-foreground">
                  <Folder size={17} aria-hidden />
                </span>
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {projectsUsed}/{projectsLimit === null ? "∞" : projectsLimit}
                </span>
              </div>
              <h3 className="mt-4 text-[14px] font-medium text-foreground">
                Organize projects
              </h3>
              <p className="mt-1.5 text-xs/relaxed text-muted-foreground">
                Group services, deployments, incidents, and logs per app inside your
                organization with tier-aware quotas.
              </p>
            </div>
            <div className="mt-5 flex items-center justify-between text-xs text-muted-foreground">
              <span>{planName} plan limits</span>
                <ArrowRight
                  size={14}
                  className="transition-transform group-hover:translate-x-0.5"
                  aria-hidden
                />
            </div>
          </WorkspaceLink>
        </div>
      </section>

      {/* Live deployments & open incidents (rendered cleanly when real records exist) */}
      {recentDeps.length > 0 || openIncs.length > 0 ? (
        <section className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Card padding="none" className="overflow-hidden border-sf-line bg-sf-panel">
            <div className="flex items-center justify-between border-b border-sf-line px-4 py-3">
              <h2 className="inline-flex items-center gap-2 text-xs font-medium text-foreground">
                <Pulse size={15} className="text-accent" aria-hidden />
                Recent deployments
              </h2>
              <WorkspaceLink
                href={wsHref("deployments")}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                View all
              </WorkspaceLink>
            </div>
            {recentDeps.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                No deployments match the selected scope.
              </p>
            ) : (
              <ul className="divide-y divide-sf-line">
                {recentDeps.slice(0, 6).map((dep) => (
                  <li
                    key={dep.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-sf-hover"
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-mono text-accent-ink">
                        {dep.commitSha?.slice(0, 7) ?? dep.externalDeploymentId.slice(0, 8)}
                      </span>
                      <span className="ml-2 text-foreground/90">
                        {dep.commitMessage ?? dep.environment}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <StatusPill status={dep.status} />
                      <span className="font-mono tabular-nums text-muted-foreground">
                        {formatRelative(dep.startedAt)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card padding="none" className="overflow-hidden border-sf-line bg-sf-panel">
            <div className="flex items-center justify-between border-b border-sf-line px-4 py-3">
              <h2 className="text-xs font-medium text-foreground">Open incidents</h2>
              <WorkspaceLink
                href={wsHref("incidents")}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                View all
              </WorkspaceLink>
            </div>
            {openIncs.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                No unresolved incidents.
              </p>
            ) : (
              <ul className="divide-y divide-sf-line">
                {openIncs.slice(0, 4).map((inc) => (
                  <li key={inc.id} className="px-4 py-3 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium text-foreground">{inc.title}</span>
                      <StatusPill status={inc.severity} />
                    </div>
                    <p className="mt-1 line-clamp-2 text-muted-foreground">{inc.summary}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>
      ) : null}

      <CreateProjectDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        orgId={orgId}
        orgSlug={activeSlug}
        onCreated={(slug) => void navigate({ href: wsHref(`projects/${slug}`) })}
      />
    </div>
  );
}
