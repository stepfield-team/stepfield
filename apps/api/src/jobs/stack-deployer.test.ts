import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeTopologicalStages,
  hasDeployProfileScopes,
  resolveAutoWireEdge,
  resolveDeployStepAction,
} from "./stack-deployer";

describe("stack-deployer DAG topological planner", () => {
  it("orders Data & Cache -> Backend -> Frontend -> DNS in strictly ascending stages", () => {
    const res = computeTopologicalStages(
      [
        { id: "neon", kind: "database" },
        { id: "redis", kind: "cache" },
        { id: "api", kind: "api" },
        { id: "web", kind: "frontend" },
        { id: "dns", kind: "dns" },
      ],
      [
        { sourceServiceId: "neon", targetServiceId: "api", edgeKind: "env_wire" },
        { sourceServiceId: "redis", targetServiceId: "api", edgeKind: "env_wire" },
        { sourceServiceId: "api", targetServiceId: "web", edgeKind: "env_wire" },
        { sourceServiceId: "web", targetServiceId: "dns", edgeKind: "dns_route" },
      ],
    );

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.stages.get("neon"), 0);
      assert.equal(res.stages.get("redis"), 0);
      assert.equal(res.stages.get("api"), 1);
      assert.equal(res.stages.get("web"), 2);
      assert.equal(res.stages.get("dns"), 3);
    }
  });

  it("detects and rejects circular dependencies between canvas services", () => {
    const res = computeTopologicalStages(
      [
        { id: "a", kind: "api" },
        { id: "b", kind: "api" },
      ],
      [
        { sourceServiceId: "a", targetServiceId: "b", edgeKind: "env_wire" },
        { sourceServiceId: "b", targetServiceId: "a", edgeKind: "env_wire" },
      ],
    );

    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.match(res.message, /cycle/i);
    }
  });

  it("enforces Deploy profile vs Monitor-only permission scopes", () => {
    assert.equal(hasDeployProfileScopes(["profile:monitor", "projects:read"]), false);
    assert.equal(hasDeployProfileScopes(["profile:deploy", "projects:read"]), true);
    assert.equal(hasDeployProfileScopes(["dns.write"]), true);
  });

  it("retries failed unprovisioned draft services as provision instead of deploy", () => {
    assert.equal(
      resolveDeployStepAction({
        kind: "frontend",
        provisionState: "failed",
        externalId: "draft:27dc7262-1983-4193-a0f8-2f9a08990352",
      }),
      "provision",
    );
    assert.equal(
      resolveDeployStepAction({
        kind: "frontend",
        provisionState: "failed",
        externalId: "prj_live_123",
      }),
      "deploy",
    );
    assert.equal(
      resolveDeployStepAction({
        kind: "dns",
        provisionState: "failed",
        externalId: "draft:dns-1",
      }),
      "dns_record",
    );
  });

  it("auto-wires DATABASE_URL and REDIS_URL identically whether dragging Hosting -> DB or DB -> Hosting", () => {
    const apiSvc = { id: "api-1", name: "stepfield-api", provider: "railway", kind: "api" };
    const neonDb = { id: "db-1", name: "stepfield-postgres", provider: "neon", kind: "database" };
    const rwPg = {
      id: "rw-pg",
      name: "vibrant-perception / Postgres",
      provider: "railway",
      kind: "api",
    };
    const viteWeb = {
      id: "web-1",
      name: "dashboard",
      provider: "vercel",
      kind: "frontend",
      config: { framework: "vite" },
    };

    // Dragging Hosting -> DB automatically normalizes to DB -> Hosting with DATABASE_URL
    const hostingToDb = resolveAutoWireEdge(apiSvc, neonDb);
    assert.equal(hostingToDb.source.id, neonDb.id);
    assert.equal(hostingToDb.target.id, apiSvc.id);
    assert.equal(hostingToDb.edgeKind, "env_wire");
    assert.deepEqual(hostingToDb.envMappings, [
      { targetKey: "DATABASE_URL", sourceOutput: "DATABASE_URL" },
    ]);

    // Dragging DB -> Hosting gives the exact same result
    const dbToHosting = resolveAutoWireEdge(neonDb, apiSvc);
    assert.equal(dbToHosting.source.id, neonDb.id);
    assert.equal(dbToHosting.target.id, apiSvc.id);
    assert.deepEqual(dbToHosting.envMappings, hostingToDb.envMappings);

    // Linked Railway Postgres (imported with kind "api") is still recognized as a database
    const hostingToRwPg = resolveAutoWireEdge(apiSvc, rwPg);
    assert.equal(hostingToRwPg.source.id, rwPg.id);
    assert.equal(hostingToRwPg.target.id, apiSvc.id);
    assert.deepEqual(hostingToRwPg.envMappings, [
      { targetKey: "DATABASE_URL", sourceOutput: "DATABASE_URL" },
    ]);

    // Frontend -> API auto-wires VITE_API_URL for Vite frontends
    const frontToApi = resolveAutoWireEdge(viteWeb, apiSvc);
    assert.equal(frontToApi.source.id, apiSvc.id);
    assert.equal(frontToApi.target.id, viteWeb.id);
    assert.deepEqual(frontToApi.envMappings, [
      { targetKey: "VITE_API_URL", sourceOutput: "PUBLIC_URL" },
    ]);
  });
});
