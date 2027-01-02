import {
  MCP_SCOPE_DESCRIPTIONS,
  extractSignedOAuthQuery,
  type StepfieldMcpScope,
} from "@stepfield/auth/mcp";
import {
  Badge,
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from "@stepfield/ui";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowRight, Check, Lock, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { AuthCard } from "~/components/auth-card";
import { authClient } from "~/lib/auth-client";
import { buildWorkspacePath } from "~/lib/workspace-routes";

export const Route = createFileRoute("/oauth/consent")({
  component: OAuthConsentPage,
});

function ConsentStepProgress() {
  const steps = [
    { num: 1, label: "Sign in", done: true },
    { num: 2, label: "Workspace", done: true },
    { num: 3, label: "Authorize", done: false },
  ] as const;

  return (
    <ol className="flex items-center gap-2 text-xs" aria-label="Authorization progress">
      {steps.map((step, idx) => (
        <li key={step.num} className="flex items-center gap-1.5">
          <span
            className={`inline-flex size-5 items-center justify-center rounded-full font-mono text-xs ${
              step.done
                ? "bg-status-ok/15 text-status-ok"
                : "bg-foreground font-medium text-background"
            }`}
          >
            {step.done ? <Check className="size-3" strokeWidth={2.2} aria-hidden /> : step.num}
          </span>
          <span
            className={
              step.done ? "text-foreground/80" : "font-medium text-foreground"
            }
          >
            {step.label}
          </span>
          {idx < steps.length - 1 ? (
            <span className="mx-0.5 h-px w-4 bg-border" aria-hidden="true" />
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function OAuthConsentPage() {
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const { data: orgs, isPending: orgsPending } = authClient.useListOrganizations();
  const [selectedOrgId, setSelectedOrgId] = useState("");
  const [error, setError] = useState("");
  const [pendingAction, setPendingAction] = useState<"approve" | "deny" | null>(null);

  const search = typeof window !== "undefined" ? window.location.search : "";
  const oauthQuery = extractSignedOAuthQuery(search);
  const params =
    typeof window !== "undefined" ? new URLSearchParams(search) : null;
  const clientId = params?.get("client_id") ?? "Unknown MCP client";
  const scopeRaw = params?.get("scope")?.trim() ?? "";
  const scopes = scopeRaw.split(/\s+/).filter(Boolean);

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
    if (selectedOrgId || !orgs || orgs.length === 0) return;
    const preferred =
      orgs.find((o) => o.id === session?.session?.activeOrganizationId)?.id ??
      orgs[0]?.id ??
      "";
    if (preferred) setSelectedOrgId(preferred);
  }, [orgs, session?.session?.activeOrganizationId, selectedOrgId]);

  if (!oauthQuery) {
    const mcpSetupHref = activeOrg
      ? buildWorkspacePath(activeOrg.slug, "mcp")
      : "/";
    return (
      <AuthCard
        title="Connect your MCP client"
        description="Stepfield Remote MCP is strictly OAuth 2.1 authorized-only. Every connection must start from an MCP client so tokens are bound to your session and one workspace."
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-muted/50 p-3.5 text-xs/relaxed text-muted-foreground">
            <div className="flex items-center gap-2 font-medium text-foreground">
              <Lock className="size-3.5 text-status-ok" aria-hidden />
              <span>Guided OAuth 2.1 flow</span>
            </div>
            <ol className="mt-2 list-decimal space-y-1 pl-4">
              <li>Open your workspace MCP setup and copy the Remote MCP URL.</li>
              <li>Register it in Claude Code, Codex, or Cursor.</li>
              <li>Your client opens this consent screen automatically after Stepfield sign-in.</li>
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

  const chosenOrg =
    (orgs ?? []).find((o) => o.id === selectedOrgId) ?? activeOrg ?? null;
  const loading = sessionPending || orgsPending || !session?.user;

  async function decide(accept: boolean) {
    if (!oauthQuery) return;
    setError("");
    setPendingAction(accept ? "approve" : "deny");

    try {
      if (accept) {
        const targetOrgId = selectedOrgId || activeOrg?.id || "";
        if (!targetOrgId) {
          setPendingAction(null);
          setError("Select a workspace before approving MCP access.");
          return;
        }
        if (targetOrgId !== session?.session?.activeOrganizationId) {
          const activeRes = await authClient.organization.setActive({
            organizationId: targetOrgId,
          });
          if (activeRes.error) {
            setPendingAction(null);
            setError(
              activeRes.error.message ??
                "Could not switch active workspace for MCP consent.",
            );
            return;
          }
        }
      }

      const res = await authClient.$fetch<{ redirect?: boolean; url?: string }>(
        "/oauth2/consent",
        {
          method: "POST",
          body: {
            accept,
            scope: accept && scopeRaw ? scopeRaw : undefined,
            oauth_query: oauthQuery,
          },
        },
      );
      setPendingAction(null);
      if (res.error) {
        const msg = res.error.message ?? "Could not record consent decision.";
        setError(
          /invalid_signature|expired|missing oauth query/i.test(msg)
            ? `${msg} Restart authorization from your MCP client to generate a fresh link.`
            : msg,
        );
        return;
      }
      if (res.data?.url) {
        window.location.href = res.data.url;
      } else {
        window.location.href = "/";
      }
    } catch (err) {
      setPendingAction(null);
      setError(
        err instanceof Error ? err.message : "Could not record consent decision.",
      );
    }
  }

  return (
    <AuthCard
      title="Authorize Remote MCP client"
      description="Grant strictly read-only analytical access to a single Stepfield workspace. Stepfield never exposes write tools or environment secrets."
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ConsentStepProgress />
          <Badge variant="neutral" size="sm" radius="md">
            <ShieldCheck className="size-3 text-status-ok" aria-hidden />
            <span>Read-only</span>
          </Badge>
        </div>

        {loading ? (
          <div className="space-y-2.5">
            <Skeleton className="h-20 w-full rounded-xl" />
            <Skeleton className="h-28 w-full rounded-xl" />
          </div>
        ) : (orgs ?? []).length === 0 ? (
          <div className="rounded-xl border border-border bg-muted/40 p-4 text-center text-xs text-muted-foreground">
            <p>
              Create a workspace first so Stepfield can bind this MCP token to a single
              organization.
            </p>
            <Button asChild className="mt-3 w-full">
              <a href="/workspace-setup">Create workspace</a>
            </Button>
          </div>
        ) : (
          <>
            <div className="rounded-xl border border-border bg-muted/60 p-3.5 text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Client</span>
                <span className="truncate font-mono text-foreground" title={clientId}>
                  {clientId}
                </span>
              </div>

              <div className="mt-2.5 flex items-center justify-between gap-3 border-t border-border/70 pt-2.5">
                <span className="shrink-0 text-muted-foreground">Workspace</span>
                {(orgs ?? []).length > 1 ? (
                  <div className="w-48 max-w-full">
                    <Select
                      value={selectedOrgId || chosenOrg?.id || ""}
                      onValueChange={setSelectedOrgId}
                    >
                      <SelectTrigger size="xs" aria-label="Workspace for MCP access">
                        <SelectValue placeholder="Choose workspace" />
                      </SelectTrigger>
                      <SelectContent>
                        {(orgs ?? []).map((org) => (
                          <SelectItem key={org.id} value={org.id}>
                            {org.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : (
                  <span className="truncate font-medium text-foreground">
                    {chosenOrg?.name ?? "Workspace"}
                  </span>
                )}
              </div>

              {session?.user?.email ? (
                <div className="mt-2.5 flex items-center justify-between gap-3 border-t border-border/70 pt-2.5">
                  <span className="text-muted-foreground">Signed in as</span>
                  <span className="truncate font-mono text-foreground/90">
                    {session.user.email}
                  </span>
                </div>
              ) : null}
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-foreground">
                Requested read-only permissions
              </p>
              <ul className="divide-y divide-border rounded-xl border border-border bg-muted/40">
                {scopes.length === 0 ? (
                  <li className="px-3.5 py-2.5 text-xs text-muted-foreground">
                    Default strictly read-only workspace scopes.
                  </li>
                ) : (
                  scopes.map((scope) => (
                    <li key={scope} className="flex items-start gap-2.5 px-3.5 py-2.5 text-xs">
                      <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-status-ok" />
                      <div>
                        <span className="font-mono font-medium text-foreground">{scope}</span>
                        <p className="text-muted-foreground">
                          {MCP_SCOPE_DESCRIPTIONS[scope as StepfieldMcpScope] ??
                            "Read-only Stepfield MCP scope"}
                        </p>
                      </div>
                    </li>
                  ))
                )}
              </ul>
            </div>

            {error ? (
              <p
                role="alert"
                className="rounded-lg border border-status-alert/35 bg-accent-soft px-3 py-2 text-xs leading-relaxed text-accent-ink"
              >
                {error}
              </p>
            ) : null}

            <div className="grid grid-cols-2 gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                disabled={pendingAction !== null}
                onClick={() => void decide(false)}
              >
                {pendingAction === "deny" ? "Denying…" : "Deny"}
              </Button>
              <Button
                type="button"
                disabled={pendingAction !== null || !chosenOrg}
                onClick={() => void decide(true)}
              >
                {pendingAction === "approve" ? "Authorizing…" : "Approve"}
              </Button>
            </div>
          </>
        )}
      </div>
    </AuthCard>
  );
}
