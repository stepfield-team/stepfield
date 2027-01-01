import type { ProviderId } from "@stepfield/contracts";

export interface ConnectorCredentials {
  token: string;
  teamId?: string;
  webhookSecret?: string;
  email?: string;
  projectRef?: string;
  orgSlug?: string;
  regionUrl?: string;
  /** Optional Cloudflare Zero Trust Access Service Token headers for self-hosted Coolify. */
  cfAccessClientId?: string;
  cfAccessClientSecret?: string;
  /** Internal vault fields populated strictly by server-side OAuth / GitHub App exchanges. */
  refreshToken?: string;
  expiresAt?: string;
  installationId?: string;
  authMethod?: "token" | "oauth" | "github_app";
  oauthScope?: string;
}

export interface ConnectorCapabilities {
  canFetchAnalytics: boolean;
  canFetchSpend: boolean;
  canTailLogs?: boolean;
  canCheckDeployStatus?: boolean;
}

export interface ConnectorVerifyResult {
  ok: boolean;
  externalAccountId?: string;
  accountLabel?: string;
  message?: string;
}

export interface SyncedService {
  externalId: string;
  name: string;
  kind:
    | "frontend"
    | "proxy"
    | "api"
    | "worker"
    | "db_proxy"
    | "database"
    | "cache"
    | "queue"
    | "dns"
    | "repo"
    | "observability";
  url: string | null;
  region: string | null;
  status: "healthy" | "degraded" | "down" | "unknown";
  metadata: Record<string, unknown>;
}

export interface SyncedDeployment {
  externalDeploymentId: string;
  serviceExternalId?: string;
  commitSha: string | null;
  commitMessage: string | null;
  branch: string | null;
  environment: string;
  status: "queued" | "building" | "ready" | "error" | "canceled" | "rolled_back";
  url: string | null;
  preview: boolean;
  startedAt: Date;
  finishedAt: Date | null;
  metadata: Record<string, unknown>;
}

export interface ConnectorLogEntry {
  id: string;
  timestamp: string;
  level: "info" | "warn" | "error";
  serviceName: string;
  deploymentId: string | null;
  message: string;
}

export interface ConnectorAnalyticsSample {
  serviceExternalId?: string | null;
  category:
    | "traffic"
    | "errors"
    | "uptime"
    | "email"
    | "database"
    | "cache"
    | "jobs"
    | "http"
    | "compute"
    | "dns"
    | "synthetic";
  bucketStart: Date;
  bucketEnd: Date;
  metrics: Record<string, number>;
  /** Optional normalized HTTP route/method dimensions for per-route provider metrics. */
  routePattern?: string | null;
  method?: string | null;
  /** Optional compact, redacted provider diagnostics persisted into `services.metadata`. */
  metadataSnapshot?: {
    key: "cacheTelemetry" | "jobsTelemetry";
    data: Record<string, unknown>;
  };
}

export interface ConnectorSpendSample {
  serviceExternalId?: string | null;
  periodStart: Date;
  periodEnd: Date;
  currency: string;
  amountCents: number;
  breakdown: Record<string, unknown>;
}

/**
 * Strictly read-only production intelligence connector contract.
 * Stepfield never provisions, deploys, modifies env vars, rolls back, or destroys
 * external cloud resources.
 */
export interface ProviderConnector {
  readonly provider: ProviderId;
  readonly fetchImpl?: typeof fetch;
  readonly capabilities?: ConnectorCapabilities;
  verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult>;
  listResources(creds: ConnectorCredentials): Promise<SyncedService[]>;
  listDeployments(
    creds: ConnectorCredentials,
    options?: { resourceId?: string; limit?: number },
  ): Promise<SyncedDeployment[]>;
  tailLogs(
    creds: ConnectorCredentials,
    options?: {
      deploymentId?: string;
      resourceId?: string;
      limit?: number;
      since?: Date;
      serviceKind?: SyncedService["kind"];
      runtimeOnly?: boolean;
      metadata?: Record<string, unknown>;
    },
  ): Promise<ConnectorLogEntry[]>;
  getDeploymentStatus?(
    creds: ConnectorCredentials,
    options: { resourceId?: string; deploymentId?: string },
  ): Promise<{
    deploymentId: string;
    status: SyncedDeployment["status"];
    url?: string | null;
    rawStatus?: string | null;
  } | null>;
  verifyWebhook(rawBody: string, signatureHeader: string | undefined, secret: string): boolean;
  fetchAnalytics?(
    creds: ConnectorCredentials,
    options: { resourceIds?: string[]; since: Date; until: Date },
  ): Promise<ConnectorAnalyticsSample[]>;
  fetchSpend?(
    creds: ConnectorCredentials,
    options: { since: Date; until: Date },
  ): Promise<ConnectorSpendSample[]>;
}
