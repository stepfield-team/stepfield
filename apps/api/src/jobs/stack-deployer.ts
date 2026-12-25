import { randomUUID } from "node:crypto";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import { getConnector } from "@stepfield/connectors";
import {
  CORE_DEPLOY_PROVIDERS,
  type DeployPlanResponse,
  type ProviderId,
} from "@stepfield/contracts";
import { buildVaultAad, decryptSecret, encryptSecret } from "@stepfield/crypto";
import {
  deployments,
  projects,
  providerConnections,
  serviceEdges,
  serviceEnvVars,
  services,
  stackDeployRuns,
  stackDeploySteps,
} from "@stepfield/db/schema";
import { and, desc, eq, inArray } from "@stepfield/db/operators";
import type { ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { getFreshCredentials } from "../lib/credentials";

const CORE_DEPLOY_SET = new Set<string>(CORE_DEPLOY_PROVIDERS);

export function hasDeployProfileScopes(scopes: readonly string[]): boolean {
  if (scopes.includes("profile:deploy")) return true;
  return scopes.some((s) => /(?:^|[:.])(?:write|edit|deploy|member|admin)/i.test(s));
}

export function defaultStageForKind(kind: string): number {
  switch (kind) {
    case "database":
    case "cache":
      return 0;
    case "api":
    case "worker":
    case "queue":
      return 1;
    case "frontend":
      return 2;
    case "dns":
      return 3;
    default:
      return 1;
  }
}

export function stageLabel(stage: number): string {
  switch (stage) {
    case 0:
      return "Stage 1 · Data & Cache";
    case 1:
      return "Stage 2 · Backend & Workers";
    case 2:
      return "Stage 3 · Frontend";
    case 3:
      return "Stage 4 · DNS & Routing";
    default:
      return `Stage ${stage + 1}`;
  }
}

export interface DagNode {
  id: string;
  kind: string;
}

export interface DagEdge {
  sourceServiceId: string;
  targetServiceId: string;
  edgeKind: string;
}

/**
 * Pure topological stage planner for a project's Infra Board DAG.
 * Detects cycles and guarantees upstream outputs (e.g., Neon DB -> Render API -> Vercel Web -> Cloudflare DNS)
 * execute in strictly earlier stages than downstream consumers.
 */
export function computeTopologicalStages(
  nodes: readonly DagNode[],
  edges: readonly DagEdge[],
): { ok: true; stages: Map<string, number> } | { ok: false; message: string } {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const stage = new Map<string, number>();

  for (const n of nodes) {
    inDegree.set(n.id, 0);
    outgoing.set(n.id, []);
    stage.set(n.id, defaultStageForKind(n.kind));
  }

  for (const e of edges) {
    if (!nodeMap.has(e.sourceServiceId) || !nodeMap.has(e.targetServiceId)) continue;
    if (e.sourceServiceId === e.targetServiceId) continue;
    if (e.edgeKind === "observes") continue;
    outgoing.get(e.sourceServiceId)!.push(e.targetServiceId);
    inDegree.set(e.targetServiceId, (inDegree.get(e.targetServiceId) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  let visited = 0;
  while (queue.length > 0) {
    const current = queue.shift()!;
    visited++;
    const curStage = stage.get(current) ?? 0;
    for (const next of outgoing.get(current) ?? []) {
      const nextStage = Math.max(stage.get(next) ?? 0, curStage + 1);
      stage.set(next, nextStage);
      const nextDeg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }

  if (visited < nodes.length) {
    return {
      ok: false,
      message: "Dependency cycle detected between services on the Infra Board.",
    };
  }

  return { ok: true, stages: stage };
}

function defaultEnvMappingsForEdge(
  sourceProvider: string,
  sourceKind: string,
  targetKind: string,
): Array<{ targetKey: string; sourceOutput: string }> {
  if (sourceKind === "database") {
    if (sourceProvider === "supabase") {
      return targetKind === "frontend"
        ? [
            { targetKey: "NEXT_PUBLIC_SUPABASE_URL", sourceOutput: "SUPABASE_URL" },
            { targetKey: "NEXT_PUBLIC_SUPABASE_ANON_KEY", sourceOutput: "SUPABASE_ANON_KEY" },
          ]
        : [
            { targetKey: "DATABASE_URL", sourceOutput: "DATABASE_URL" },
            { targetKey: "SUPABASE_URL", sourceOutput: "SUPABASE_URL" },
            { targetKey: "SUPABASE_SERVICE_ROLE_KEY", sourceOutput: "SUPABASE_SERVICE_ROLE_KEY" },
          ];
    }
    return [{ targetKey: "DATABASE_URL", sourceOutput: "DATABASE_URL" }];
  }
  if (sourceKind === "cache") {
    return [
      { targetKey: "REDIS_URL", sourceOutput: "REDIS_URL" },
      { targetKey: "UPSTASH_REDIS_REST_URL", sourceOutput: "UPSTASH_REDIS_REST_URL" },
      { targetKey: "UPSTASH_REDIS_REST_TOKEN", sourceOutput: "UPSTASH_REDIS_REST_TOKEN" },
    ];
  }
  if (sourceKind === "api" && targetKind === "frontend") {
    return [{ targetKey: "NEXT_PUBLIC_API_URL", sourceOutput: "PUBLIC_URL" }];
  }
  return [];
}

export async function buildDeployPlan(
  api: ApiServices,
  organizationId: string,
  projectId: string,
  serviceIds?: readonly string[],
): Promise<DeployPlanResponse> {
  const [projServices, projEdges, projEnvVars, orgConns] = await Promise.all([
    api.db
      .select()
      .from(services)
      .where(and(eq(services.organizationId, organizationId), eq(services.projectId, projectId))),
    api.db
      .select()
      .from(serviceEdges)
      .where(
        and(eq(serviceEdges.organizationId, organizationId), eq(serviceEdges.projectId, projectId)),
      ),
    api.db
      .select()
      .from(serviceEnvVars)
      .where(
        and(
          eq(serviceEnvVars.organizationId, organizationId),
          eq(serviceEnvVars.projectId, projectId),
        ),
      ),
    api.db
      .select()
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.organizationId, organizationId),
          eq(providerConnections.status, "active"),
        ),
      )
      .orderBy(desc(providerConnections.updatedAt)),
  ]);

  const connByProvider = new Map<string, typeof providerConnections.$inferSelect>();
  for (const conn of orgConns) {
    if (!connByProvider.has(conn.provider)) {
      connByProvider.set(conn.provider, conn);
    }
  }

  const targetFilter = serviceIds?.length ? new Set(serviceIds) : null;
  const deployable = projServices.filter((s) => {
    if (s.kind === "repo" || s.kind === "observability") return false;
    if (!CORE_DEPLOY_SET.has(s.provider)) return false;
    if (targetFilter) return targetFilter.has(s.id);
    // Whole-stack deploy targets all draft, failed, or Stepfield-managed/deployable services
    return (
      s.provisionState === "draft" ||
      s.provisionState === "failed" ||
      s.managedByStepfield ||
      s.kind === "frontend" ||
      s.kind === "api" ||
      s.kind === "worker"
    );
  });

  const dagResult = computeTopologicalStages(
    deployable.map((s) => ({ id: s.id, kind: s.kind })),
    projEdges.map((e) => ({
      sourceServiceId: e.sourceServiceId,
      targetServiceId: e.targetServiceId,
      edgeKind: e.edgeKind,
    })),
  );

  const blockers: DeployPlanResponse["blockers"] = [];
  if (!dagResult.ok) {
    return {
      projectId,
      canExecute: false,
      blockers: [
        {
          provider: "github",
          serviceId: deployable[0]?.id ?? projectId,
          serviceName: "Infra Board",
          code: "invalid_config",
          message: dagResult.message,
          connectionId: null,
        },
      ],
      stages: [],
    };
  }

  const envByService = new Map<string, string[]>();
  for (const ev of projEnvVars) {
    const arr = envByService.get(ev.serviceId) ?? [];
    arr.push(ev.key);
    envByService.set(ev.serviceId, arr);
  }
  const svcById = new Map(projServices.map((s) => [s.id, s]));
  for (const edge of projEdges) {
    const src = svcById.get(edge.sourceServiceId);
    const tgt = svcById.get(edge.targetServiceId);
    if (!src || !tgt) continue;
    const mappings =
      edge.envMappings.length > 0
        ? edge.envMappings
        : defaultEnvMappingsForEdge(src.provider, src.kind, tgt.kind);
    const arr = envByService.get(tgt.id) ?? [];
    for (const m of mappings) {
      if (!arr.includes(m.targetKey)) arr.push(m.targetKey);
    }
    envByService.set(tgt.id, arr);
  }

  const grouped = new Map<number, DeployPlanResponse["stages"][number]["steps"]>();

  for (const svc of deployable) {
    const stageNum = dagResult.stages.get(svc.id) ?? defaultStageForKind(svc.kind);
    const conn = connByProvider.get(svc.provider);
    const provider = svc.provider as ProviderId;
    const action: "provision" | "sync_env" | "deploy" | "dns_record" =
      svc.kind === "dns"
        ? "dns_record"
        : svc.provisionState === "draft"
          ? "provision"
          : "deploy";

    let ready = true;
    let blocker: string | null = null;
    let needsDeployUpgrade = false;

    if (!conn) {
      ready = false;
      blocker = `Connect ${svc.provider} in Connections before deploying.`;
      blockers.push({
        provider,
        serviceId: svc.id,
        serviceName: svc.name,
        code: "not_connected",
        message: blocker,
        connectionId: null,
      });
    } else if (!hasDeployProfileScopes(conn.scopes)) {
      ready = false;
      needsDeployUpgrade = true;
      blocker = `${conn.displayName} is connected in Monitor mode. Upgrade to Deploy scopes to provision or deploy.`;
      blockers.push({
        provider,
        serviceId: svc.id,
        serviceName: svc.name,
        code: "deploy_profile_required",
        message: blocker,
        connectionId: conn.id,
      });
    }

    const list = grouped.get(stageNum) ?? [];
    list.push({
      serviceId: svc.id,
      serviceName: svc.name,
      provider,
      kind: svc.kind as DeployPlanResponse["stages"][number]["steps"][number]["kind"],
      action,
      wiredEnvKeys: envByService.get(svc.id) ?? [],
      accountLabel: conn?.displayName ?? null,
      ready,
      blocker,
      needsDeployUpgrade,
    });
    grouped.set(stageNum, list);
  }

  const stages = Array.from(grouped.entries())
    .sort(([a], [b]) => a - b)
    .map(([stageNum, steps]) => ({
      stage: stageNum,
      label: stageLabel(stageNum),
      steps,
    }));

  return {
    projectId,
    canExecute: blockers.length === 0 && stages.length > 0,
    blockers,
    stages,
  };
}

export async function runStackDeploy(
  api: ApiServices,
  args: {
    organizationId: string;
    projectId: string;
    triggeredByUserId: string | null;
    triggerSource: "console_human" | "mcp_approved";
    serviceIds?: readonly string[];
  },
): Promise<{ ok: boolean; runId: string; summary: string }> {
  const { organizationId, projectId, triggeredByUserId, triggerSource, serviceIds } = args;

  const [project] = await api.db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)))
    .limit(1);

  if (!project) {
    return { ok: false, runId: "", summary: "Project not found." };
  }

  const plan = await buildDeployPlan(api, organizationId, projectId, serviceIds);
  if (!plan.canExecute) {
    const first = plan.blockers[0];
    return {
      ok: false,
      runId: "",
      summary:
        first?.message ??
        "No deployable services are staged on this project's Infra Board.",
    };
  }

  const runId = randomUUID();
  const startedAt = new Date();
  await api.db.insert(stackDeployRuns).values({
    id: runId,
    organizationId,
    projectId,
    triggeredByUserId,
    triggerSource,
    status: "running",
    plan: plan as unknown as Record<string, unknown>,
    startedAt,
  });

  // Seed step rows upfront so SSE subscribers & UI can display the full live pipeline immediately
  const stepIdByService = new Map<string, string>();
  let orderCounter = 0;
  for (const stage of plan.stages) {
    for (const s of stage.steps) {
      const stepId = randomUUID();
      stepIdByService.set(s.serviceId, stepId);
      await api.db.insert(stackDeploySteps).values({
        id: stepId,
        runId,
        organizationId,
        projectId,
        serviceId: s.serviceId,
        provider: s.provider,
        stage: stage.stage,
        stepOrder: orderCounter++,
        action: s.action,
        status: "pending",
      });
    }
  }

  await recordAuditEvent(api.db, {
    organizationId,
    actorUserId: triggeredByUserId ?? undefined,
    actorType: triggeredByUserId ? "user" : "system",
    actorId: triggeredByUserId ?? "stack-deployer",
    action: "stack.deploy.started",
    resourceType: "stack_deploy_run",
    resourceId: runId,
    metadata: {
      projectId,
      triggerSource,
      stageCount: plan.stages.length,
      stepCount: orderCounter,
    },
  });

  api.events.publish(
    makeStreamEvent(organizationId, "stack.run.updated", {
      runId,
      projectId,
      status: "running",
    }),
  );

  // Load current services, edges, env vars, connections, and any prior step outputs
  const [projServices, projEdges, projEnvVars, orgConns] = await Promise.all([
    api.db
      .select()
      .from(services)
      .where(and(eq(services.organizationId, organizationId), eq(services.projectId, projectId))),
    api.db
      .select()
      .from(serviceEdges)
      .where(
        and(eq(serviceEdges.organizationId, organizationId), eq(serviceEdges.projectId, projectId)),
      ),
    api.db
      .select()
      .from(serviceEnvVars)
      .where(
        and(
          eq(serviceEnvVars.organizationId, organizationId),
          eq(serviceEnvVars.projectId, projectId),
        ),
      ),
    api.db
      .select()
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.organizationId, organizationId),
          eq(providerConnections.status, "active"),
        ),
      )
      .orderBy(desc(providerConnections.updatedAt)),
  ]);

  const svcMap = new Map(projServices.map((s) => [s.id, s]));
  const connByProvider = new Map<string, typeof providerConnections.$inferSelect>();
  for (const conn of orgConns) {
    if (!connByProvider.has(conn.provider)) connByProvider.set(conn.provider, conn);
  }

  // In-memory resolved outputs per serviceId (strictly server-side, never returned to clients)
  const runtimeOutputs = new Map<string, Record<string, string>>();
  for (const svc of projServices) {
    if (svc.url) {
      runtimeOutputs.set(svc.id, { PUBLIC_URL: svc.url, API_URL: svc.url, FRONTEND_URL: svc.url });
    }
  }

  // Hydrate previously persisted encrypted outputs from latest succeeded step for already-live services
  const priorSteps = await api.db
    .select()
    .from(stackDeploySteps)
    .where(
      and(
        eq(stackDeploySteps.organizationId, organizationId),
        eq(stackDeploySteps.projectId, projectId),
        eq(stackDeploySteps.status, "succeeded"),
      ),
    )
    .orderBy(desc(stackDeploySteps.finishedAt))
    .limit(100);

  if (api.kekRing) {
    for (const ps of priorSteps) {
      if (!ps.encryptedOutputs || !ps.wrappedDek || !ps.kmsKeyVersion) continue;
      try {
        const aad = buildVaultAad({
          organizationId,
          provider: ps.provider,
          externalAccountId: ps.serviceId,
        });
        const decoded = JSON.parse(
          decryptSecret(
            {
              encryptedPayload: ps.encryptedOutputs,
              wrappedDek: ps.wrappedDek,
              kmsKeyVersion: ps.kmsKeyVersion,
            },
            aad,
            api.kekRing,
          ),
        ) as Record<string, string>;
        runtimeOutputs.set(ps.serviceId, {
          ...(runtimeOutputs.get(ps.serviceId) ?? {}),
          ...decoded,
        });
      } catch {
        // Ignore undecryptable prior step output
      }
    }
  }

  let succeededCount = 0;
  let failedCount = 0;
  let firstError: string | null = null;

  for (const stage of plan.stages) {
    const stageResults = await Promise.all(
      stage.steps.map(async (planStep) => {
        const stepId = stepIdByService.get(planStep.serviceId)!;
        const svc = svcMap.get(planStep.serviceId);
        const conn = connByProvider.get(planStep.provider);
        if (!svc || !conn) {
          failedCount++;
          const msg = `Missing service or active ${planStep.provider} connection.`;
          firstError ??= msg;
          await api.db
            .update(stackDeploySteps)
            .set({ status: "failed", summary: msg, finishedAt: new Date() })
            .where(eq(stackDeploySteps.id, stepId));
          return false;
        }

        const stepStartedAt = new Date();
        await Promise.all([
          api.db
            .update(stackDeploySteps)
            .set({ status: "running", startedAt: stepStartedAt })
            .where(eq(stackDeploySteps.id, stepId)),
          api.db
            .update(services)
            .set({ provisionState: "provisioning", updatedAt: new Date() })
            .where(eq(services.id, svc.id)),
        ]);

        api.events.publish(
          makeStreamEvent(organizationId, "stack.step.updated", {
            runId,
            projectId,
            stepId,
            serviceId: svc.id,
            provider: svc.provider,
            status: "running",
          }),
        );

        try {
          const connector = getConnector(planStep.provider);
          const creds = await getFreshCredentials(api, conn);

          // Resolve env vars server-side: literal encrypted vars + upstream canvas edges/refs
          const resolvedEnv: Record<string, string> = {};
          const incomingEdges = projEdges.filter((e) => e.targetServiceId === svc.id);
          for (const edge of incomingEdges) {
            const srcSvc = svcMap.get(edge.sourceServiceId);
            const srcOutputs = runtimeOutputs.get(edge.sourceServiceId);
            if (!srcSvc || !srcOutputs) continue;
            const mappings =
              edge.envMappings.length > 0
                ? edge.envMappings
                : defaultEnvMappingsForEdge(srcSvc.provider, srcSvc.kind, svc.kind);
            for (const m of mappings) {
              const val = srcOutputs[m.sourceOutput];
              if (val) resolvedEnv[m.targetKey] = val;
            }
          }

          const svcEnvRows = projEnvVars.filter((v) => v.serviceId === svc.id);
          for (const ev of svcEnvRows) {
            if (ev.sourceType === "service_output" && ev.sourceServiceId && ev.sourceOutputKey) {
              const val = runtimeOutputs.get(ev.sourceServiceId)?.[ev.sourceOutputKey];
              if (val) resolvedEnv[ev.key] = val;
            } else if (
              ev.sourceType === "literal" &&
              ev.encryptedValue &&
              ev.wrappedDek &&
              ev.kmsKeyVersion &&
              api.kekRing
            ) {
              const aad = buildVaultAad({
                organizationId,
                provider: svc.provider,
                externalAccountId: svc.id,
              });
              resolvedEnv[ev.key] = decryptSecret(
                {
                  encryptedPayload: ev.encryptedValue,
                  wrappedDek: ev.wrappedDek,
                  kmsKeyVersion: ev.kmsKeyVersion,
                },
                aad,
                api.kekRing,
              );
            }
          }

          const cfg = (svc.config ?? {}) as Record<string, unknown>;
          let externalResourceId = svc.externalId;
          let externalDeploymentId: string | null = null;
          let stepSummary = "";
          let stepOutputs: Record<string, string> = {};
          let liveUrl = svc.url;
          let liveRegion = svc.region;
          let nextMetadata = { ...(svc.metadata ?? {}) };
          let deployStatus: "queued" | "building" | "ready" | "error" = "ready";

          if (planStep.action === "provision" || planStep.action === "dns_record") {
            if (!connector.provision) {
              throw new Error(`Provider "${svc.provider}" does not support automated provisioning.`);
            }

            // Resolve DNS target content from upstream edge or config
            let dnsRecord:
              | {
                  zoneId?: string;
                  type: "CNAME" | "A" | "TXT";
                  name: string;
                  content: string;
                  proxied?: boolean;
                }
              | undefined;
            if (svc.kind === "dns") {
              const targetSvcId =
                typeof cfg.targetServiceId === "string"
                  ? cfg.targetServiceId
                  : incomingEdges[0]?.sourceServiceId;
              const upstreamUrl = targetSvcId
                ? (runtimeOutputs.get(targetSvcId)?.PUBLIC_URL ?? svcMap.get(targetSvcId)?.url)
                : null;
              const domainName =
                typeof cfg.customDomain === "string" && cfg.customDomain.trim()
                  ? cfg.customDomain.trim()
                  : svc.name;
              const content =
                upstreamUrl ?? (typeof cfg.content === "string" ? cfg.content : "");
              dnsRecord = {
                zoneId: typeof cfg.zoneId === "string" ? cfg.zoneId : undefined,
                type: cfg.recordType === "A" || cfg.recordType === "TXT" ? cfg.recordType : "CNAME",
                name: domainName,
                content,
                proxied: cfg.proxied !== false,
              };
            }

            const provRes = await connector.provision(creds, {
              name: svc.name,
              kind: svc.kind as Parameters<NonNullable<typeof connector.provision>>[1]["kind"],
              region: svc.region,
              repoFullName: project.repoFullName,
              branch:
                typeof cfg.branch === "string" && cfg.branch
                  ? cfg.branch
                  : (project.defaultBranch ?? "main"),
              rootDirectory: typeof cfg.rootDirectory === "string" ? cfg.rootDirectory : undefined,
              buildCommand: typeof cfg.buildCommand === "string" ? cfg.buildCommand : undefined,
              startCommand: typeof cfg.startCommand === "string" ? cfg.startCommand : undefined,
              framework: typeof cfg.framework === "string" ? cfg.framework : undefined,
              envVars: resolvedEnv,
              dnsRecord,
            });

            if (!provRes.ok || !provRes.externalId) {
              throw new Error(provRes.message ?? `Failed to provision ${svc.name} on ${svc.provider}.`);
            }

            externalResourceId = provRes.externalId;
            liveUrl = provRes.url ?? liveUrl;
            liveRegion = provRes.region ?? liveRegion;
            stepOutputs = provRes.outputs ?? {};
            if (liveUrl && !stepOutputs.PUBLIC_URL) {
              stepOutputs.PUBLIC_URL = liveUrl;
            }
            nextMetadata = { ...nextMetadata, ...(provRes.metadata ?? {}) };
            externalDeploymentId =
              provRes.deployment?.externalDeploymentId ??
              `sf-prov-${svc.provider}-${provRes.externalId.slice(0, 16)}`;
            deployStatus =
              provRes.deployment?.status === "building" || provRes.deployment?.status === "queued"
                ? provRes.deployment.status
                : "ready";
            stepSummary = `Provisioned ${svc.name} in ${conn.displayName}${liveUrl ? ` (${liveUrl})` : ""}.`;
          } else {
            if (!connector.deploy) {
              if (connector.syncEnvVars && Object.keys(resolvedEnv).length > 0) {
                const envRes = await connector.syncEnvVars(
                  creds,
                  svc.externalId,
                  resolvedEnv,
                  nextMetadata,
                );
                if (!envRes.ok) {
                  throw new Error(envRes.message ?? `Env sync failed on ${svc.provider}.`);
                }
                stepSummary = `Synced ${envRes.syncedCount} env vars to ${svc.name}.`;
              } else {
                stepSummary = `${svc.name} is already live (${conn.displayName}).`;
              }
            } else {
              const depRes = await connector.deploy(creds, {
                externalId: svc.externalId,
                name: svc.name,
                repoFullName: project.repoFullName,
                branch:
                  typeof cfg.branch === "string" && cfg.branch
                    ? cfg.branch
                    : (project.defaultBranch ?? "main"),
                environment: project.environment,
                envVars: resolvedEnv,
                metadata: nextMetadata,
              });
              if (!depRes.ok) {
                throw new Error(depRes.summary);
              }
              externalDeploymentId =
                depRes.externalDeploymentId ?? `sf-dep-${svc.id.slice(0, 8)}-${Date.now()}`;
              liveUrl = depRes.url ?? liveUrl;
              if (liveUrl) stepOutputs.PUBLIC_URL = liveUrl;
              deployStatus =
                depRes.status === "building" || depRes.status === "queued" ? depRes.status : "ready";
              stepSummary = depRes.summary;
            }
          }

          // Store resolved outputs in memory for downstream stages + encrypted at rest in step row
          if (Object.keys(stepOutputs).length > 0) {
            runtimeOutputs.set(svc.id, {
              ...(runtimeOutputs.get(svc.id) ?? {}),
              ...stepOutputs,
            });
          }

          let encryptedOutputs: string | null = null;
          let wrappedDek: string | null = null;
          let kmsKeyVersion: number | null = null;
          if (Object.keys(stepOutputs).length > 0 && api.kekRing) {
            const aad = buildVaultAad({
              organizationId,
              provider: svc.provider,
              externalAccountId: svc.id,
            });
            const envEnc = encryptSecret(
              JSON.stringify(stepOutputs),
              aad,
              api.kekRing,
              api.kekVersion,
            );
            encryptedOutputs = envEnc.encryptedPayload;
            wrappedDek = envEnc.wrappedDek;
            kmsKeyVersion = envEnc.kmsKeyVersion;
          }

          const stepFinishedAt = new Date();
          const durationMs = Math.max(0, stepFinishedAt.getTime() - stepStartedAt.getTime());

          await api.db
            .update(services)
            .set({
              providerConnectionId: conn.id,
              externalId: externalResourceId,
              url: liveUrl,
              region: liveRegion,
              status: "healthy",
              provisionState: "live",
              managedByStepfield: true,
              metadata: nextMetadata,
              lastSeenAt: stepFinishedAt,
              updatedAt: stepFinishedAt,
            })
            .where(eq(services.id, svc.id));

          if (svcEnvRows.length > 0) {
            await api.db
              .update(serviceEnvVars)
              .set({ lastSyncedAt: stepFinishedAt, updatedAt: stepFinishedAt })
              .where(inArray(serviceEnvVars.id, svcEnvRows.map((v) => v.id)));
          }

          if (externalDeploymentId) {
            await api.db
              .insert(deployments)
              .values({
                id: randomUUID(),
                organizationId,
                projectId,
                serviceId: svc.id,
                stackDeployRunId: runId,
                provider: svc.provider,
                externalDeploymentId,
                origin: "stepfield",
                commitSha: null,
                commitMessage: stepSummary,
                branch: project.defaultBranch ?? "main",
                environment: project.environment,
                status: deployStatus,
                url: liveUrl,
                preview: project.environment === "preview",
                durationMs,
                startedAt: stepStartedAt,
                finishedAt: deployStatus === "ready" ? stepFinishedAt : null,
                metadata: {
                  serviceName: svc.name,
                  action: planStep.action,
                  wiredEnvCount: Object.keys(resolvedEnv).length,
                },
              })
              .onConflictDoUpdate({
                target: [
                  deployments.organizationId,
                  deployments.provider,
                  deployments.externalDeploymentId,
                ],
                set: {
                  projectId,
                  serviceId: svc.id,
                  stackDeployRunId: runId,
                  origin: "stepfield",
                  status: deployStatus,
                  url: liveUrl,
                  durationMs,
                  finishedAt: deployStatus === "ready" ? stepFinishedAt : null,
                },
              });
          }

          await api.db
            .update(stackDeploySteps)
            .set({
              status: "succeeded",
              summary: stepSummary,
              encryptedOutputs,
              wrappedDek,
              kmsKeyVersion,
              externalResourceId,
              externalDeploymentId,
              finishedAt: stepFinishedAt,
            })
            .where(eq(stackDeploySteps.id, stepId));

          await recordAuditEvent(api.db, {
            organizationId,
            actorUserId: triggeredByUserId ?? undefined,
            actorType: triggeredByUserId ? "user" : "system",
            actorId: triggeredByUserId ?? "stack-deployer",
            action:
              planStep.action === "provision"
                ? "service.provisioned"
                : planStep.action === "dns_record"
                  ? "dns.record.upserted"
                  : "service.deployed",
            resourceType: "service",
            resourceId: svc.id,
            metadata: {
              runId,
              projectId,
              provider: svc.provider,
              wiredEnvKeys: Object.keys(resolvedEnv),
              externalResourceId,
            },
          });

          api.events.publish(
            makeStreamEvent(organizationId, "stack.step.updated", {
              runId,
              projectId,
              stepId,
              serviceId: svc.id,
              provider: svc.provider,
              status: "succeeded",
            }),
          );
          api.events.publish(
            makeStreamEvent(organizationId, "deployment.updated", {
              projectId,
              serviceId: svc.id,
              provider: svc.provider,
              origin: "stepfield",
            }),
          );
          api.events.publish(
            makeStreamEvent(organizationId, "topology.updated", { projectId }),
          );

          succeededCount++;
          return true;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          failedCount++;
          firstError ??= message;
          const failAt = new Date();
          await Promise.all([
            api.db
              .update(stackDeploySteps)
              .set({ status: "failed", summary: message, finishedAt: failAt })
              .where(eq(stackDeploySteps.id, stepId)),
            api.db
              .update(services)
              .set({ provisionState: "failed", status: "down", updatedAt: failAt })
              .where(eq(services.id, svc.id)),
          ]);
          api.events.publish(
            makeStreamEvent(organizationId, "stack.step.updated", {
              runId,
              projectId,
              stepId,
              serviceId: svc.id,
              provider: svc.provider,
              status: "failed",
              error: message,
            }),
          );
          return false;
        }
      }),
    );

    // Halt downstream stages if an upstream dependency stage failed
    if (stageResults.some((ok) => !ok)) {
      break;
    }
  }

  // Mark any untouched remaining pending steps as skipped
  await api.db
    .update(stackDeploySteps)
    .set({ status: "skipped", summary: "Skipped due to upstream stage failure." })
    .where(and(eq(stackDeploySteps.runId, runId), eq(stackDeploySteps.status, "pending")));

  const finalStatus =
    failedCount === 0
      ? "succeeded"
      : succeededCount > 0
        ? "partial"
        : "failed";
  const finishedAt = new Date();
  await api.db
    .update(stackDeployRuns)
    .set({
      status: finalStatus,
      errorMessage: firstError,
      finishedAt,
    })
    .where(eq(stackDeployRuns.id, runId));

  api.events.publish(
    makeStreamEvent(organizationId, "stack.run.updated", {
      runId,
      projectId,
      status: finalStatus,
    }),
  );

  return {
    ok: finalStatus === "succeeded",
    runId,
    summary:
      finalStatus === "succeeded"
        ? `Deployed ${succeededCount} service${succeededCount === 1 ? "" : "s"} across your connected accounts.`
        : (firstError ?? `Stack deploy finished with status "${finalStatus}".`),
  };
}
