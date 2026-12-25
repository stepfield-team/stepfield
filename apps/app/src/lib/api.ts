import type {
  AgentPolicy,
  ApprovalRequest,
  AuditEvent,
  BillingSummary,
  ConnectionSummary,
  ConnectionUpsertResult,
  CreateApprovalRequestInput,
  CreateConnectionInput,
  CreateProjectInput,
  DecideApprovalInput,
  Deployment,
  GitHubInstallOption,
  Incident,
  LogEntry,
  OAuthAttempt,
  OverviewSummary,
  Project,
  Service,
  SpendSnapshot,
  TopologyResponse,
  UpdateAgentPolicyInput,
  UpdateProjectInput,
} from "@stepfield/contracts";
import type { ProviderCatalogEntry } from "@stepfield/connectors/catalog";
import type { GitHubRepoSummary, GitHubStackDetection } from "@stepfield/connectors/github";
import { CONSOLE_CONFIG } from "./config";

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly meta?: { plan?: string; used?: number; limit?: number | null },
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  organizationId?: string,
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (organizationId) {
    headers.set("x-organization-id", organizationId);
  }

  const res = await fetch(`${CONSOLE_CONFIG.apiUrl}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as
      | {
          error?:
            | {
                code?: string;
                message?: string;
                plan?: string;
                used?: number;
                limit?: number | null;
              }
            | string;
        }
      | null;
    const obj = typeof body?.error === "object" && body.error ? body.error : null;
    const errCode = obj?.code ?? (typeof body?.error === "string" ? body.error : "request_failed");
    const errMessage = obj?.message ?? `API request failed (${res.status})`;
    throw new ApiClientError(
      res.status,
      errCode,
      errMessage,
      obj
        ? { plan: obj.plan, used: obj.used, limit: obj.limit }
        : undefined,
    );
  }

  return (await res.json()) as T;
}

function withProject(path: string, projectId?: string | null, extra?: Record<string, string | number>) {
  const params = new URLSearchParams();
  if (projectId) params.set("projectId", projectId);
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      params.set(k, String(v));
    }
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

export const api = {
  getBilling: (orgId?: string) =>
    apiRequest<BillingSummary>("/api/v1/billing", {}, orgId),

  getOverview: (orgId?: string, projectId?: string | null) =>
    apiRequest<OverviewSummary>(withProject("/api/v1/overview", projectId), {}, orgId),

  listProjects: (orgId?: string) =>
    apiRequest<{ items: Project[] }>("/api/v1/projects", {}, orgId),
  getProject: (idOrSlug: string, orgId?: string) =>
    apiRequest<Project>(`/api/v1/projects/${encodeURIComponent(idOrSlug)}`, {}, orgId),
  createProject: (input: CreateProjectInput, orgId?: string) =>
    apiRequest<Project>(
      "/api/v1/projects",
      { method: "POST", body: JSON.stringify(input) },
      orgId,
    ),
  updateProject: (id: string, input: UpdateProjectInput, orgId?: string) =>
    apiRequest<Project>(
      `/api/v1/projects/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(input) },
      orgId,
    ),
  deleteProject: (id: string, orgId?: string) =>
    apiRequest<{ ok: boolean; id: string }>(
      `/api/v1/projects/${encodeURIComponent(id)}`,
      { method: "DELETE" },
      orgId,
    ),

  getCatalog: (orgId?: string) =>
    apiRequest<{ items: ProviderCatalogEntry[] }>(
      "/api/v1/connections/catalog",
      {},
      orgId,
    ),
  getOAuthStatus: (orgId?: string) =>
    apiRequest<{ configured: Record<string, boolean>; redirectBase?: string }>(
      "/api/v1/connections/oauth-status",
      {},
      orgId,
    ),
  startOAuthConnection: (
    provider: string,
    options: {
      profile?: "monitor" | "deploy";
      returnTo?: "connections" | "projects";
      mode?: "popup" | "redirect";
      intent?: "default" | "install";
      regionUrl?: string;
      replaceConnectionId?: string;
    },
    orgId?: string,
  ) => {
    const params = new URLSearchParams();
    if (options.profile) params.set("profile", options.profile);
    if (options.returnTo) params.set("returnTo", options.returnTo);
    if (options.mode) params.set("mode", options.mode);
    if (options.intent) params.set("intent", options.intent);
    if (options.regionUrl) params.set("regionUrl", options.regionUrl);
    if (options.replaceConnectionId) {
      params.set("replaceConnectionId", options.replaceConnectionId);
    }
    return apiRequest<{ authorizeUrl: string; provider: string; attemptId: string }>(
      `/api/v1/connections/oauth/${encodeURIComponent(provider)}/start?${params.toString()}`,
      {},
      orgId,
    );
  },
  getGitHubSelection: (token: string) =>
    apiRequest<{ provider: "github"; attemptId: string; options: GitHubInstallOption[] }>(
      `/api/v1/connections/oauth/github/select?token=${encodeURIComponent(token)}`,
    ),
  submitGitHubSelection: (
    payload: { token: string; installationId?: string; action?: "install_new" },
  ) =>
    apiRequest<{ redirectUrl: string }>("/api/v1/connections/oauth/github/select", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getOAuthAttempt: (attemptId: string, orgId?: string) =>
    apiRequest<OAuthAttempt>(
      `/api/v1/connections/oauth/attempts/${encodeURIComponent(attemptId)}`,
      {},
      orgId,
    ),
  listGitHubRepos: (orgId?: string) =>
    apiRequest<{ items: GitHubRepoSummary[] }>(
      "/api/v1/connections/github/repos",
      {},
      orgId,
    ),
  detectGitHubRepoStack: (owner: string, repo: string, branch?: string, orgId?: string) =>
    apiRequest<GitHubStackDetection>(
      `/api/v1/connections/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/detect${branch ? `?branch=${encodeURIComponent(branch)}` : ""}`,
      {},
      orgId,
    ),
  listConnections: (orgId?: string) =>
    apiRequest<{ items: ConnectionSummary[] }>("/api/v1/connections", {}, orgId),
  createConnection: (input: CreateConnectionInput, orgId?: string) =>
    apiRequest<ConnectionUpsertResult>(
      "/api/v1/connections",
      { method: "POST", body: JSON.stringify(input) },
      orgId,
    ),
  syncConnection: (id: string, orgId?: string) =>
    apiRequest<{ servicesSynced: number; deploymentsSynced: number; status: string; message?: string }>(
      `/api/v1/connections/${encodeURIComponent(id)}/sync`,
      { method: "POST" },
      orgId,
    ),
  deleteConnection: (id: string, orgId?: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/v1/connections/${encodeURIComponent(id)}`,
      { method: "DELETE" },
      orgId,
    ),

  listServices: (orgId?: string, projectId?: string | null) =>
    apiRequest<{ items: Service[] }>(withProject("/api/v1/services", projectId), {}, orgId),
  assignServiceProject: (serviceId: string, projectId: string | null, orgId?: string) =>
    apiRequest<Service>(
      `/api/v1/services/${encodeURIComponent(serviceId)}`,
      { method: "PATCH", body: JSON.stringify({ projectId }) },
      orgId,
    ),

  getTopology: (orgId?: string, projectId?: string | null) =>
    apiRequest<TopologyResponse>(withProject("/api/v1/topology", projectId), {}, orgId),
  listDeployments: (orgId?: string, projectId?: string | null) =>
    apiRequest<{ items: Deployment[] }>(
      withProject("/api/v1/deployments", projectId, { limit: 100 }),
      {},
      orgId,
    ),
  listIncidents: (orgId?: string, projectId?: string | null) =>
    apiRequest<{ items: Incident[] }>(withProject("/api/v1/incidents", projectId), {}, orgId),
  updateIncident: (
    id: string,
    input: { status: "open" | "investigating" | "resolved"; summary?: string },
    orgId?: string,
  ) =>
    apiRequest<Incident>(
      `/api/v1/incidents/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(input) },
      orgId,
    ),
  listLogs: (orgId?: string, projectId?: string | null) =>
    apiRequest<{ items: LogEntry[] }>(
      withProject("/api/v1/logs", projectId, { limit: 100 }),
      {},
      orgId,
    ),
  listSpend: (orgId?: string) =>
    apiRequest<{ items: SpendSnapshot[] }>("/api/v1/spend", {}, orgId),

  listPolicies: (orgId?: string) =>
    apiRequest<{ items: AgentPolicy[] }>("/api/v1/policies", {}, orgId),
  updatePolicy: (id: string, input: UpdateAgentPolicyInput, orgId?: string) =>
    apiRequest<AgentPolicy>(
      `/api/v1/policies/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(input) },
      orgId,
    ),

  listApprovals: (orgId?: string, status?: string, projectId?: string | null) =>
    apiRequest<{ items: ApprovalRequest[] }>(
      withProject("/api/v1/approvals", projectId, status ? { status } : undefined),
      {},
      orgId,
    ),
  createApproval: (input: CreateApprovalRequestInput, orgId?: string) =>
    apiRequest<ApprovalRequest>(
      "/api/v1/approvals",
      { method: "POST", body: JSON.stringify(input) },
      orgId,
    ),
  decideApproval: (id: string, input: DecideApprovalInput, orgId?: string) =>
    apiRequest<{ approval: ApprovalRequest; execution: { ok: boolean; summary: string } | null }>(
      `/api/v1/approvals/${encodeURIComponent(id)}/decide`,
      { method: "POST", body: JSON.stringify(input) },
      orgId,
    ),

  listAuditEvents: (orgId?: string) =>
    apiRequest<{ items: AuditEvent[] }>("/api/v1/audit-events?limit=150", {}, orgId),
};
