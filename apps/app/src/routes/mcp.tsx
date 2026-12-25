import { Button, Card } from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import Check from "reicon-react/icons/Check";
import Copy from "reicon-react/icons/Copy";
import { CardListSkeleton } from "~/components/section-skeletons";
import { EmptyState, StatusPill } from "~/components/ui";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { CONSOLE_CONFIG } from "~/lib/config";

export const Route = createFileRoute("/mcp")({
  component: McpPage,
});

export function McpPage() {
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);

  const policies = useQuery({
    queryKey: ["policies", orgId],
    queryFn: () => api.listPolicies(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const toggleReadTools = useMutation({
    mutationFn: (args: { id: string; allowReadTools: boolean }) =>
      api.updatePolicy(args.id, { allowReadTools: args.allowReadTools }, orgId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["policies"] }),
  });

  const claudeConfig = JSON.stringify(
    {
      mcpServers: {
        stepfield: {
          type: "http",
          url: CONSOLE_CONFIG.mcpUrl,
        },
      },
    },
    null,
    2,
  );

  async function copyConfig() {
    await navigator.clipboard.writeText(claudeConfig);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
          Remote MCP & Policies
        </h1>
        <Button variant="secondary" size="sm" onClick={() => void copyConfig()}>
          {copied ? (
            <Check size={14} className="text-status-ok" aria-hidden />
          ) : (
            <Copy size={14} aria-hidden />
          )}
          {copied ? "Copied" : "Copy config"}
        </Button>
      </div>

      <p className="max-w-[78ch] text-[13px]/relaxed text-muted-foreground">
        Connect Claude Code, OpenAI Codex, or Cursor over OAuth 2.1 + CIMD. Mutating tools
        can only submit proposals to your Approval Queue.
      </p>

      <Card padding="default" className="rounded-xl border-sf-line bg-sf-panel">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[13px] font-medium text-foreground">Endpoint</h2>
            <p className="mt-1 font-mono text-xs text-accent-ink">
              {CONSOLE_CONFIG.mcpUrl}
            </p>
          </div>
        </div>

        <pre className="mt-3.5 overflow-x-auto rounded-lg border border-sf-line bg-sf-inset p-3.5 font-mono text-xs text-foreground">
          {claudeConfig}
        </pre>
      </Card>

      <section>
        <h2 className="mb-2.5 text-[13px] font-medium text-foreground/90">
          Workspace agent policies
        </h2>
        {policies.isLoading ? (
          <CardListSkeleton rows={2} />
        ) : (policies.data?.items ?? []).length === 0 ? (
          <EmptyState
            title="No agent policy found"
            description="Every newly created workspace automatically seeds a read-first agent policy."
          />
        ) : (
          <div className="divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
            {(policies.data?.items ?? []).map((policy) => (
              <div
                key={policy.id}
                className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-medium text-foreground">
                      {policy.name}
                    </span>
                    {policy.isDefault ? <StatusPill status="active" label="default" /> : null}
                  </div>
                  <p className="mt-1 font-mono text-xs text-muted-foreground">
                    Scopes: {policy.allowedScopes.join(", ") || "none"}
                  </p>
                </div>
                <div className="flex items-center gap-3 text-xs">
                  <span className="text-muted-foreground">
                    Mutations require approval:{" "}
                    {policy.requireApprovalForMutations ? "On" : "Off"}
                  </span>
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() =>
                      toggleReadTools.mutate({
                        id: policy.id,
                        allowReadTools: !policy.allowReadTools,
                      })
                    }
                  >
                    Read tools: {policy.allowReadTools ? "Enabled" : "Paused"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
