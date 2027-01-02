import { extractSignedOAuthQuery } from "@stepfield/auth/mcp";
import { Badge, Button, Skeleton } from "@stepfield/ui";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowRight, Check, Lock, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { AuthCard } from "~/components/auth-card";
import { authClient } from "~/lib/auth-client";
import { buildWorkspacePath } from "~/lib/workspace-routes";

export const Route = createFileRoute("/oauth/select-org")({
  component: SelectOrgPage,
});

function OAuthStepProgress({ activeStep }: { activeStep: 2 | 3 }) {
  const steps = [
    { num: 1, label: "Sign in" },
    { num: 2, label: "Workspace" },
    { num: 3, label: "Authorize" },
  ] as const;

  return (
    <ol className="flex items-center gap-2 text-xs" aria-label="Authorization progress">
      {steps.map((step, idx) => {
        const done = step.num < activeStep;
        const current = step.num === activeStep;
        return (
          <li key={step.num} className="flex items-center gap-1.5">
            <span
              className={`inline-flex size-5 items-center justify-center rounded-full font-mono text-xs ${
                done
                  ? "bg-status-ok/15 text-status-ok"
                  : current
                    ? "bg-foreground text-background font-medium"
                    : "border border-border text-muted-foreground"
              }`}
            >
              {done ? <Check className="size-3" strokeWidth={2.2} aria-hidden /> : step.num}
            </span>
            <span
              className={
                current
                  ? "font-medium text-foreground"
                  : done
                    ? "text-foreground/80"
                    : "text-muted-foreground"
              }
            >
              {step.label}
            </span>
            {idx < steps.length - 1 ? (
              <span className="mx-0.5 h-px w-4 bg-border" aria-hidden="true" />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function SelectOrgPage() {
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const { data: orgs, isPending: orgsPending } = authClient.useListOrganizations();
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  const search = typeof window !== "undefined" ? window.location.search : "";
  const oauthQuery = extractSignedOAuthQuery(search);
  const activeOrg =
    (orgs ?? []).find((o) => o.id === session?.session?.activeOrganizationId) ??
    (orgs ?? [])[0] ??
    null;

  useEffect(() => {
    if (oauthQuery && !sessionPending && !session?.user && typeof window !== "undefined") {
      window.location.replace(`/sign-in${window.location.search}`);
    }
  }, [oauthQuery, sessionPending, session?.user]);

  useEffect(() => {
    if (selected || !orgs || orgs.length === 0) return;
    const preferred =
      orgs.find((o) => o.id === session?.session?.activeOrganizationId)?.id ??
      orgs[0]?.id ??
      "";
    if (preferred) setSelected(preferred);
  }, [orgs, session?.session?.activeOrganizationId, selected]);

  if (!oauthQuery) {
    const mcpSetupHref = activeOrg
      ? buildWorkspacePath(activeOrg.slug, "mcp")
      : "/";
    return (
      <AuthCard
        title="Authorization starts in your MCP client"
        description="Stepfield Remote MCP is strictly OAuth 2.1 authorized-only. Connect from Claude Code, OpenAI Codex, or Cursor to open a signed authorization session."
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-muted/50 p-3.5 text-xs/relaxed text-muted-foreground">
            <div className="flex items-center gap-2 font-medium text-foreground">
              <Lock className="size-3.5 text-status-ok" aria-hidden />
              <span>How to authorize</span>
            </div>
            <ol className="mt-2 list-decimal space-y-1 pl-4">
              <li>Copy your Remote MCP endpoint from the workspace MCP page.</li>
              <li>Add it to your AI coding client — it launches Stepfield OAuth 2.1 automatically.</li>
              <li>Sign in, pick one workspace, and approve strictly read-only scopes.</li>
            </ol>
          </div>
          <div className="flex items-center gap-2">
            <Button asChild className="flex-1">
              <a href={mcpSetupHref}>
                <span>Open MCP setup</span>
                <ArrowRight className="size-3.5" aria-hidden />
              </a>
            </Button>
            <Button asChild variant="secondary">
              <a href="/">Console</a>
            </Button>
          </div>
        </div>
      </AuthCard>
    );
  }

  async function continueOAuth() {
    if (!selected || !oauthQuery) return;
    setError("");
    setPending(true);
    try {
      const activeRes = await authClient.organization.setActive({
        organizationId: selected,
      });
      if (activeRes.error) {
        setPending(false);
        setError(activeRes.error.message ?? "Could not select workspace.");
        return;
      }

      const cont = await authClient.$fetch<{ redirect?: boolean; url?: string }>(
        "/oauth2/continue",
        {
          method: "POST",
          body: { postLogin: true, oauth_query: oauthQuery },
        },
      );
      setPending(false);
      if (cont.error) {
        setError(
          cont.error.message ??
            "Could not resume OAuth authorization. Restart sign-in from your MCP client.",
        );
        return;
      }
      if (cont.data?.url) {
        window.location.href = cont.data.url;
      } else {
        window.location.href = `/oauth/consent${window.location.search}`;
      }
    } catch (err) {
      setPending(false);
      setError(
        err instanceof Error
          ? err.message
          : "Could not resume OAuth authorization.",
      );
    }
  }

  const loading = sessionPending || orgsPending || !session?.user;

  return (
    <AuthCard
      title="Select workspace for MCP access"
      description="Choose the single organization this AI coding agent session will be scoped to."
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <OAuthStepProgress activeStep={2} />
          <Badge variant="neutral" size="sm" radius="md">
            <ShieldCheck className="size-3 text-status-ok" aria-hidden />
            <span>Read-only</span>
          </Badge>
        </div>

        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-11 w-full rounded-lg" />
            <Skeleton className="h-11 w-full rounded-lg" />
          </div>
        ) : (orgs ?? []).length === 0 ? (
          <div className="rounded-xl border border-border bg-muted/40 p-4 text-center text-xs text-muted-foreground">
            <p>
              You don&apos;t belong to a workspace yet. Create one first to scope this MCP
              session.
            </p>
            <Button asChild className="mt-3 w-full">
              <a href="/workspace-setup">Create workspace</a>
            </Button>
          </div>
        ) : (
          <div className="space-y-2" role="radiogroup" aria-label="Workspace">
            {(orgs ?? []).map((org) => {
              const isSelected = selected === org.id;
              return (
                <button
                  key={org.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => setSelected(org.id)}
                  className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-left text-[13px] transition-colors ${
                    isSelected
                      ? "border-accent bg-accent-soft text-accent-ink"
                      : "border-border bg-muted/60 text-foreground hover:bg-surface"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2 font-medium">
                    <span
                      className={`inline-flex size-4 shrink-0 items-center justify-center rounded-full border ${
                        isSelected
                          ? "border-accent bg-accent text-background"
                          : "border-border"
                      }`}
                    >
                      {isSelected ? <Check className="size-2.5" strokeWidth={2.5} aria-hidden /> : null}
                    </span>
                    <span className="truncate">{org.name}</span>
                  </span>
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">
                    {org.slug}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-status-alert/35 bg-accent-soft px-3 py-2 text-xs leading-relaxed text-accent-ink"
          >
            {error}
          </p>
        ) : null}

        <div className="flex gap-2 pt-1">
          <Button
            type="button"
            disabled={!selected || pending || loading}
            onClick={() => void continueOAuth()}
            className="flex-1"
          >
            {pending ? "Continuing…" : "Continue to consent"}
          </Button>
          <Button asChild variant="secondary">
            <a href="/">Cancel</a>
          </Button>
        </div>
      </div>
    </AuthCard>
  );
}
