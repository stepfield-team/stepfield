import type { ProviderId } from "@stepfield/contracts";

export interface ConnectorCredentials {
  token: string;
  teamId?: string;
  webhookSecret?: string;
  email?: string;
  projectRef?: string;
  orgSlug?: string;
  regionUrl?: string;
  /** Internal vault fields populated strictly by server-side OAuth / GitHub App exchanges. */
  refreshToken?: string;
  expiresAt?: string;
  installationId?: string;
  authMethod?: "token" | "oauth" | "github_app";
  oauthScope?: string;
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
    | "api"
    | "worker"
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

export interface ConnectorDryRunResult {
  ok: boolean;
  action: string;
  summary: string;
  diff: Record<string, unknown>;
  warnings: string[];
}

export interface ConnectorExecuteResult {
  ok: boolean;
  summary: string;
  externalActionId?: string;
  metadata?: Record<string, unknown>;
}

export interface ProviderConnector {
  readonly provider: ProviderId;
  readonly fetchImpl?: typeof fetch;
  verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult>;
  listResources(creds: ConnectorCredentials): Promise<SyncedService[]>;
  listDeployments(
    creds: ConnectorCredentials,
    options?: { resourceId?: string; limit?: number },
  ): Promise<SyncedDeployment[]>;
  tailLogs(
    creds: ConnectorCredentials,
    options?: { deploymentId?: string; limit?: number },
  ): Promise<ConnectorLogEntry[]>;
  dryRun(
    creds: ConnectorCredentials,
    action: string,
    payload: Record<string, unknown>,
  ): Promise<ConnectorDryRunResult>;
  execute(
    creds: ConnectorCredentials,
    action: string,
    payload: Record<string, unknown>,
  ): Promise<ConnectorExecuteResult>;
  verifyWebhook(rawBody: string, signatureHeader: string | undefined, secret: string): boolean;
}
