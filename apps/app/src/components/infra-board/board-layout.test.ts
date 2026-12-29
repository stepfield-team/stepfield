import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BoardEdge, BoardNode } from "@stepfield/contracts";
import { Position } from "@xyflow/react";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  computeClusterSpawnPositions,
  computeSmartAutoLayout,
  repairNodeOverlaps,
} from "./board-layout";
import {
  buildSmartBoardEdgePath,
  getClampedFloatingEndpoints,
  type MeasuredNodeBox,
} from "./floating-edge-routing";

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
    url: null,
    region: null,
    latestCommitSha: null,
    latestDeploymentStatus: null,
    latestDeploymentAt: null,
    positionX: null,
    positionY: null,
    attachedLabel: null,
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
      { id: "e1", source: "web", target: "api", edgeKind: "connects" },
      { id: "e2", source: "api", target: "pg", edgeKind: "connects" },
      { id: "e3", source: "api", target: "redis", edgeKind: "connects" },
    ];

    const laid = computeSmartAutoLayout(nodes, edges);
    const byId = new Map(laid.map((p) => [p.id, p]));

    const web = byId.get("web")!;
    const api = byId.get("api")!;
    const pg = byId.get("pg")!;
    const redis = byId.get("redis")!;

    assert.ok(web.x < api.x, "Frontend should sit left of Backend API");
    assert.ok(api.x < pg.x, "Backend API should sit left of Database");
    assert.equal(pg.x, redis.x, "Database and Cache share the Data tier column");
    assert.ok(pg.y < redis.y, "Database sits cleanly above Redis cache");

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
      { id: "b", x: 120, y: 120 },
      { id: "c", x: 900, y: 100 },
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

  it("spawns newly added blocks right next to an existing shifted cluster instead of origin", () => {
    const existing = [
      { id: "web", kind: "fullstack" as const, x: 1800, y: 1200 },
      { id: "api", kind: "api" as const, x: 2160, y: 1200 },
    ];
    const newlyAdded = [
      makeNode("pg", "database", "stepfield-postgres"),
      makeNode("worker", "worker", "stepfield-worker"),
    ];

    const spawned = computeClusterSpawnPositions(newlyAdded, existing, []);
    const byId = new Map(spawned.map((p) => [p.id, p]));
    const pg = byId.get("pg")!;
    const worker = byId.get("worker")!;

    assert.ok(Math.abs(worker.x - 2160) <= 40, `Expected worker near api X, got ${worker.x}`);
    assert.ok(worker.y > 1200 && worker.y <= 1450, `Expected worker right below api, got ${worker.y}`);
    assert.ok(pg.x > 2160 && pg.x <= 2600, `Expected pg snug right of api, got ${pg.x}`);
    assert.ok(Math.abs(pg.y - 1200) <= 40, `Expected pg vertically aligned with cluster, got ${pg.y}`);
  });
});

describe("Infra Board measured-border endpoints & obstacle-avoiding smart routing", () => {
  const mkBox = (id: string, x: number, y: number, w = 256, h = 104): MeasuredNodeBox => ({
    id,
    x,
    y,
    width: w,
    height: h,
  });

  it("attaches flush to exact measured card borders with zero vertical gap", () => {
    const redis = mkBox("redis", 360, 260, 256, 104);
    const pg = mkBox("pg", 360, 460, 256, 104);
    const ep = getClampedFloatingEndpoints(redis, pg);

    assert.equal(ep.sourcePosition, Position.Bottom);
    assert.equal(ep.targetPosition, Position.Top);
    assert.equal(ep.sourceY, 260 + 104, "Source dot must sit flush on Redis exact bottom edge (364)");
    assert.equal(ep.targetY, 460, "Target dot must sit flush on Postgres exact top edge (460)");
    assert.equal(ep.sourceX, ep.targetX, "Aligned stacked cards share exact X axis");
  });

  it("snaps aligned row cards cleanly horizontal regardless of direction", () => {
    const web = mkBox("web", 40, 40, 256, 144);
    const app = mkBox("app", 360, 40, 256, 144);

    const fwd = getClampedFloatingEndpoints(web, app);
    assert.equal(fwd.sourcePosition, Position.Right);
    assert.equal(fwd.targetPosition, Position.Left);
    assert.equal(fwd.sourceX, 40 + 256);
    assert.equal(fwd.targetX, 360);
    assert.equal(fwd.sourceY, fwd.targetY);

    const rev = getClampedFloatingEndpoints(app, web);
    assert.equal(rev.sourcePosition, Position.Left);
    assert.equal(rev.targetPosition, Position.Right);
    assert.equal(rev.sourceX, 360);
    assert.equal(rev.targetX, 40 + 256);
  });

  it("keeps redis -> stepfield-api completely clear of stepfield-app", () => {
    const web = mkBox("web", 40, 40, 256, 144);
    const app = mkBox("app", 360, 40, 256, 144);
    const api = mkBox("api", 700, 40, 256, 144);
    const redis = mkBox("redis", 360, 260, 256, 104);
    const inngest = mkBox("inngest", 700, 260, 256, 104);
    const pg = mkBox("pg", 360, 460, 256, 104);
    const all = [web, app, api, redis, inngest, pg];

    const ep = getClampedFloatingEndpoints(redis, api);
    assert.equal(ep.sourceY, 260, "Exits flush on Redis top border");
    assert.equal(ep.targetY, 40 + 144, "Enters flush on API bottom border");

    const routed = buildSmartBoardEdgePath(ep, all, redis.id, api.id);
    assert.ok(routed.path.length > 0);
    for (const [px, py] of routed.waypoints) {
      const insideApp =
        px > app.x && px < app.x + app.width && py > app.y && py < app.y + app.height;
      assert.equal(insideApp, false, `Point (${px}, ${py}) must never pass through stepfield-app`);
    }
  });

  it("detours cleanly around a blocking card when a direct line would cut through it", () => {
    const web = mkBox("web", 40, 40, 256, 144);
    const app = mkBox("app", 360, 40, 256, 144);
    const api = mkBox("api", 700, 40, 256, 144);
    const all = [web, app, api];

    const ep = getClampedFloatingEndpoints(web, api);
    const routed = buildSmartBoardEdgePath(ep, all, web.id, api.id);

    assert.equal(routed.wasDetoured, true, "Direct line across stepfield-app must trigger obstacle detour");
    assert.ok(routed.waypoints.length >= 4, "Detour must step cleanly around obstacle");
    for (const [px, py] of routed.waypoints) {
      const insideApp =
        px > app.x && px < app.x + app.width && py > app.y && py < app.y + app.height;
      assert.equal(insideApp, false, `Detour waypoint (${px}, ${py}) must never enter stepfield-app`);
    }
  });
});
