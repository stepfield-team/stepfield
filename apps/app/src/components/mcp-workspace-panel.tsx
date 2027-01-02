import type { McpScope, McpToolGroup, McpToolStatus } from "@stepfield/contracts";
import { Badge, Button, Card, SegmentedTabs, toast } from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  BookOpen,
  Check,
  Copy,
  Database,
  ExternalLink,
  Lock,
  Pause,
  Play,
  ShieldCheck,
  Terminal,
  Wrench,
} from "lucide-react";
import { useMemo, useState } from "react";
import { BrandMark } from "~/components/provider-marks";
import { McpWorkspaceSkeleton } from "~/components/section-skeletons";
import { EmptyState, StatusPill, formatRelative } from "~/components/ui";
import { api } from "~/lib/api";
import { CONSOLE_CONFIG } from "~/lib/config";
import { MCP_CONNECTORS, type McpAgentId } from "~/lib/mcp-connectors";

type ToolAvailabilityFilter = "all" | "available" | "restricted";

const GROUP_META: ReadonlyArray<{ id: McpToolGroup; label: string; description: string }> = [
  {
    id: "topology",
    label: "Topology, releases & incidents",
    description: "Projects, service dependency graph, commit-grouped releases, diffs, GitHub commit inspection, and incident correlation.",
  },
  {
    id: "metrics",
    label: "Metrics, APM & health",
    description: "HTTP route latency, VictoriaMetrics time-series, single-service deep dives, DB/cache/probe health, and Cloudflare edge telemetry.",
  },
  {
    id: "telemetry",
    label: "Logs & traces",
    description: "ClickHouse-backed redacted logs, trace waterfalls, error clusters, and parameterized telemetry search.",
  },
  {
    id: "spend",
    label: "Spend & quotas",
    description: "Cross-provider infrastructure billing snapshots, plan tiers, and overage meters.",
  },
];

function toolStatusBadge(tool: McpToolStatus) {
  if (tool.status === "available") {
    return <StatusPill status="active" label="Available" />;
  }
  if (tool.status === "paused") {
    return <StatusPill status="warning" label="Paused" />;
  }
  if (tool.status === "scope_disabled") {
    return (
      <Badge variant="neutral" size="sm" radius="md">
        Scope off
      </Badge>
    );
  }
  return (
    <Badge variant="outline" size="sm" radius="md">
      Needs telemetry
    </Badge>
  );
}

