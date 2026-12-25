import { MCP_SCOPE_DESCRIPTIONS, type StepfieldMcpScope } from "@stepfield/auth/mcp";
import { createFileRoute } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { AuthCard } from "~/components/auth-card";
import { primaryButtonClass, secondaryButtonClass } from "~/components/ui";
import { authClient } from "~/lib/auth-client";

export const Route = createFileRoute("/oauth/consent")({
  component: OAuthConsentPage,
});

function OAuthConsentPage() {
  const { data: session } = authClient.useSession();
  const { data: orgs } = authClient.useListOrganizations();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  const params =
    typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const clientId = params?.get("client_id") ?? "Unknown MCP client";
  const scopeRaw = params?.get("scope") ?? "";
  const scopes = scopeRaw.split(/\s+/).filter(Boolean);
  const activeOrg = (orgs ?? []).find(
    (o) => o.id === session?.session?.activeOrganizationId,
  );

  async function decide(accept: boolean) {
    setError("");
    setPending(true);
    const res = await authClient.$fetch<{ redirect?: boolean; url?: string }>(
      "/oauth2/consent",
      {
        method: "POST",
        body: {
          accept,
          scope: accept ? scopeRaw : undefined,
        },
      },
    );
    setPending(false);
    if (res.error) {
      setError(res.error.message ?? "Could not record consent decision.");
      return;
    }
    if (res.data?.url) {
      window.location.href = res.data.url;
    } else {
      window.location.href = "/";
    }
  }

  return (
    <AuthCard
      title="Authorize Remote MCP client"
      description="Grant strictly read-only analytical access to a single Stepfield workspace. Stepfield never exposes write tools or environment secrets."
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-border bg-muted/60 p-3.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Client</span>
            <span className="truncate font-mono text-foreground">{clientId}</span>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-border/70 pt-2">
            <span className="text-muted-foreground">Workspace</span>
            <span className="font-medium text-foreground">
              {activeOrg?.name ?? session?.session?.activeOrganizationId ?? "Not selected"}
            </span>
          </div>
        </div>

        <div>
          <p className="mb-2 text-xs font-medium text-foreground">Requested permissions</p>
          <ul className="divide-y divide-border rounded-xl border border-border bg-muted/40">
            {scopes.length === 0 ? (
              <li className="px-3.5 py-2.5 text-xs text-muted-foreground">
                No explicit scopes requested.
              </li>
            ) : (
              scopes.map((scope) => (
                <li key={scope} className="flex items-start gap-2.5 px-3.5 py-2.5 text-xs">
                  <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-status-ok" />
                  <div>
                    <span className="font-mono font-medium text-foreground">{scope}</span>
                    <p className="text-muted-foreground">
                      {MCP_SCOPE_DESCRIPTIONS[scope as StepfieldMcpScope] ??
                        "Custom Stepfield scope"}
                    </p>
                  </div>
                </li>
              ))
            )}
          </ul>
        </div>

        {error ? (
          <p role="alert" className="rounded-lg border border-status-alert/35 bg-accent-soft px-3 py-2 text-xs text-accent-ink">
            {error}
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            disabled={pending}
            onClick={() => void decide(false)}
            className={secondaryButtonClass}
          >
            Deny
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => void decide(true)}
            className={primaryButtonClass}
          >
            {pending ? "Saving…" : "Approve"}
          </button>
        </div>
      </div>
    </AuthCard>
  );
}
