import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BoardEdge, BoardNode } from "@stepfield/contracts";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  computeSmartAutoLayout,
  repairNodeOverlaps,
} from "./board-layout";

function makeNode(
  id: string,
  kind: BoardNode["kind"],
  label = id,
): BoardNode {
  return {
    id,
    label,
    provider: "vercel",
    kind,
    status: "healthy",
    provisionState: "live",
    managedByStepfield: true,
    url: null,
    region: null,
    latestCommitSha: null,
    latestDeploymentStatus: null,
    latestDeploymentAt: null,
    positionX: null,
    positionY: null,
    attachedLabel: null,
    envVarCount: 0,
    config: {},
    accountLabel: null,
  };
}

describe("Infra Board smart auto-layout & overlap repair", () => {
  it("arranges Frontend -> Backend -> Database/Cache strictly left-to-right and vertically centered", () => {
    const nodes: BoardNode[] = [
      makeNode("pg", "database", "stepfield-postgres"),
      makeNode("redis", "cache", "stepfield-redis"),
      makeNode("api", "api", "stepfield-api"),
      makeNode("web", "frontend", "stepfield-web"),
    ];
    const edges: BoardEdge[] = [
      { id: "e1", source: "web", target: "api", edgeKind: "env_wire", envMappings: [] },
      { id: "e2", source: "api", target: "pg", edgeKind: "env_wire", envMappings: [] },
      { id: "e3", source: "api", target: "redis", edgeKind: "env_wire", envMappings: [] },
    ];

    const laid = computeSmartAutoLayout(nodes, edges);
    const byId = new Map(laid.map((p) => [p.id, p]));

    const web = byId.get("web")!;
    const api = byId.get("api")!;
    const pg = byId.get("pg")!;
    const redis = byId.get("redis")!;

    // Strictly left-to-right tiers (compacted: no empty tier 0 gap!)
    assert.ok(web.x < api.x, "Frontend should sit left of Backend API");
    assert.ok(api.x < pg.x, "Backend API should sit left of Database");
    assert.equal(pg.x, redis.x, "Database and Cache share the Data tier column");
    assert.ok(pg.y < redis.y, "Database sits cleanly above Redis cache");

    // Single-node columns centered vertically relative to the 2-node Data column
    const dataMidY = (pg.y + redis.y) / 2;
    assert.ok(Math.abs(web.y - dataMidY) <= 20);
    assert.ok(Math.abs(api.y - dataMidY) <= 20);
  });

  it("places DNS/Repo entry column left of Frontend when present", () => {
    const nodes: BoardNode[] = [
      makeNode("dns", "dns", "app.stepfield.dev"),
      makeNode("web", "frontend", "stepfield-web"),
      makeNode("api", "api", "stepfield-api"),
    ];
    const laid = computeSmartAutoLayout(nodes, []);
    const byId = new Map(laid.map((p) => [p.id, p]));
    assert.ok(byId.get("dns")!.x < byId.get("web")!.x);
    assert.ok(byId.get("web")!.x < byId.get("api")!.x);
  });

  it("repairs overlapping cards without disturbing well-separated cards", () => {
    const input = [
      { id: "a", x: 100, y: 100 },
      { id: "b", x: 120, y: 120 }, // overlaps a
      { id: "c", x: 900, y: 100 }, // untouched
    ];
    const { positions, repairedCount } = repairNodeOverlaps(input);
    assert.ok(repairedCount > 0);
    const byId = new Map(positions.map((p) => [p.id, p]));
    const a = byId.get("a")!;
    const b = byId.get("b")!;
    const c = byId.get("c")!;

    const separated =
      Math.abs(a.x - b.x) >= CARD_WIDTH || Math.abs(a.y - b.y) >= CARD_HEIGHT;
    assert.equal(separated, true);
    assert.deepEqual(c, { id: "c", x: 900, y: 100 });
  });
});
