import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BoardEdge, BoardNode } from "@stepfield/contracts";
import { Position } from "@xyflow/react";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  computeClusterSpawnPositions,
  computeSmartAutoLayout,
  estimateCardHeight,
  repairNodeOverlaps,
} from "./board-layout";
import {
  buildSmartBoardEdgePath,
  getCardinalAnchor,
  getClampedFloatingEndpoints,
  routeBoardEdges,
  type BoardEdgeInput,
  type MeasuredNodeBox,
} from "./floating-edge-routing";

function makeNode(
  id: string,
  kind: BoardNode["kind"],
  label = id,
  extra?: Partial<BoardNode>,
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
    ...extra,
  };
}

/**
 * Verifies an orthogonal waypoint polyline never makes a 180-degree hairpin reversal
 * and never slices through the interior of ANY node box (including source & target).
 */
function assertCleanRouteGeometry(
  edgeId: string,
  waypoints: ReadonlyArray<[number, number]>,
  allBoxes: readonly MeasuredNodeBox[],
) {
  assert.ok(waypoints.length >= 2, `${edgeId}: expected at least 2 waypoints`);

  // 1. Check zero 180-degree hairpin reversals between consecutive segments
  for (let i = 1; i < waypoints.length - 1; i++) {
    const a = waypoints[i - 1]!;
    const b = waypoints[i]!;
    const c = waypoints[i + 1]!;
    const v1x = b[0] - a[0];
    const v1y = b[1] - a[1];
    const v2x = c[0] - b[0];
    const v2y = c[1] - b[1];
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 0.5 || len2 < 0.5) continue;
    const cosAngle = (v1x * v2x + v1y * v2y) / (len1 * len2);
    assert.ok(
      cosAngle > -0.95,
      `${edgeId}: detected 180-degree hairpin at waypoint ${i} (${b[0]}, ${b[1]})`,
    );
  }

  // 2. Check no segment passes through the interior of ANY card box (including source & target!)
  const eps = 1.5;
  for (let i = 0; i < waypoints.length - 1; i++) {
    const [x1, y1] = waypoints[i]!;
    const [x2, y2] = waypoints[i + 1]!;
    const samples = 12;
    for (let s = 1; s < samples; s++) {
      const t = s / samples;
      const px = x1 + (x2 - x1) * t;
      const py = y1 + (y2 - y1) * t;
      for (const box of allBoxes) {
        const inside =
          px > box.x + eps &&
          px < box.x + box.width - eps &&
          py > box.y + eps &&
          py < box.y + box.height - eps;
        assert.equal(
          inside,
          false,
          `${edgeId}: segment ${i} (${x1},${y1})->(${x2},${y2}) pierced interior of node "${box.id}" at (${px.toFixed(1)}, ${py.toFixed(1)})`,
        );
      }
    }
  }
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

  it("leaves generous vertical channels even for tall compute cards with repo badges", () => {
    const nodes: BoardNode[] = [
      makeNode("a1", "api", "anilight-api", { repoFullName: "org/api" }),
      makeNode("a2", "api", "api-proxy", { repoFullName: "org/proxy" }),
      makeNode("w1", "worker", "sh-pipeline", { repoFullName: "org/pipeline" }),
      makeNode("q1", "queue", "inngest"),
    ];
    const laid = computeSmartAutoLayout(nodes, []);
    const byX = new Map<number, typeof laid>();
    for (const item of laid) {
      const col = byX.get(item.x) ?? [];
      col.push(item);
      byX.set(item.x, col);
    }
    assert.equal(byX.size, 2, "Expected API and worker/queue in two distinct columns");
    for (const col of byX.values()) {
      const sorted = [...col].sort((a, b) => a.y - b.y);
      for (let i = 1; i < sorted.length; i++) {
        const prevNode = nodes.find((n) => n.id === sorted[i - 1]!.id)!;
        const gap = sorted[i]!.y - (sorted[i - 1]!.y + estimateCardHeight(prevNode));
        assert.ok(gap >= 40, `Expected >=40px vertical channel between stacked cards, got ${gap}px`);
      }
    }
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

    assert.ok(worker.x > 2160 && worker.x <= 2600, `Expected worker in tier right of api, got ${worker.x}`);
    assert.ok(Math.abs(worker.y - 1200) <= 40, `Expected worker vertically aligned with cluster, got ${worker.y}`);
    assert.ok(pg.x > worker.x && pg.x <= 3000, `Expected pg right of worker tier, got ${pg.x}`);
    assert.ok(Math.abs(pg.y - 1200) <= 40, `Expected pg vertically aligned with cluster, got ${pg.y}`);
  });
});