export function McpWorkspacePanel({
  orgId,
  showClientTabs = true,
  initialClient = "claude",
}: {
  orgId?: string;
  showClientTabs?: boolean;
  initialClient?: McpAgentId;
}) {
  const queryClient = useQueryClient();
  const [selectedClient, setSelectedClient] = useState<McpAgentId>(initialClient);
  const [toolFilter, setToolFilter] = useState<ToolAvailabilityFilter>("all");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: ["mcp-overview", orgId],
    queryFn: () => api.getMcpOverview(orgId),
    enabled: Boolean(orgId),
  });

  const updatePolicy = useMutation({
    mutationFn: (args: {
      id: string;
      allowReadTools?: boolean;
      allowedScopes?: McpScope[];
    }) =>
      api.updatePolicy(
        args.id,
        {
          ...(args.allowReadTools !== undefined
            ? { allowReadTools: args.allowReadTools }
            : {}),
          ...(args.allowedScopes !== undefined
            ? { allowedScopes: args.allowedScopes }
            : {}),
        },
        orgId,
      ),
    onSuccess: () => {
      toast.success("MCP policy updated");
      void queryClient.invalidateQueries({ queryKey: ["mcp-overview", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["policies", orgId] });
    },
    onError: (err) => {
      toast.error("Could not update MCP policy", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const overview = overviewQuery.data;
  const endpointUrl = overview?.endpoint || CONSOLE_CONFIG.mcpUrl;
  const activeConnector =
    MCP_CONNECTORS.find((item) => item.id === selectedClient) ?? MCP_CONNECTORS[0];

  const clientSnippet = useMemo(() => {
    if (!activeConnector) return "";
    if (activeConnector.id === "claude") {
      return `claude mcp add --transport http stepfield ${endpointUrl}`;
    }
    if (activeConnector.id === "codex") {
      return `[mcp_servers.stepfield]\nurl = "${endpointUrl}"`;
    }
    return JSON.stringify(
      {
        mcpServers: {
          stepfield: {
            type: "http",
            url: endpointUrl,
          },
        },
      },
      null,
      2,
    );
  }, [activeConnector, endpointUrl]);

  const filteredTools = useMemo(() => {
    const all = overview?.tools ?? [];
    if (toolFilter === "available") return all.filter((t) => t.available);
    if (toolFilter === "restricted") return all.filter((t) => !t.available);
    return all;
  }, [overview?.tools, toolFilter]);

  async function copyValue(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success("Copied to clipboard");
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600);
    } catch {
      toast.error("Copy failed — select and copy manually.");
    }
  }

  function handleToggleScope(scope: McpScope, currentlyEnabled: boolean) {
    const policy = overview?.policy;
    if (!policy || !overview?.canEditPolicies) return;

    const existingScopes =
      policy.allowedScopes.length > 0
        ? (policy.allowedScopes.filter(
            (s): s is McpScope =>
              s === "releases:read" || s === "logs:read" || s === "spend:read",
          ))
        : (["releases:read", "logs:read", "spend:read"] as McpScope[]);

    const nextSet = new Set<McpScope>(existingScopes);
    if (currentlyEnabled && policy.allowReadTools) {
      nextSet.delete(scope);
    } else {
      nextSet.add(scope);
    }

    const nextScopes = Array.from(nextSet);
    // Avoid sending an empty `allowedScopes` array with `allowReadTools: true`,
    // since empty policy scopes are treated as unrestricted server-side.
    if (nextScopes.length === 0) {
      updatePolicy.mutate({
        id: policy.id,
        allowReadTools: false,
        allowedScopes: ["releases:read", "logs:read", "spend:read"],
      });
      return;
    }

    updatePolicy.mutate({
      id: policy.id,
      allowReadTools: true,
      allowedScopes: nextScopes,
    });
  }

  if (overviewQuery.isLoading) {
    return <McpWorkspaceSkeleton />;
  }

  if (overviewQuery.isError || !overview) {
    return (
      <EmptyState
        title="Could not load MCP overview"
        description={
          overviewQuery.error instanceof Error
            ? overviewQuery.error.message
            : "Please refresh and try again."
        }
        action={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void overviewQuery.refetch()}
          >
            Retry
          </Button>
        }
      />
    );
  }

  const policy = overview.policy;
  const toolsPaused = policy ? !policy.allowReadTools : false;

  return (
    <div className="space-y-5">
      {/* Authorization & Endpoint Status */}
      <Card padding="default" className="border-sf-line bg-sf-panel">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[14px] font-semibold text-foreground">
                Authorization & access
              </h2>
              <StatusPill
                status={toolsPaused ? "warning" : "active"}
                label={toolsPaused ? "Paused" : "Read-only enforced"}
              />
              <Badge variant="neutral" size="sm" radius="md">
                {overview.authMethod}
              </Badge>
              <Badge variant="outline" size="sm" radius="md">
                {overview.summary.availableTools}/{overview.summary.totalTools} tools ready
              </Badge>
              {overview.serverVersion ? (
                <Badge variant="outline" size="sm" radius="md">
                  v{overview.serverVersion}
                </Badge>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <code className="max-w-full truncate rounded-md border border-sf-line bg-sf-inset px-2.5 py-1 font-mono text-xs text-accent-ink">
                {endpointUrl}
              </code>
              <Button
                variant="secondary"
                size="xs"
                onClick={() => void copyValue("endpoint", endpointUrl)}
              >
                {copiedKey === "endpoint" ? (
                  <Check className="size-3.5 text-status-ok" aria-hidden />
                ) : (
                  <Copy className="size-3.5" aria-hidden />
                )}
                {copiedKey === "endpoint" ? "Copied" : "Copy URL"}
              </Button>
            </div>
          </div>

          {policy ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {!overview.canEditPolicies ? (
                <Badge variant="neutral" size="sm" radius="md">
                  <Lock className="size-3 shrink-0" aria-hidden />
                  <span>Team plan to edit</span>
                </Badge>
              ) : null}
              <Button
                variant="secondary"
                size="sm"
                disabled={!overview.canEditPolicies || updatePolicy.isPending}
                onClick={() =>
                  updatePolicy.mutate({
                    id: policy.id,
                    allowReadTools: !policy.allowReadTools,
                  })
                }
              >
                {policy.allowReadTools ? (
                  <>
                    <Pause className="size-3.5" aria-hidden />
                    Pause read tools
                  </>
                ) : (
                  <>
                    <Play className="size-3.5" aria-hidden />
                    Resume read tools
                  </>
                )}
              </Button>
            </div>
          ) : null}
        </div>

        {/* Scope Authorization Grid */}
        <div className="mt-4 grid gap-2.5 border-t border-sf-line pt-4 md:grid-cols-3">
          {overview.scopes.map((item) => (
            <div
              key={item.scope}
              className="flex flex-col justify-between gap-3 rounded-lg border border-sf-line bg-sf-inset/45 p-3.5"
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-medium text-foreground">
                    {item.scope}
                  </span>
                  <StatusPill
                    status={item.enabled ? "active" : "neutral"}
                    label={item.enabled ? "Allowed" : "Off"}
                  />
                </div>
                <p className="text-xs font-medium text-foreground/85">{item.label}</p>
                <p className="text-xs/relaxed text-muted-foreground">{item.description}</p>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-sf-line/70 pt-2.5 text-xs">
                <span className="font-mono tabular-nums text-muted-foreground">
                  {item.toolCount} {item.toolCount === 1 ? "tool" : "tools"}
                </span>
                {policy && overview.canEditPolicies ? (
                  <Button
                    variant="secondary"
                    size="xs"
                    disabled={updatePolicy.isPending}
                    onClick={() => handleToggleScope(item.scope, item.enabled)}
                  >
                    {item.enabled ? "Disable" : "Allow"}
                  </Button>
                ) : (
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <ShieldCheck className="size-3.5" aria-hidden />
                    Default policy
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Client Setup Tabs */}
      {showClientTabs && activeConnector ? (
        <Card padding="default" className="border-sf-line bg-sf-panel">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="text-[14px] font-semibold text-foreground">Connect a client</h2>
              <p className="text-xs text-muted-foreground">
                {overview.transport} with browser-based OAuth 2.1 consent scoped to this workspace.
              </p>
            </div>

            <SegmentedTabs
              ariaLabel="Choose MCP client"
              size="sm"
              value={selectedClient}
              onValueChange={setSelectedClient}
              items={MCP_CONNECTORS.map((item) => ({
                id: item.id,
                label: item.name,
              }))}
            />
          </div>

          <div className="mt-4 space-y-3 border-t border-sf-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-sf-line-strong bg-sf-elevated text-foreground">
                  <BrandMark id={activeConnector.id} className="size-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-foreground">
                    {activeConnector.name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {activeConnector.snippetLabel}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button asChild variant="ghost" size="xs">
                  <a
                    href={activeConnector.docsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span>Docs</span>
                    <ExternalLink className="size-3" aria-hidden />
                  </a>
                </Button>
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => void copyValue(`client-${activeConnector.id}`, clientSnippet)}
                >
                  {copiedKey === `client-${activeConnector.id}` ? (
                    <Check className="size-3.5 text-status-ok" aria-hidden />
                  ) : (
                    <Copy className="size-3.5" aria-hidden />
                  )}
                  {copiedKey === `client-${activeConnector.id}` ? "Copied" : "Copy snippet"}
                </Button>
              </div>
            </div>

            <pre className="overflow-x-auto rounded-lg border border-sf-line bg-sf-inset p-3.5 font-mono text-xs text-foreground">
              {clientSnippet}
            </pre>

            <ol className="list-decimal space-y-1 pl-5 text-xs/relaxed text-muted-foreground">
              {activeConnector.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>

            <div className="grid gap-2 border-t border-sf-line pt-3.5 sm:grid-cols-3">
              {[
                {
                  step: "1",
                  title: "Authorized-only endpoint",
                  body: "Unauthenticated calls to /mcp return an OAuth 2.1 challenge pointing to auth.stepfield.dev.",
                },
                {
                  step: "2",
                  title: "Guided browser sign-in",
                  body: "Your client opens Stepfield automatically so you sign in and confirm this workspace.",
                },
                {
                  step: "3",
                  title: "Read-only scoped token",
                  body: "Tokens carry your org scope and approved read scopes, and can be paused here anytime.",
                },
              ].map((item) => (
                <div
                  key={item.step}
                  className="rounded-lg border border-sf-line bg-sf-inset/40 p-3 text-xs"
                >
                  <div className="flex items-center gap-2 font-medium text-foreground">
                    <span className="inline-flex size-4.5 shrink-0 items-center justify-center rounded-full border border-sf-line-strong bg-sf-elevated font-mono text-xs text-foreground">
                      {item.step}
                    </span>
                    <span>{item.title}</span>
                  </div>
                  <p className="mt-1.5 leading-relaxed text-muted-foreground">
                    {item.body}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </Card>
      ) : null}

      {/* Tools Availability Matrix */}
      <section className="space-y-3" aria-labelledby="mcp-tools-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Wrench className="size-4 text-muted-foreground" aria-hidden />
            <h2
              id="mcp-tools-heading"
              className="text-[14px] font-semibold text-foreground"
            >
              Tools availability
            </h2>
            {!overview.clickhouseConfigured ? (
              <Badge variant="outline" size="sm" radius="md">
                ClickHouse offline
              </Badge>
            ) : null}
          </div>

          <SegmentedTabs
            ariaLabel="Filter MCP tools by availability"
            size="sm"
            value={toolFilter}
            onValueChange={setToolFilter}
            items={[
              { id: "all", label: "All", count: overview.summary.totalTools },
              { id: "available", label: "Available", count: overview.summary.availableTools },
              { id: "restricted", label: "Restricted", count: overview.summary.restrictedTools },
            ]}
          />
        </div>

        {filteredTools.length === 0 ? (
          <EmptyState
            title="No tools match this filter"
            description="Switch back to All to inspect every registered read-only MCP tool."
          />
        ) : (
          <div className="space-y-4">
            {GROUP_META.map((group) => {
              const items = filteredTools.filter((t) => t.group === group.id);
              if (items.length === 0) return null;
              return (
                <div key={group.id} className="space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 px-0.5">
                    <h3 className="text-[13px] font-medium text-foreground">
                      {group.label}
                    </h3>
                    <p className="text-xs text-muted-foreground">{group.description}</p>
                  </div>

                  <div className="grid gap-2.5 md:grid-cols-2">
                    {items.map((tool) => (
                      <Card
                        key={tool.name}
                        padding="none"
                        className="flex flex-col justify-between border-sf-line bg-sf-panel transition-colors hover:border-sf-line-strong"
                      >
                        <div className="space-y-2 p-4">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <code className="text-xs font-medium text-foreground">
                              {tool.name}
                            </code>
                            {toolStatusBadge(tool)}
                          </div>
                          <p className="text-xs/relaxed text-muted-foreground">
                            {tool.description}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-sf-line bg-sf-inset/35 px-4 py-2 text-xs">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {tool.requiredScopes.map((scope) => (
                              <span
                                key={scope}
                                className={`rounded-md border px-1.5 py-0.5 font-mono text-xs ${
                                  tool.missingScopes.includes(scope)
                                    ? "border-status-alert/35 bg-status-alert/10 text-status-alert"
                                    : "border-sf-line-strong bg-sf-control text-muted-foreground"
                                }`}
                              >
                                {scope}
                              </span>
                            ))}
                            {tool.requiresClickHouse ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-sf-line bg-sf-control px-1.5 py-0.5 text-xs text-muted-foreground">
                                <Terminal className="size-3 shrink-0" aria-hidden />
                                ClickHouse
                              </span>
                            ) : null}
                          </div>

                          {tool.blockedReason ? (
                            <span className="max-w-full truncate text-muted-foreground" title={tool.blockedReason}>
                              {tool.blockedReason}
                            </span>
                          ) : (
                            <span className="text-status-ok">Read-only</span>
                          )}
                        </div>
                      </Card>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Built-in SRE Prompts & Live Resources */}
      {(overview.prompts && overview.prompts.length > 0) ||
      (overview.resources && overview.resources.length > 0) ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {overview.prompts && overview.prompts.length > 0 ? (
            <section className="space-y-2.5" aria-labelledby="mcp-prompts-heading">
              <div className="flex items-center gap-2">
                <BookOpen className="size-4 text-muted-foreground" aria-hidden />
                <h2
                  id="mcp-prompts-heading"
                  className="text-[14px] font-semibold text-foreground"
                >
                  SRE playbooks
                </h2>
                <Badge variant="outline" size="sm" radius="md">
                  {overview.prompts.length} prompts
                </Badge>
              </div>
              <div className="space-y-2">
                {overview.prompts.map((prompt) => (
                  <Card
                    key={prompt.name}
                    padding="compact"
                    className="space-y-1 border-sf-line bg-sf-panel"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-foreground">
                        {prompt.title}
                      </span>
                      <code className="rounded-md border border-sf-line bg-sf-inset px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                        /{prompt.name}
                      </code>
                    </div>
                    <p className="text-xs/relaxed text-muted-foreground">
                      {prompt.description}
                    </p>
                  </Card>
                ))}
              </div>
            </section>
          ) : null}

          {overview.resources && overview.resources.length > 0 ? (
            <section className="space-y-2.5" aria-labelledby="mcp-resources-heading">
              <div className="flex items-center gap-2">
                <Database className="size-4 text-muted-foreground" aria-hidden />
                <h2
                  id="mcp-resources-heading"
                  className="text-[14px] font-semibold text-foreground"
                >
                  Live context resources
                </h2>
                <Badge variant="outline" size="sm" radius="md">
                  {overview.resources.length} URIs
                </Badge>
              </div>
              <div className="space-y-2">
                {overview.resources.map((res) => (
                  <Card
                    key={res.uri}
                    padding="compact"
                    className="space-y-1.5 border-sf-line bg-sf-panel"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-foreground">
                        {res.title}
                      </span>
                      <Badge variant="neutral" size="sm" radius="md">
                        {res.mimeType}
                      </Badge>
                    </div>
                    <code className="block truncate font-mono text-xs text-accent-ink">
                      {res.uri}
                    </code>
                    <p className="text-xs/relaxed text-muted-foreground">
                      {res.description}
                    </p>
                  </Card>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {/* Recent Agent Activity */}
      <section className="space-y-2.5" aria-labelledby="mcp-activity-heading">
        <div className="flex items-center gap-2">
          <Activity className="size-4 text-muted-foreground" aria-hidden />
          <h2
            id="mcp-activity-heading"
            className="text-[14px] font-semibold text-foreground"
          >
            Recent agent activity
          </h2>
        </div>

        {overview.recentActivity.length === 0 ? (
          <EmptyState
            title="No MCP tool calls yet"
            description="Once Claude Code, OpenAI Codex, or Cursor authorizes via OAuth 2.1 and runs a tool, each invocation is recorded here."
          />
        ) : (
          <div className="space-y-2">
            {overview.recentActivity.map((item) => (
              <Card
                key={item.id}
                padding="compact"
                className="flex flex-wrap items-center justify-between gap-3 border-sf-line bg-sf-panel"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="text-xs font-medium text-foreground">
                      {item.action}
                    </code>
                    <Badge variant="neutral" size="sm" radius="md">
                      {item.clientId}
                    </Badge>
                  </div>
                  {item.scopes.length > 0 ? (
                    <p className="font-mono text-xs text-muted-foreground">
                      Scopes: {item.scopes.join(", ")}
                    </p>
                  ) : null}
                </div>
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {formatRelative(item.createdAt)}
                </span>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
