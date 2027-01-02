import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MCP_PROMPT_CATALOG,
  MCP_RESOURCE_CATALOG,
  MCP_TOOL_CATALOG,
} from "@stepfield/contracts";
import {
  agentPolicies,
  auditEvents,
  deployments,
  incidents,
  projects,
  serviceEdges,
  services,
  spendSnapshots,
} from "@stepfield/db/schema";
import type { ApiServices } from "./context";
import { handleProtectedMcpRequest } from "./mcp/server";

function createFakeDb(fixtures: {
  policy?: Record<string, unknown> | null;
  projects?: Array<Record<string, unknown>>;
  services?: Array<Record<string, unknown>>;
  edges?: Array<Record<string, unknown>>;
  deployments?: Array<Record<string, unknown>>;
  incidents?: Array<Record<string, unknown>>;
  spend?: Array<Record<string, unknown>>;
}) {
  const auditRows: Array<Record<string, unknown>> = [];

  function rowsForTable(table: unknown): Array<Record<string, unknown>> {
    if (table === agentPolicies) return fixtures.policy ? [fixtures.policy] : [];
    if (table === projects) return fixtures.projects ?? [];
    if (table === services) return fixtures.services ?? [];
    if (table === serviceEdges) return fixtures.edges ?? [];
    if (table === deployments) return fixtures.deployments ?? [];
    if (table === incidents) return fixtures.incidents ?? [];
    if (table === spendSnapshots) return fixtures.spend ?? [];
    return [];
  }

  function makeChain(table: unknown) {
    const result = rowsForTable(table);
    const chain: Record<string, unknown> = {
      where: () => chain,
      orderBy: () => chain,
      innerJoin: () => chain,
      limit: (n: number) => Promise.resolve(result.slice(0, n)),
      then: (
        onFulfilled: (value: unknown) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) => Promise.resolve(result).then(onFulfilled, onRejected),
    };
    return chain;
  }

  return {
    auditRows,
    select: () => ({
      from: (table: unknown) => makeChain(table),
    }),
    insert: (table: unknown) => ({
      values: (row: Record<string, unknown>) => {
        if (table === auditEvents) auditRows.push(row);
        return Promise.resolve();
      },
    }),
  };
}

function createFakeApi(overrides?: {
  policy?: Record<string, unknown> | null;
  clickhouseLogs?: Array<Record<string, unknown>>;
}) {
  const now = new Date("2027-01-01T12:00:00.000Z");
  const fakeDb = createFakeDb({
    policy: overrides?.policy ?? {
      id: "pol_1",
      organizationId: "org_test",
      isDefault: true,
      allowReadTools: true,
      allowedScopes: ["releases:read", "logs:read", "spend:read"],
    },
    projects: [
      {
        id: "proj_1",
        organizationId: "org_test",
        name: "Stepfield Prod",
        slug: "stepfield-prod",
        environment: "production",
        status: "active",
        repoFullName: "acme/stepfield",
        defaultBranch: "main",
        updatedAt: now,
      },
    ],
    services: [
      {
        id: "svc_api",
        organizationId: "org_test",
        projectId: "proj_1",
        providerConnectionId: "conn_1",
        provider: "render",
        externalId: "srv-api",
        name: "stepfield-api",
        kind: "api",
        status: "healthy",
        url: "https://api.example.com",
        region: "oregon",
        metadata: {
          healthCode: "ok",
          healthReason: null,
          latestCommitSha: "abc123456789",
          framework: "hono",
        },
        lastSeenAt: now,
      },
      {
        id: "svc_db",
        organizationId: "org_test",
        projectId: "proj_1",
        providerConnectionId: "conn_2",
        provider: "supabase",
        externalId: "db-main",
        name: "postgres-main",
        kind: "database",
        status: "healthy",
        url: null,
        region: "us-east-1",
        metadata: {},
        lastSeenAt: now,
      },
    ],
    edges: [
      {
        id: "edge_1",
        organizationId: "org_test",
        projectId: "proj_1",
        sourceServiceId: "svc_api",
        targetServiceId: "svc_db",
        edgeKind: "connects",
      },
    ],
    incidents: [
      {
        id: "inc_1",
        organizationId: "org_test",
        projectId: "proj_1",
        serviceId: "svc_api",
        deploymentId: null,
        severity: "warning",
        status: "open",
        source: "telemetry_spike",
        title: "Elevated p95 latency on /api/v1/checkout",
        summary: "p95 jumped from 120ms to 1900ms",
        rootCauseCommitSha: "abc1234",
        detectedAt: now,
        resolvedAt: null,
      },
    ],
    deployments: [
      {
        id: "dep_1",
        organizationId: "org_test",
        projectId: "proj_1",
        serviceId: "svc_api",
        provider: "render",
        externalDeploymentId: "rnd_1",
        origin: "provider_sync",
        commitSha: "abc123456789",
        commitMessage: "feat: checkout retries",
        branch: "main",
        environment: "production",
        status: "ready",
        url: "https://api.example.com",
        preview: false,
        durationMs: 42000,
        startedAt: now,
        finishedAt: now,
        metadata: {},
      },
    ],
    spend: [
      {
        id: "sp_1",
        organizationId: "org_test",
        projectId: "proj_1",
        provider: "render",
        currency: "USD",
        amountCents: 2500,
        breakdown: {
          planName: "Standard",
          overageCents: 400,
          statusNote: "Active",
        },
        periodStart: now,
        periodEnd: now,
      },
    ],
  });

  const api = {
    db: fakeDb,
    posthog: { capture: () => {} },
    telemetry: {
      clickhouse: {
        isConfigured: () => true,
        queryLogs: async () =>
          overrides?.clickhouseLogs ?? [
            {
              timestamp: now.toISOString(),
              level: "error",
              provider: "render",
              serviceId: "svc_api",
              serviceName: "stepfield-api",
              routePattern: "/api/v1/checkout",
              statusCode: 500,
              durationMs: 1840,
              traceId: "0123456789abcdef0123456789abcdef",
              spanId: "0123456789abcdef",
              message: "DB connection error postgres://admin:topsecret99@db.internal:5432/prod",
            },
          ],
      },
      vm: { isConfigured: () => false },
    },
  } as unknown as ApiServices;

  return { api, fakeDb };
}