describe("Infra Board cardinal anchors, visibility-graph routing & parallel lane nudging", () => {
  const mkBox = (id: string, x: number, y: number, w = 256, h = 104): MeasuredNodeBox => ({
    id,
    x,
    y,
    width: w,
    height: h,
  });

  it("attaches strictly to exact cardinal handle midpoints with zero vertical gap", () => {
    const redis = mkBox("redis", 360, 260, 256, 104);
    const pg = mkBox("pg", 360, 460, 256, 104);
    const ep = getClampedFloatingEndpoints(redis, pg, [redis, pg]);

    assert.equal(ep.sourcePosition, Position.Bottom);
    assert.equal(ep.targetPosition, Position.Top);
    assert.deepEqual([ep.sourceX, ep.sourceY], getCardinalAnchor(redis, Position.Bottom));
    assert.deepEqual([ep.targetX, ep.targetY], getCardinalAnchor(pg, Position.Top));
    assert.equal(ep.sourceX, ep.targetX, "Aligned stacked cards share exact center X axis");
  });

  it("snaps horizontally separated cards strictly Right -> Left / Left -> Right at center Y", () => {
    const web = mkBox("web", 40, 40, 256, 144);
    const app = mkBox("app", 360, 40, 256, 144);

    const fwd = getClampedFloatingEndpoints(web, app, [web, app]);
    assert.equal(fwd.sourcePosition, Position.Right);
    assert.equal(fwd.targetPosition, Position.Left);
    assert.deepEqual([fwd.sourceX, fwd.sourceY], getCardinalAnchor(web, Position.Right));
    assert.deepEqual([fwd.targetX, fwd.targetY], getCardinalAnchor(app, Position.Left));

    const rev = getClampedFloatingEndpoints(app, web, [web, app]);
    assert.equal(rev.sourcePosition, Position.Left);
    assert.equal(rev.targetPosition, Position.Right);
    assert.deepEqual([rev.sourceX, rev.sourceY], getCardinalAnchor(app, Position.Left));
    assert.deepEqual([rev.targetX, rev.targetY], getCardinalAnchor(web, Position.Right));
  });

  it("routes diagonal cross-column cards (redis -> api) cleanly up the inter-column gutter", () => {
    const web = mkBox("web", 40, 40, 256, 144);
    const app = mkBox("app", 360, 40, 256, 144);
    const api = mkBox("api", 700, 40, 256, 144);
    const redis = mkBox("redis", 360, 260, 256, 104);
    const inngest = mkBox("inngest", 700, 260, 256, 104);
    const pg = mkBox("pg", 360, 460, 256, 104);
    const all = [web, app, api, redis, inngest, pg];

    const ep = getClampedFloatingEndpoints(redis, api, all);
    assert.equal(ep.sourcePosition, Position.Right);
    assert.equal(ep.targetPosition, Position.Left);

    const routed = buildSmartBoardEdgePath(ep, all, redis.id, api.id);
    assertCleanRouteGeometry("redis->api", routed.waypoints, all);
  });

  it("detours cleanly around a blocking middle card without piercing it", () => {
    const web = mkBox("web", 40, 40, 256, 144);
    const app = mkBox("app", 360, 40, 256, 144);
    const api = mkBox("api", 700, 40, 256, 144);
    const all = [web, app, api];

    const ep = getClampedFloatingEndpoints(web, api, all);
    const routed = buildSmartBoardEdgePath(ep, all, web.id, api.id);

    assert.equal(routed.wasDetoured, true, "Direct line across app must route around it");
    assertCleanRouteGeometry("web->api", routed.waypoints, all);
  });

  it("routes the 10-node AniLight topology cleanly with zero hairpins, zero card piercing, deduplicated sockets, and nudged lanes", () => {
    // Reproduces the exact tightly-stacked AniLight topology from production screenshots
    const boxes: MeasuredNodeBox[] = [
      mkBox("web", 80, 360, 256, 148),
      mkBox("api", 500, 40, 256, 148),
      mkBox("proxy", 500, 210, 256, 148),
      mkBox("pipeline", 500, 380, 256, 148),
      mkBox("transmission", 500, 550, 256, 148),
      mkBox("inngest", 500, 720, 256, 108),
      mkBox("redis", 920, 210, 256, 108),
      mkBox("pgbouncer", 920, 380, 256, 108),
      mkBox("postgres", 920, 550, 256, 108),
      mkBox("umami", 1340, 380, 256, 108),
    ];

    const edges: BoardEdgeInput[] = [
      { id: "web->api", source: "web", target: "api" },
      { id: "web->proxy", source: "web", target: "proxy" },
      { id: "web->pipeline", source: "web", target: "pipeline" },
      { id: "web->transmission", source: "web", target: "transmission" },
      { id: "api->redis", source: "api", target: "redis" },
      { id: "api->pgbouncer", source: "api", target: "pgbouncer" },
      { id: "proxy->redis", source: "proxy", target: "redis" },
      { id: "proxy->pgbouncer", source: "proxy", target: "pgbouncer" },
      { id: "pipeline->pgbouncer", source: "pipeline", target: "pgbouncer" },
      { id: "transmission->pgbouncer", source: "transmission", target: "pgbouncer" },
      { id: "transmission->postgres", source: "transmission", target: "postgres" },
      { id: "pgbouncer->postgres", source: "pgbouncer", target: "postgres" },
      { id: "umami->postgres", source: "umami", target: "postgres" },
      // Same-column non-adjacent connections that previously created paperclip hairpins on `inngest`
      { id: "inngest->api", source: "inngest", target: "api" },
      { id: "inngest->pipeline", source: "inngest", target: "pipeline" },
      { id: "inngest->pgbouncer", source: "inngest", target: "pgbouncer" },
    ];

    for (const style of ["orthogonal", "curved"] as const) {
      const routedMap = routeBoardEdges(boxes, edges, style);
      assert.equal(routedMap.size, edges.length, `All edges must be routed in ${style} mode`);

      // 1. Verify anchor alignment: exact cardinal midpoint for orthogonal,
      //    sorted fanned pins flush on the card border for smart curved mode.
      const boxById = new Map(boxes.map((b) => [b.id, b]));
      for (const e of edges) {
        const r = routedMap.get(e.id)!;
        const sBox = boxById.get(e.source)!;
        const tBox = boxById.get(e.target)!;
        if (style === "orthogonal") {
          assert.deepEqual(
            [r.endpoints.sourceX, r.endpoints.sourceY],
            getCardinalAnchor(sBox, r.endpoints.sourcePosition),
            `${e.id} (${style}): source must align strictly to cardinal handle midpoint`,
          );
          assert.deepEqual(
            [r.endpoints.targetX, r.endpoints.targetY],
            getCardinalAnchor(tBox, r.endpoints.targetPosition),
            `${e.id} (${style}): target must align strictly to cardinal handle midpoint`,
          );
        } else {
          const baseSrc = getCardinalAnchor(sBox, r.endpoints.sourcePosition);
          const baseTgt = getCardinalAnchor(tBox, r.endpoints.targetPosition);
          if (r.endpoints.sourcePosition === Position.Left || r.endpoints.sourcePosition === Position.Right) {
            assert.equal(r.endpoints.sourceX, baseSrc[0]);
            assert.ok(r.endpoints.sourceY > sBox.y && r.endpoints.sourceY < sBox.y + sBox.height);
          } else {
            assert.equal(r.endpoints.sourceY, baseSrc[1]);
            assert.ok(r.endpoints.sourceX > sBox.x && r.endpoints.sourceX < sBox.x + sBox.width);
          }
          if (r.endpoints.targetPosition === Position.Left || r.endpoints.targetPosition === Position.Right) {
            assert.equal(r.endpoints.targetX, baseTgt[0]);
            assert.ok(r.endpoints.targetY > tBox.y && r.endpoints.targetY < tBox.y + tBox.height);
          } else {
            assert.equal(r.endpoints.targetY, baseTgt[1]);
            assert.ok(r.endpoints.targetX > tBox.x && r.endpoints.targetX < tBox.x + tBox.width);
          }
        }

        // Verify orthogonal / detoured paths have zero hairpins and zero node piercing
        if (style === "orthogonal" || r.wasDetoured) {
          assertCleanRouteGeometry(`${e.id} (${style})`, r.waypoints, boxes);
        }
      }

      // 2. Verify `inngest -> api` & `inngest -> pipeline` NEVER try to exit `Top` into `transmission`!
      const inngestApi = routedMap.get("inngest->api")!;
      assert.notEqual(
        inngestApi.endpoints.sourcePosition,
        Position.Top,
        `inngest->api (${style}) must exit laterally instead of slamming into transmission`,
      );
      const inngestPipe = routedMap.get("inngest->pipeline")!;
      assert.notEqual(
        inngestPipe.endpoints.sourcePosition,
        Position.Top,
        `inngest->pipeline (${style}) must exit laterally instead of slamming into transmission`,
      );

      // 3. Verify `umami -> postgres` exits cleanly from `umami`'s Left midpoint (not bottom corner!)
      const umamiPg = routedMap.get("umami->postgres")!;
      assert.equal(umamiPg.endpoints.sourcePosition, Position.Left);
      assert.equal(umamiPg.endpoints.targetPosition, Position.Right);

      // 4. Verify `pgbouncer -> postgres` is a crisp straight vertical drop Bottom -> Top
      const pgbPg = routedMap.get("pgbouncer->postgres")!;
      assert.equal(pgbPg.endpoints.sourcePosition, Position.Bottom);
      assert.equal(pgbPg.endpoints.targetPosition, Position.Top);
      assert.equal(pgbPg.waypoints.length, 2, "Adjacent stacked pgbouncer->postgres is razor straight");

      // 5. Verify socket counts: single shared dot in orthogonal mode, distinct fanned pins in curved mode
      const webOut = edges.filter((e) => e.source === "web");
      const webRightSocketCount = webOut.filter((e) => routedMap.get(e.id)!.renderSourceSocket).length;
      if (style === "orthogonal") {
        assert.equal(webRightSocketCount, 1, "Shared cardinal handle must render exactly 1 micro-socket");
      } else {
        assert.equal(webRightSocketCount, webOut.length, "Curved mode gives each fanned wire its own pin");
        const ys = webOut
          .map((e) => ({
            srcY: routedMap.get(e.id)!.endpoints.sourceY,
            tgtY: boxById.get(e.target)!.y + boxById.get(e.target)!.height / 2,
          }))
          .sort((a, b) => a.tgtY - b.tgtY);
        for (let i = 1; i < ys.length; i++) {
          assert.ok(ys[i]!.srcY > ys[i - 1]!.srcY, "Fanned port pins must be ordered by target Y");
        }
      }
    }

    // 6. Verify parallel lane nudging separates Col 2 -> Col 3 vertical tracks in Orthogonal mode
    const orthoMap = routeBoardEdges(boxes, edges, "orthogonal");
    const gutterVertXs = new Set<number>();
    for (const id of ["api->pgbouncer", "proxy->pgbouncer", "transmission->pgbouncer"]) {
      const r = orthoMap.get(id)!;
      for (let i = 1; i < r.waypoints.length - 2; i++) {
        const a = r.waypoints[i]!;
        const b = r.waypoints[i + 1]!;
        if (Math.abs(a[0] - b[0]) < 0.5 && a[0] > 760 && a[0] < 920) {
          gutterVertXs.add(Math.round(a[0] * 10) / 10);
        }
      }
    }
    assert.ok(
      gutterVertXs.size >= 2,
      `Expected parallel lane nudging to separate Col 2 -> Col 3 vertical tracks, got X=${[...gutterVertXs].join(",")}`,
    );
  });

  it("places proxy, api, worker/queue, db_proxy, and database/cache in distinct left-to-right tiers", () => {
    const nodes: BoardNode[] = [
      makeNode("dns", "dns"),
      makeNode("web", "frontend"),
      makeNode("proxy", "proxy"),
      makeNode("api", "api"),
      makeNode("inngest", "queue"),
      makeNode("pgbouncer", "db_proxy"),
      makeNode("postgres", "database"),
      makeNode("redis", "cache"),
      makeNode("sentry", "observability"),
    ];
    const edges: BoardEdge[] = [
      { id: "e1", source: "dns", target: "web", edgeKind: "dns_route" },
      { id: "e2", source: "web", target: "proxy", edgeKind: "connects" },
      { id: "e3", source: "proxy", target: "api", edgeKind: "connects" },
      { id: "e4", source: "api", target: "inngest", edgeKind: "connects" },
      { id: "e5", source: "api", target: "pgbouncer", edgeKind: "connects" },
      { id: "e6", source: "pgbouncer", target: "postgres", edgeKind: "connects" },
      { id: "e7", source: "api", target: "redis", edgeKind: "connects" },
      { id: "e8", source: "api", target: "sentry", edgeKind: "observes" },
    ];
    const pos = new Map(computeSmartAutoLayout(nodes, edges).map((p) => [p.id, p]));
    assert.ok(pos.get("dns")!.x < pos.get("web")!.x);
    assert.ok(pos.get("web")!.x < pos.get("proxy")!.x);
    assert.ok(pos.get("proxy")!.x < pos.get("api")!.x);
    assert.ok(pos.get("api")!.x < pos.get("inngest")!.x);
    assert.ok(pos.get("inngest")!.x < pos.get("pgbouncer")!.x);
    assert.ok(pos.get("pgbouncer")!.x < pos.get("postgres")!.x);
    assert.equal(pos.get("postgres")!.x, pos.get("redis")!.x);
    assert.ok(pos.get("postgres")!.x < pos.get("sentry")!.x);
  });
});
