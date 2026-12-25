import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeTopologicalStages,
  hasDeployProfileScopes,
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
});
