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

export interface ConnectorCapabilities {
  canProvision: boolean;
  canDeploy: boolean;
  canSyncEnv: boolean;
  canReadEnv?: boolean;
  canDestroy?: boolean;
  canRollback: boolean;
  canFetchAnalytics: boolean;
  canFetchSpend: boolean;
}

export interface ConnectorEnvVar {
  key: string;
  value: string | null;
  isSecret: boolean;
  externalEnvId?: string | null;
  targets?: string[];
  readOnly?: boolean;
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

export interface SourceRepositoryAuth {
  provider: "github";
  token: string;
}

export interface ProvisionResourceInput {
  name: string;
  kind: SyncedService["kind"];
  region?: string | null;
  repoFullName?: string | null;
  branch?: string | null;
  rootDirectory?: string | null;
  installCommand?: string | null;
  buildCommand?: string | null;
  startCommand?: string | null;
  outputDirectory?: string | null;
  framework?: string | null;
  dockerImage?: string | null;
  envVars?: Record<string, string>;
  sourceAuth?: SourceRepositoryAuth;
  dnsRecord?: {
    zoneId?: string;
    domain?: string;
    type: "CNAME" | "A" | "TXT";
    name: string;
    content: string;
    proxied?: boolean;
  };
  extra?: Record<string, unknown>;
}

export interface ProvisionResourceResult {
  ok: boolean;
  externalId?: string;
  name?: string;
  url?: string | null;
  region?: string | null;
  /** Server-side-only outputs (e.g. DATABASE_URL, REDIS_URL, PUBLIC_URL). Never echoed to browsers. */
  outputs?: Record<string, string>;
  deployment?: SyncedDeployment;
  metadata?: Record<string, unknown>;
  message?: string;
}

export interface DeployServiceInput {
  externalId: string;
  name: string;
  repoFullName?: string | null;
  branch?: string | null;
  rootDirectory?: string | null;
  installCommand?: string | null;
  buildCommand?: string | null;
  startCommand?: string | null;
  outputDirectory?: string | null;
  framework?: string | null;
  environment?: string;
  envVars?: Record<string, string>;
  sourceAuth?: SourceRepositoryAuth;
  metadata?: Record<string, unknown>;
}

export interface DeployServiceResult {
  ok: boolean;
  externalDeploymentId?: string;
  status?: SyncedDeployment["status"];
  url?: string | null;
  commitSha?: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
}

export interface ConnectorAnalyticsSample {
  serviceExternalId?: string | null;
  category: "traffic" | "errors" | "uptime" | "email" | "database" | "cache" | "jobs";
  bucketStart: Date;
  bucketEnd: Date;
  metrics: Record<string, number>;
}

export interface ConnectorSpendSample {
  serviceExternalId?: string | null;
  periodStart: Date;
  periodEnd: Date;
  currency: string;
  amountCents: number;
  breakdown: Record<string, unknown>;
}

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
    options?: { deploymentId?: string; resourceId?: string; limit?: number },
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
  provision?(
    creds: ConnectorCredentials,
    input: ProvisionResourceInput,
  ): Promise<ProvisionResourceResult>;
  deploy?(
    creds: ConnectorCredentials,
    input: DeployServiceInput,
  ): Promise<DeployServiceResult>;
  syncEnvVars?(
    creds: ConnectorCredentials,
    externalId: string,
    vars: Record<string, string>,
    metadata?: Record<string, unknown>,
  ): Promise<{ ok: boolean; syncedCount: number; message?: string }>;
  listEnvVars?(
    creds: ConnectorCredentials,
    externalId: string,
    metadata?: Record<string, unknown>,
  ): Promise<{ ok: boolean; items: ConnectorEnvVar[]; message?: string }>;
  deleteEnvVar?(
    creds: ConnectorCredentials,
    externalId: string,
    key: string,
    metadata?: Record<string, unknown>,
  ): Promise<{ ok: boolean; message?: string }>;
  destroy?(
    creds: ConnectorCredentials,
    externalId: string,
    metadata?: Record<string, unknown>,
  ): Promise<{ ok: boolean; summary: string }>;
  fetchAnalytics?(
    creds: ConnectorCredentials,
    options: { resourceIds?: string[]; since: Date; until: Date },
  ): Promise<ConnectorAnalyticsSample[]>;
  fetchSpend?(
    creds: ConnectorCredentials,
    options: { since: Date; until: Date },
  ): Promise<ConnectorSpendSample[]>;
}