async function rpc(
  api: ApiServices,
  method: string,
  params: Record<string, unknown> = {},
  scope = "releases:read logs:read spend:read",
) {
  const req = new Request("https://api.stepfield.dev/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

  const res = await handleProtectedMcpRequest(api, req, {
    sub: "usr_test",
    org_id: "org_test",
    azp: "claude-code",
    scope,
  });

  const rawText = await res.text();
  let parsed: Record<string, unknown>;
  if (rawText.startsWith("event:") || rawText.includes("\ndata:")) {
    const dataLine = rawText
      .split("\n")
      .find((line) => line.startsWith("data:"))
      ?.slice(5)
      .trim();
    parsed = JSON.parse(dataLine ?? "{}");
  } else {
    parsed = JSON.parse(rawText);
  }
  return { status: res.status, body: parsed };
}

describe("Stepfield Remote MCP Server v2.0.0", () => {
  it("rejects tokens missing org_id with 403 JSON-RPC error", async () => {
    const { api } = createFakeApi();
    const req = new Request("https://api.stepfield.dev/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const res = await handleProtectedMcpRequest(api, req, {
      sub: "usr_test",
      scope: "releases:read",
    });
    assert.equal(res.status, 403);
  });

  it("advertises v2.0.0, instructions, all 20 read-only annotated tools, 5 prompts, and 3 resources", async () => {
    const { api } = createFakeApi();

    const init = await rpc(api, "initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "test-client", version: "1.0.0" },
    });
    assert.equal(init.status, 200);
    const initResult = init.body.result as {
      serverInfo?: { name?: string; version?: string };
      instructions?: string;
      capabilities?: { tools?: unknown; prompts?: unknown; resources?: unknown };
    };
    assert.equal(initResult.serverInfo?.name, "stepfield");
    assert.equal(initResult.serverInfo?.version, "2.0.0");
    assert.ok(initResult.instructions?.includes("strictly read-only"));
    assert.ok(initResult.capabilities?.tools);
    assert.ok(initResult.capabilities?.prompts);
    assert.ok(initResult.capabilities?.resources);

    const listedTools = await rpc(api, "tools/list");
    assert.equal(listedTools.status, 200);
    const tools = (listedTools.body.result as {
      tools: Array<{
        name: string;
        annotations?: {
          readOnlyHint?: boolean;
          destructiveHint?: boolean;
          idempotentHint?: boolean;
        };
      }>;
    }).tools;
    assert.equal(tools.length, MCP_TOOL_CATALOG.length);
    const registeredNames = new Set(tools.map((t) => t.name));
    for (const item of MCP_TOOL_CATALOG) {
      assert.ok(registeredNames.has(item.name), `missing registered tool: ${item.name}`);
    }
    for (const tool of tools) {
      assert.equal(tool.annotations?.readOnlyHint, true, `${tool.name} missing readOnlyHint`);
      assert.equal(tool.annotations?.destructiveHint, false, `${tool.name} missing destructiveHint=false`);
      assert.equal(tool.annotations?.idempotentHint, true, `${tool.name} missing idempotentHint`);
    }

    const listedPrompts = await rpc(api, "prompts/list");
    const prompts = (listedPrompts.body.result as { prompts: Array<{ name: string }> }).prompts;
    assert.equal(prompts.length, MCP_PROMPT_CATALOG.length);

    const gotPrompt = await rpc(api, "prompts/get", {
      name: "investigate_incident",
      arguments: { projectId: "proj_1", symptom: "5xx spike" },
    });
    const promptMessages = (gotPrompt.body.result as {
      messages: Array<{ content: { text: string } }>;
    }).messages;
    assert.ok(promptMessages[0]?.content.text.includes("stepfield_correlate_incident"));
    assert.ok(promptMessages[0]?.content.text.includes("stepfield_commit_changes"));

    const listedResources = await rpc(api, "resources/list");
    const resources = (listedResources.body.result as { resources: Array<{ uri: string }> }).resources;
    assert.equal(resources.length, MCP_RESOURCE_CATALOG.length);

    const readSummary = await rpc(api, "resources/read", {
      uri: "stepfield://workspace/summary",
    });
    const summaryText = (readSummary.body.result as {
      contents: Array<{ text: string }>;
    }).contents[0]?.text;
    assert.ok(summaryText);
    const summaryJson = JSON.parse(summaryText) as {
      serviceHealth: { total: number; healthy: number };
      openIncidents: unknown[];
    };
    assert.equal(summaryJson.serviceHealth.total, 2);
    assert.equal(summaryJson.openIncidents.length, 1);
  });

  it("executes topology (with edges), ClickHouse-first logs_tail (with redaction), spend breakdown, and scope checks", async () => {
    const { api, fakeDb } = createFakeApi();

    // 1. stepfield_topology_get includes service_edges & metadata health fields
    const topoRes = await rpc(api, "tools/call", {
      name: "stepfield_topology_get",
      arguments: {},
    });
    const topoText = (topoRes.body.result as { content: Array<{ text: string }> }).content[0]?.text;
    const topo = JSON.parse(topoText ?? "{}") as {
      serviceCount: number;
      edgeCount: number;
      edges: Array<{ sourceName: string; targetName: string; edgeKind: string }>;
      services: Array<{ name: string; latestCommitSha: string | null }>;
    };
    assert.equal(topo.serviceCount, 2);
    assert.equal(topo.edgeCount, 1);
    assert.equal(topo.edges[0]?.sourceName, "stepfield-api");
    assert.equal(topo.edges[0]?.targetName, "postgres-main");
    assert.equal(topo.services[0]?.latestCommitSha, "abc1234");

    // 2. stepfield_logs_tail queries ClickHouse first and scrubs database credentials
    const logsRes = await rpc(api, "tools/call", {
      name: "stepfield_logs_tail",
      arguments: { level: "error", limit: 10 },
    });
    const logsText = (logsRes.body.result as { content: Array<{ text: string }> }).content[0]?.text;
    assert.ok(logsText);
    assert.equal(logsText.includes("topsecret99"), false, "secret password leaked in MCP logs!");
    const logsPayload = JSON.parse(logsText) as {
      source: string;
      logs: Array<{ traceId: string; statusCode: number }>;
    };
    assert.equal(logsPayload.source, "clickhouse");
    assert.equal(logsPayload.logs[0]?.statusCode, 500);
    assert.equal(logsPayload.logs[0]?.traceId, "0123456789abcdef0123456789abcdef");

    // 3. stepfield_spend_summary includes breakdown
    const spendRes = await rpc(api, "tools/call", {
      name: "stepfield_spend_summary",
      arguments: {},
    });
    const spendText = (spendRes.body.result as { content: Array<{ text: string }> }).content[0]?.text;
    const spend = JSON.parse(spendText ?? "{}") as {
      totalCents: number;
      snapshots: Array<{ breakdown: { planName: string; overageCents: number } }>;
    };
    assert.equal(spend.totalCents, 2500);
    assert.equal(spend.snapshots[0]?.breakdown.planName, "Standard");
    assert.equal(spend.snapshots[0]?.breakdown.overageCents, 400);

    // 4. Scope enforcement blocks spend tool when spend:read is absent
    const deniedRes = await rpc(
      api,
      "tools/call",
      { name: "stepfield_spend_summary", arguments: {} },
      "releases:read logs:read",
    );
    const denied = deniedRes.body.result as {
      isError?: boolean;
      content: Array<{ text: string }>;
    };
    assert.equal(denied.isError, true);
    assert.ok(denied.content[0]?.text.includes("spend:read"));

    // 5. Audit events recorded for authorized agent calls
    assert.ok(fakeDb.auditRows.length >= 3);
  });

  it("enforces per-client MCP rate limiting with HTTP 429 and Retry-After", async () => {
    const { api } = createFakeApi();
    const rateLimitedApi = {
      ...api,
      redis: {
        incr: async () => 121,
        expire: async () => 1,
      },
    } as unknown as ApiServices;

    const res = await rpc(rateLimitedApi, "tools/list");
    assert.equal(res.status, 429);
    const errObj = res.body.error as { code?: number; message?: string };
    assert.equal(errObj.code, -32029);
    assert.ok(errObj.message?.includes("rate limit"));
  });
});
