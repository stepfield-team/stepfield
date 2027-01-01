import type {
  AgentPolicy,
  AiChatDetail,
  AiChatSummary,
  AiCitation,
  AiCreditsBalance,
  AiMessage,
  AiToolCallPart,
  ApproveAiPlanInput,
  CreateAiChatInput,
  ExplorerQuery,
  ExplorerResult,
  MonitorInput,
  MonitorItem,
  AnalyticsGranularity,
  AnalyticsLayer,
  AnalyticsRange,
  AnalyticsSummary,
  OverviewPulse,
  AuditEvent,
  BillingCycle,
  BillingSummary,
  ChangePlanInput,
  ConnectionSummary,
  ConnectionUpsertResult,
  CreateCheckoutInput,
  CreateConnectionInput,
  CreateProjectInput,
  CreateServiceEdgeInput,
  Deployment,
  GitHubInstallOption,
  Incident,
  LinkBoardServicesInput,
  LogEntry,
  McpOverviewResponse,
  OAuthAttempt,
  OverviewSummary,
  PlanTier,
  Project,
  ProjectBoardResponse,
  ProjectDetectedAppsResponse,
  ProjectSettingsSummary,
  SaveBoardLayoutInput,
  SendAiMessageInput,
  Service,
  ServiceMetricsDetail,
  SpendSnapshot,
  TopologyResponse,
  UpdateAgentPolicyInput,
  UpdateAiChatInput,
  UpdateProjectInput,
  VerifyCheckoutInput,
} from "@stepfield/contracts";
import type {
  CancelAndRefundInput,
  PlanChangePreview,
  PreviewPlanChangeInput,
} from "@stepfield/contracts/billing";
import type { ProviderCatalogEntry } from "@stepfield/connectors/catalog";
import type { GitHubRepoSummary } from "@stepfield/connectors/github";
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
  timeoutMs = 20_000,
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (organizationId) {
    headers.set("x-organization-id", organizationId);
  }

  let signal = init.signal;
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    signal =
      signal && typeof AbortSignal.any === "function"
        ? AbortSignal.any([signal, timeoutSignal])
        : signal ?? timeoutSignal;
  }

  const res = await fetch(`${CONSOLE_CONFIG.apiUrl}${path}`, {
    ...init,
    signal,
    headers,
    credentials: "include",
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as
      | {
          summary?: string;
          message?: string;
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
    const errMessage =
      obj?.message ??
      (typeof body?.summary === "string" && body.summary.trim() ? body.summary.trim() : null) ??
      (typeof body?.message === "string" && body.message.trim() ? body.message.trim() : null) ??
      `API request failed (${res.status})`;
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
  monitors: (org: string, project: string) =>
    apiRequest<{ items: MonitorItem[]; canManage: boolean }>(
      `/api/v1/projects/${encodeURIComponent(project)}/monitoring`,
      {},
      org,
    ),
  getProjectSettingsSummary: (projectId: string, orgId?: string) =>
    apiRequest<ProjectSettingsSummary>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/settings-summary`,
      {},
      orgId,
    ),
  createMonitor: (org: string, project: string, input: MonitorInput) =>
    apiRequest<{ id: string; token?: string }>(
      `/api/v1/projects/${encodeURIComponent(project)}/monitoring`,
      { method: "POST", body: JSON.stringify(input) },
      org,
    ),
  removeMonitor: (org: string, project: string, id: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/v1/projects/${encodeURIComponent(project)}/monitoring/${encodeURIComponent(id)}`,
      { method: "DELETE" },
      org,
    ),
  explore: (org: string, project: string, query: ExplorerQuery) =>
    apiRequest<ExplorerResult>(
      `/api/v1/projects/${encodeURIComponent(project)}/explore`,
      { method: "POST", body: JSON.stringify(query) },
      org,
    ),
  getBilling: (orgId?: string) =>
    apiRequest<BillingSummary>("/api/v1/billing", {}, orgId),
  createBillingCheckout: (input: CreateCheckoutInput, orgId?: string) =>
    apiRequest<{ checkoutUrl: string; sessionId: string; trialDays?: number }>(
      "/api/v1/billing/checkout",
      { method: "POST", body: JSON.stringify(input) },
      orgId,
    ),
  verifyBillingCheckout: (input: VerifyCheckoutInput, orgId?: string) =>
    apiRequest<{
      reconciled: boolean;
      upgraded: boolean;
      outcome?: "upgraded" | "failed" | "pending" | "unchanged";
      failureReason?: string;
      previousPlan: PlanTier;
      currentPlan: PlanTier;
      summary: BillingSummary;
    }>(
      "/api/v1/billing/verify",
      { method: "POST", body: JSON.stringify(input) },
      orgId,
    ),
  previewBillingPlanChange: (input: PreviewPlanChangeInput, orgId?: string) =>
    apiRequest<PlanChangePreview>(
      "/api/v1/billing/preview-change",
      { method: "POST", body: JSON.stringify(input) },
      orgId,
    ),
  changeBillingPlan: (input: ChangePlanInput, orgId?: string) =>
    apiRequest<{
      mode: "changed" | "checkout" | "scheduled";
      checkoutUrl?: string;
      upgraded: boolean;
      previousPlan?: PlanTier;
      summary?: BillingSummary;
    }>(
      "/api/v1/billing/change-plan",
      { method: "POST", body: JSON.stringify(input) },
      orgId,
    ),
  cancelScheduledBillingChange: (orgId?: string) =>
    apiRequest<{ summary: BillingSummary }>(
      "/api/v1/billing/cancel-scheduled-change",
      { method: "POST" },
      orgId,
    ),
  createBillingPortal: (orgId?: string) =>
    apiRequest<{ url: string }>("/api/v1/billing/portal", { method: "POST" }, orgId),
  cancelBillingSubscription: (orgId?: string) =>
    apiRequest<{ summary: BillingSummary }>(
      "/api/v1/billing/cancel",
      { method: "POST" },
      orgId,
    ),
  cancelAndRefundBillingSubscription: (input: CancelAndRefundInput, orgId?: string) =>
    apiRequest<{
      refundId: string;
      refundStatus: string;
      amountCents: number;
      currency: string;
      summary: BillingSummary;
    }>(
      "/api/v1/billing/cancel-and-refund",
      { method: "POST", body: JSON.stringify(input) },
      orgId,
    ),
  resumeBillingSubscription: (orgId?: string) =>
    apiRequest<{ summary: BillingSummary }>(
      "/api/v1/billing/resume",
      { method: "POST" },
      orgId,
    ),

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
      returnTo?: "connections" | "projects";
      mode?: "popup" | "redirect";
      intent?: "default" | "install";
      regionUrl?: string;
      replaceConnectionId?: string;
    },
    orgId?: string,
  ) => {
    const params = new URLSearchParams();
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
  listConnections: (orgId?: string, projectId?: string | null) =>
    apiRequest<{ items: ConnectionSummary[] }>(
      withProject("/api/v1/connections", projectId),
      {},
      orgId,
    ),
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
  listReleases: (
    orgId?: string,
    projectId?: string | null,
    opts: {
      status?: string | null;
      scope?: string | null;
      provider?: string | null;
      environment?: string | null;
      search?: string | null;
      page?: number;
      pageSize?: number;
    } = {},
  ) => {
    const extra: Record<string, string | number> = {};
    if (opts.page !== undefined) extra.page = opts.page;
    if (opts.pageSize !== undefined) extra.pageSize = opts.pageSize;
    if (opts.status && opts.status !== "all") extra.status = opts.status;
    if (opts.scope && opts.scope !== "all") extra.scope = opts.scope;
    if (opts.provider && opts.provider !== "all") extra.provider = opts.provider;
    if (opts.environment && opts.environment !== "all") extra.environment = opts.environment;
    if (opts.search && opts.search.trim()) extra.search = opts.search.trim();
    return apiRequest<import("@stepfield/contracts").ReleaseGroupsResponse>(
      withProject("/api/v1/releases", projectId, extra),
      {},
      orgId,
    );
  },

  listDeployments: (
    orgId?: string,
    projectId?: string | null,
    originOrOpts?:
      | "all"
      | "github_repo"
      | "provider_sync"
      | {
          origin?: "all" | "github_repo" | "provider_sync";
          status?: string | null;
          provider?: string | null;
          environment?: string | null;
          search?: string | null;
          page?: number;
          pageSize?: number;
          limit?: number;
        },
  ) => {
    const opts =
      typeof originOrOpts === "string" || originOrOpts === undefined
        ? { origin: originOrOpts }
        : originOrOpts;
    const extra: Record<string, string | number> = {};
    if (opts.page !== undefined) extra.page = opts.page;
    if (opts.pageSize !== undefined) extra.pageSize = opts.pageSize;
    else if (opts.limit !== undefined) extra.limit = opts.limit;
    else extra.limit = 100;
    if (opts.origin && opts.origin !== "all") extra.origin = opts.origin;
    if (opts.status && opts.status !== "all") extra.status = opts.status;
    if (opts.provider && opts.provider !== "all") extra.provider = opts.provider;
    if (opts.environment && opts.environment !== "all") extra.environment = opts.environment;
    if (opts.search?.trim()) extra.search = opts.search.trim();
    return apiRequest<{
      items: Deployment[];
      page?: number;
      pageSize?: number;
      total?: number;
      totalPages?: number;
      countsByStatus?: { all: number; ready: number; building: number; error: number };
    }>(withProject("/api/v1/deployments", projectId, extra), {}, orgId);
  },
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
  listLogs: (
    orgId?: string,
    projectId?: string | null,
    serviceIdOrOpts?:
      | string
      | null
      | {
          serviceId?: string | null;
          provider?: string | null;
          routePattern?: string | null;
          level?: "info" | "warn" | "error" | null;
          statusClass?: "2xx" | "3xx" | "4xx" | "5xx" | null;
          range?: "1h" | "6h" | "24h" | "7d" | "30d" | "all";
          search?: string | null;
          page?: number;
          pageSize?: number;
          limit?: number;
        },
  ) => {
    const opts =
      typeof serviceIdOrOpts === "string" || serviceIdOrOpts === null || serviceIdOrOpts === undefined
        ? { serviceId: serviceIdOrOpts ?? null }
        : serviceIdOrOpts;
    const extra: Record<string, string | number> = {};
    if (opts.page !== undefined) extra.page = opts.page;
    if (opts.pageSize !== undefined) extra.pageSize = opts.pageSize;
    else extra.limit = opts.limit ?? 150;
    if (opts.serviceId) extra.serviceId = opts.serviceId;
    if (opts.provider && opts.provider !== "all") extra.provider = opts.provider;
    if (opts.routePattern) extra.routePattern = opts.routePattern;
    if (opts.level) extra.level = opts.level;
    if (opts.statusClass) extra.statusClass = opts.statusClass;
    if (opts.range && opts.range !== "all") extra.range = opts.range;
    if (opts.search?.trim()) extra.search = opts.search.trim();
    return apiRequest<{
      items: LogEntry[];
      page?: number;
      pageSize?: number;
      total?: number;
      totalPages?: number;
      countsByLevel?: { all: number; info: number; warn: number; error: number };
      retentionDays?: number;
      planTier?: string;
      source?: "clickhouse" | "live_tail";
    }>(withProject("/api/v1/logs", projectId, extra), {}, orgId);
  },
  listSpend: (orgId?: string, projectId?: string | null) =>
    apiRequest<{
      items: SpendSnapshot[];
      stepfieldPlan?: {
        plan: PlanTier;
        planName: string;
        billingCycle: BillingCycle | null;
        status: string;
        isTrialing: boolean;
        trialEndsAt: string | null;
        currentPeriodEnd: string | null;
        monthlyEquivalentCents: number;
      };
      connectedAccounts?: Array<{
        connectionId: string;
        provider: string;
        displayName: string;
        status: string;
        planName: string;
        planTier: string;
        amountCents: number;
        baseMonthlyCents: number;
        usageCents: number;
        overageCents: number;
        currency: string;
        statusNote: string | null;
        meters: Array<{ label: string; used: string; limit?: string; overage?: boolean }>;
        recordedAt: string | null;
      }>;
      summary?: {
        totalMonthlyCents: number;
        baseMonthlyCents: number;
        usageCents: number;
        overageCents: number;
        overageProvidersCount: number;
      };
    }>(withProject("/api/v1/spend", projectId), {}, orgId),
  refreshSpend: (orgId?: string) =>
    apiRequest<{ ok: boolean; updated: number }>(
      "/api/v1/spend/refresh",
      { method: "POST" },
      orgId,
    ),

  // Unified Analytics (All Projects Combined & Project-Wise)
  getOverviewPulse: (projectId?: string | null, orgId?: string) =>
    apiRequest<OverviewPulse>(
      withProject("/api/v1/analytics/summary", projectId, { range: "7d", view: "overview" }),
      {},
      orgId,
    ),
  getAnalyticsSummary: (
    range: AnalyticsRange | "auto" = "auto",
    projectId?: string | null,
    orgId?: string,
    windowOpts?: {
      from?: string;
      to?: string;
      granularity?: AnalyticsGranularity | null;
      layer?: AnalyticsLayer | null;
    },
  ) => {
    const extra: Record<string, string | number> = { range };
    if (windowOpts?.from) extra.from = windowOpts.from;
    if (windowOpts?.to) extra.to = windowOpts.to;
    if (windowOpts?.granularity) extra.granularity = windowOpts.granularity;
    if (windowOpts?.layer && windowOpts.layer !== "overview") extra.layer = windowOpts.layer;
    return apiRequest<AnalyticsSummary>(
      withProject("/api/v1/analytics/summary", projectId, extra),
      {},
      orgId,
    );
  },
  getServiceMetrics: (
    serviceId: string,
    range: AnalyticsRange = "24h",
    orgId?: string,
  ) =>
    apiRequest<ServiceMetricsDetail>(
      `/api/v1/analytics/services/${encodeURIComponent(serviceId)}?range=${encodeURIComponent(range)}`,
      {},
      orgId,
    ),
  refreshAnalytics: (
    range: AnalyticsRange | "auto" = "auto",
    projectId?: string | null,
    orgId?: string,
    windowOpts?: {
      from?: string;
      to?: string;
      granularity?: AnalyticsGranularity | null;
      layer?: AnalyticsLayer | null;
    },
  ) => {
    const extra: Record<string, string | number> = { range };
    if (windowOpts?.from) extra.from = windowOpts.from;
    if (windowOpts?.to) extra.to = windowOpts.to;
    if (windowOpts?.granularity) extra.granularity = windowOpts.granularity;
    if (windowOpts?.layer && windowOpts.layer !== "overview") extra.layer = windowOpts.layer;
    return apiRequest<{
      sync: {
        ok: boolean;
        metricsWritten?: number;
        logsWritten?: number;
        routeEventsWritten?: number;
        duplicatesSkipped?: number;
        probesRecorded?: number;
        spikesDetected?: number;
        providerErrors?: Array<{ provider: string; message: string }>;
        providerNotes?: Array<{ provider: string; message: string }>;
        snapshotsUpserted: number;
        spendUpserted: number;
        skipped?: boolean;
      };
      summary: AnalyticsSummary;
    }>(
      withProject("/api/v1/analytics/refresh", projectId, extra),
      { method: "POST" },
      orgId,
      45_000,
    );
  },

  // Read-Only Project Infra Board (Map & Observe Live Production Infrastructure)
  getProjectBoard: (projectIdOrSlug: string, orgId?: string) =>
    apiRequest<ProjectBoardResponse>(
      `/api/v1/projects/${encodeURIComponent(projectIdOrSlug)}/board`,
      {},
      orgId,
    ),
  getProjectDetectedApps: (projectIdOrSlug: string, orgId?: string, refresh = false) =>
    apiRequest<ProjectDetectedAppsResponse>(
      `/api/v1/projects/${encodeURIComponent(projectIdOrSlug)}/board/detected-apps${refresh ? "?refresh=1" : ""}`,
      {},
      orgId,
    ),
  saveBoardLayout: (projectId: string, input: SaveBoardLayoutInput, orgId?: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/board/layout`,
      { method: "PATCH", body: JSON.stringify(input) },
      orgId,
    ),
  linkBoardServices: (projectId: string, input: LinkBoardServicesInput, orgId?: string) =>
    apiRequest<{ ok: boolean; linkedCount: number; serviceIds: string[] }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/board/link`,
      { method: "POST", body: JSON.stringify(input) },
      orgId,
    ),
  removeBoardService: (projectId: string, serviceId: string, orgId?: string) =>
    apiRequest<{ ok: boolean; id: string }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/board/services/${encodeURIComponent(serviceId)}`,
      { method: "DELETE" },
      orgId,
    ),
  updateBoardServiceMapping: (
    projectId: string,
    serviceId: string,
    appId: string | null,
    orgId?: string,
  ) =>
    apiRequest<{
      ok: boolean;
      serviceId: string;
      appId: string | null;
      kind?: string;
      framework?: string;
      frameworkLabel?: string;
      rootDirectory?: string;
      repoFullName?: string;
    }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/board/services/${encodeURIComponent(serviceId)}/mapping`,
      { method: "PATCH", body: JSON.stringify({ appId }) },
      orgId,
    ),
  createBoardEdge: (projectId: string, input: CreateServiceEdgeInput, orgId?: string) =>
    apiRequest<{
      id: string;
      edgeKind: string;
      sourceServiceId: string;
      targetServiceId: string;
      sourceName: string | null;
      targetName: string | null;
    }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/board/edges`,
      { method: "POST", body: JSON.stringify(input) },
      orgId,
    ),
  updateBoardEdge: (
    projectId: string,
    edgeId: string,
    input: { edgeKind?: "deploys" | "connects" | "dns_route" | "observes"; reverse?: boolean },
    orgId?: string,
  ) =>
    apiRequest<{
      ok: boolean;
      id: string;
      edgeKind: string;
      sourceServiceId: string;
      targetServiceId: string;
    }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/board/edges/${encodeURIComponent(edgeId)}`,
      { method: "PATCH", body: JSON.stringify(input) },
      orgId,
    ),
  deleteBoardEdge: (projectId: string, edgeId: string, orgId?: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/board/edges/${encodeURIComponent(edgeId)}`,
      { method: "DELETE" },
      orgId,
    ),
  listLinkableResources: (projectId: string, orgId?: string) =>
    apiRequest<{ items: Service[] }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}/linkable-resources`,
      {},
      orgId,
    ),

  getMcpOverview: (orgId?: string) =>
    apiRequest<McpOverviewResponse>("/api/v1/mcp/overview", {}, orgId),
  listPolicies: (orgId?: string) =>
    apiRequest<{ items: AgentPolicy[] }>("/api/v1/policies", {}, orgId),
  updatePolicy: (id: string, input: UpdateAgentPolicyInput, orgId?: string) =>
    apiRequest<AgentPolicy>(
      `/api/v1/policies/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(input) },
      orgId,
    ),

  listAuditEvents: (
    orgId?: string,
    opts?: {
      page?: number;
      pageSize?: number;
      category?: string;
      actorType?: string;
      search?: string;
      range?: string;
    },
  ) => {
    const extra: Record<string, string | number> = {
      page: opts?.page ?? 1,
      pageSize: opts?.pageSize ?? 25,
    };
    if (opts?.category && opts.category !== "all") extra.category = opts.category;
    if (opts?.actorType && opts.actorType !== "all") extra.actorType = opts.actorType;
    if (opts?.search?.trim()) extra.search = opts.search.trim();
    if (opts?.range && opts.range !== "all") extra.range = opts.range;
    return apiRequest<{
      items: AuditEvent[];
      page?: number;
      pageSize?: number;
      total?: number;
      totalPages?: number;
      countsByCategory?: {
        all: number;
        projects: number;
        connections: number;
        incidents: number;
        billing: number;
        mcp: number;
      };
      retentionDays?: number;
      planTier?: string;
    }>(withProject("/api/v1/audit-events", null, extra), {}, orgId);
  },

  // Workspace AI & Credits
  getAiCredits: (orgId?: string) =>
    apiRequest<AiCreditsBalance>("/api/v1/ai/credits", {}, orgId),
  listAiChats: (orgId?: string, projectId?: string | null) =>
    apiRequest<{ items: AiChatSummary[] }>(
      withProject("/api/v1/ai/chats", projectId),
      {},
      orgId,
    ),
  createAiChat: (input: Partial<CreateAiChatInput>, orgId?: string) =>
    apiRequest<AiChatSummary>(
      "/api/v1/ai/chats",
      { method: "POST", body: JSON.stringify(input) },
      orgId,
    ),
  getAiChat: (chatId: string, orgId?: string) =>
    apiRequest<AiChatDetail>(
      `/api/v1/ai/chats/${encodeURIComponent(chatId)}`,
      {},
      orgId,
    ),
  updateAiChat: (chatId: string, input: UpdateAiChatInput, orgId?: string) =>
    apiRequest<AiChatSummary>(
      `/api/v1/ai/chats/${encodeURIComponent(chatId)}`,
      { method: "PATCH", body: JSON.stringify(input) },
      orgId,
    ),
  deleteAiChat: (chatId: string, orgId?: string) =>
    apiRequest<{ ok: boolean; id: string }>(
      `/api/v1/ai/chats/${encodeURIComponent(chatId)}`,
      { method: "DELETE" },
      orgId,
    ),
  streamAiMessage: async (
    chatId: string,
    input: SendAiMessageInput,
    orgId: string | undefined,
    handlers: AiStreamHandlers,
    signal?: AbortSignal,
  ) =>
    consumeAiSseStream(
      `/api/v1/ai/chats/${encodeURIComponent(chatId)}/messages`,
      input,
      orgId,
      handlers,
      signal,
    ),
  streamAiApproval: async (
    chatId: string,
    input: ApproveAiPlanInput,
    orgId: string | undefined,
    handlers: AiStreamHandlers,
    signal?: AbortSignal,
  ) => {
    if (input.decision === "reject") {
      await apiRequest<{ ok: boolean; status: string }>(
        `/api/v1/ai/chats/${encodeURIComponent(chatId)}/approve`,
        { method: "POST", body: JSON.stringify(input) },
        orgId,
      );
      handlers.onDone?.({ messageId: input.messageId, status: "canceled", creditsCharged: 0 });
      return;
    }
    await consumeAiSseStream(
      `/api/v1/ai/chats/${encodeURIComponent(chatId)}/approve`,
      input,
      orgId,
      handlers,
      signal,
    );
  },
};

export interface AiStreamHandlers {
  onMeta?: (meta: {
    chatId: string;
    title: string;
    userMessageId: string;
    assistantMessageId: string;
    modelId: string;
  }) => void;
  onThought?: (text: string) => void;
  onToken?: (text: string) => void;
  onToolStart?: (tool: AiToolCallPart) => void;
  onToolResult?: (tool: AiToolCallPart) => void;
  onCitation?: (citation: AiCitation) => void;
  onReviewPlan?: (payload: { messageId: string; title: string; message: AiMessage }) => void;
  onDone?: (payload: {
    messageId: string;
    status: string;
    creditsCharged: number;
    latencyMs?: number;
  }) => void;
  onError?: (message: string) => void;
}

async function consumeAiSseStream(
  path: string,
  body: unknown,
  organizationId: string | undefined,
  handlers: AiStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const headers = new Headers({
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  });
  if (organizationId) {
    headers.set("x-organization-id", organizationId);
  }

  const res = await fetch(`${CONSOLE_CONFIG.apiUrl}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    credentials: "include",
    signal,
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string; plan?: string; used?: number; limit?: number | null };
    } | null;
    const obj = errBody?.error;
    throw new ApiClientError(
      res.status,
      obj?.code ?? "ai_request_failed",
      obj?.message ?? `AI request failed (${res.status})`,
      obj ? { plan: obj.plan, used: obj.used, limit: obj.limit } : undefined,
    );
  }

  if (!res.body) {
    throw new ApiClientError(502, "empty_stream", "Empty AI response stream.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const dispatchBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length === 0) return;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
    } catch {
      return;
    }

    if (eventName === "meta") {
      handlers.onMeta?.(
        payload as {
          chatId: string;
          title: string;
          userMessageId: string;
          assistantMessageId: string;
          modelId: string;
        },
      );
    } else if (eventName === "thought" && typeof payload.text === "string") {
      handlers.onThought?.(payload.text);
    } else if (eventName === "token" && typeof payload.text === "string") {
      handlers.onToken?.(payload.text);
    } else if (eventName === "tool_start" && payload.tool) {
      handlers.onToolStart?.(payload.tool as AiToolCallPart);
    } else if (eventName === "tool_result" && payload.tool) {
      handlers.onToolResult?.(payload.tool as AiToolCallPart);
    } else if (eventName === "citation" && payload.citation) {
      handlers.onCitation?.(payload.citation as AiCitation);
    } else if (eventName === "review_plan" && payload.message) {
      handlers.onReviewPlan?.(
        payload as { messageId: string; title: string; message: AiMessage },
      );
    } else if (eventName === "done") {
      handlers.onDone?.(
        payload as {
          messageId: string;
          status: string;
          creditsCharged: number;
          latencyMs?: number;
        },
      );
    } else if (eventName === "error") {
      handlers.onError?.(
        typeof payload.message === "string" ? payload.message : "AI stream error.",
      );
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx = buffer.indexOf("\n\n");
    while (idx !== -1) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      if (block.trim()) dispatchBlock(block);
      idx = buffer.indexOf("\n\n");
    }
  }

  if (buffer.trim()) {
    dispatchBlock(buffer);
  }
}
