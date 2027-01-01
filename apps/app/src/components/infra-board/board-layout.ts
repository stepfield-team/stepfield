import type { BoardEdge, BoardNode } from "@stepfield/contracts";

export const CARD_WIDTH = 256;
export const CARD_HEIGHT = 116;
export const COLUMN_STRIDE = 380;
export const ROW_STRIDE = 200;
export const VERTICAL_GAP = 56;
export const ORIGIN_X = 120;
export const ORIGIN_Y = 100;
const GRID_SIZE = 20;

export function snapToGrid20(value: number): number {
  return Math.round(value / GRID_SIZE) * GRID_SIZE;
}

/**
 * Estimates real rendered card height based on optional repo badge and status alert rows
 * so auto-layout and overlap repair always leave breathable routing channels between rows.
 */
export function estimateCardHeight(node: BoardNode): number {
  let height = 112;
  const isCompute =
    node.kind === "frontend" ||
    node.kind === "fullstack" ||
    node.kind === "proxy" ||
    node.kind === "api" ||
    node.kind === "worker";
  if (isCompute && node.repoFullName) {
    height += 36;
  }
  if (node.statusReason && (node.status === "down" || node.status === "degraded")) {
    height += 32;
  }
  return height;
}

/**
 * Ideal production architecture tiers (left -> right; empty tiers collapse automatically):
 *   0: Entry & Source (Custom Domains / DNS, GitHub Repo)
 *   1: Edge & Frontend (Web Apps / Fullstack Sites)
 *   2: API Proxy / Gateway (Nginx, Traefik, Caddy, Envoy, Kong)
 *   3: Backend APIs
 *   4: Workers & Durable Queues (Inngest, Trigger.dev, cron/background workers)
 *   5: DB Connection Poolers (PgBouncer, Supavisor, ProxySQL)
 *   6: Primary Data & Cache (Postgres Databases, Redis Caches)
 *   7: Observability (Sentry, PostHog, Better Stack, Resend)
 */
export function tierForServiceKind(kind: BoardNode["kind"]): number {
  switch (kind) {
    case "dns":
    case "repo":
      return 0;
    case "fullstack":
    case "frontend":
      return 1;
    case "proxy":
      return 2;
    case "api":
      return 3;
    case "worker":
    case "queue":
      return 4;
    case "db_proxy":
      return 5;
    case "database":
    case "cache":
      return 6;
    case "observability":
      return 7;
    default:
      return 3;
  }
}

function subOrderForKind(kind: BoardNode["kind"]): number {
  switch (kind) {
    case "dns":
      return 0;
    case "repo":
      return 1;
    case "fullstack":
      return 0;
    case "frontend":
      return 1;
    case "proxy":
      return 0;
    case "api":
      return 0;
    case "worker":
      return 0;
    case "queue":
      return 1;
    case "db_proxy":
      return 0;
    case "database":
      return 0;
    case "cache":
      return 1;
    default:
      return 3;
  }
}

export interface NodePositionItem {
  id: string;
  x: number;
  y: number;
}

export interface NodeSize {
  width: number;
  height: number;
}

/**
 * Smart ideal architecture auto-layout:
 * - Groups services into clean Entry -> Frontend -> Backend/Workers -> Data/Cache -> Telemetry tiers
 * - Uses realistic/measured card heights + generous 56px vertical gutters so wires never get pinched
 * - Runs 2-pass barycenter ordering (left->right then right->left) to minimize edge crossings
 * - Vertically centers every column symmetrically around the shared center axis
 */
export function computeSmartAutoLayout(
  nodes: readonly BoardNode[],
  edges: readonly BoardEdge[],
  measuredHeights?: ReadonlyMap<string, number>,
): NodePositionItem[] {
  if (nodes.length === 0) return [];

  const heightOf = (node: BoardNode): number =>
    measuredHeights?.get(node.id) ?? estimateCardHeight(node);

  const buckets = new Map<number, BoardNode[]>();
  for (const node of nodes) {
    const tier = tierForServiceKind(node.kind);
    const list = buckets.get(tier) ?? [];
    list.push(node);
    buckets.set(tier, list);
  }

  const activeTiers = Array.from(buckets.keys()).sort((a, b) => a - b);

  // Build undirected neighbor lookup for 2-pass barycenter crossing minimization
  const neighbors = new Map<string, Set<string>>();
  for (const n of nodes) neighbors.set(n.id, new Set());
  for (const e of edges) {
    if (e.source === e.target) continue;
    neighbors.get(e.source)?.add(e.target);
    neighbors.get(e.target)?.add(e.source);
  }

  // Initial deterministic sort per column
  const columns: BoardNode[][] = activeTiers.map((tier) =>
    [...buckets.get(tier)!].sort(
      (a, b) =>
        subOrderForKind(a.kind) - subOrderForKind(b.kind) ||
        a.label.localeCompare(b.label),
    ),
  );

  // Compute reference center Y from tallest column
  const columnSpan = (items: readonly BoardNode[]): number => {
    if (items.length === 0) return 0;
    let sum = 0;
    for (let i = 0; i < items.length; i++) {
      sum += heightOf(items[i]!);
      if (i > 0) sum += VERTICAL_GAP;
    }
    return sum;
  };

  const maxColHeight = Math.max(...columns.map(columnSpan), CARD_HEIGHT);
  const centerY = ORIGIN_Y + maxColHeight / 2;

  const placedCenterY = new Map<string, number>();

  const assignColumnCenters = (col: readonly BoardNode[]) => {
    const span = columnSpan(col);
    let cursorY = centerY - span / 2;
    for (const node of col) {
      const h = heightOf(node);
      placedCenterY.set(node.id, cursorY + h / 2);
      cursorY += h + VERTICAL_GAP;
    }
  };

  for (const col of columns) assignColumnCenters(col);

  const sortByNeighborBarycenter = (col: BoardNode[], referenceIds: ReadonlySet<string>) => {
    col.sort((a, b) => {
      const avgY = (id: string): number | null => {
        const linked = Array.from(neighbors.get(id) ?? [])
          .filter((nid) => referenceIds.has(nid))
          .map((nid) => placedCenterY.get(nid))
          .filter((y): y is number => typeof y === "number");
        if (linked.length === 0) return null;
        return linked.reduce((s, v) => s + v, 0) / linked.length;
      };
      const ya = avgY(a.id);
      const yb = avgY(b.id);
      if (ya !== null && yb !== null && Math.abs(ya - yb) > 2) {
        return ya - yb;
      }
      const subDiff = subOrderForKind(a.kind) - subOrderForKind(b.kind);
      if (subDiff !== 0) return subDiff;
      return a.label.localeCompare(b.label);
    });
  };

  // Pass 1: sweep left -> right
  for (let i = 1; i < columns.length; i++) {
    const leftIds = new Set(columns[i - 1]!.map((n) => n.id));
    sortByNeighborBarycenter(columns[i]!, leftIds);
    assignColumnCenters(columns[i]!);
  }
  // Pass 2: sweep right -> left
  for (let i = columns.length - 2; i >= 0; i--) {
    const rightIds = new Set(columns[i + 1]!.map((n) => n.id));
    sortByNeighborBarycenter(columns[i]!, rightIds);
    assignColumnCenters(columns[i]!);
  }
  // Pass 3: final left -> right refinement for straight spines (e.g. proxy -> api -> pgbouncer -> postgres)
  for (let i = 1; i < columns.length; i++) {
    const leftIds = new Set(columns[i - 1]!.map((n) => n.id));
    sortByNeighborBarycenter(columns[i]!, leftIds);
    assignColumnCenters(columns[i]!);
  }

  const result: NodePositionItem[] = [];
  for (let colIdx = 0; colIdx < columns.length; colIdx++) {
    const items = columns[colIdx]!;
    const span = columnSpan(items);
    let cursorY = centerY - span / 2;
    const x = snapToGrid20(ORIGIN_X + colIdx * COLUMN_STRIDE);

    for (const node of items) {
      const h = heightOf(node);
      const y = snapToGrid20(cursorY);
      result.push({ id: node.id, x, y });
      cursorY += h + VERTICAL_GAP;
    }
  }

  return result;
}

/**
 * Minimally separates any overlapping or cramped cards on the canvas while preserving
 * the user's manual layout for well-separated cards.
 */
export function repairNodeOverlaps(
  items: readonly NodePositionItem[],
  measuredSizes?: ReadonlyMap<string, NodeSize>,
): { positions: NodePositionItem[]; repairedCount: number } {
  const minGapX = 60;
  const minGapY = 52;
  const boxes = items.map((item) => {
    const sz = measuredSizes?.get(item.id);
    return {
      ...item,
      w: sz?.width ?? CARD_WIDTH,
      h: sz?.height ?? CARD_HEIGHT,
    };
  });
  let repairedCount = 0;

  for (let iter = 0; iter < 24; iter++) {
    let movedThisPass = false;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const acx = a.x + a.w / 2;
        const acy = a.y + a.h / 2;
        const bcx = b.x + b.w / 2;
        const bcy = b.y + b.h / 2;
        const minDx = (a.w + b.w) / 2 + minGapX;
        const minDy = (a.h + b.h) / 2 + minGapY;
        const dx = bcx - acx;
        const dy = bcy - acy;
        const overlapX = minDx - Math.abs(dx);
        const overlapY = minDy - Math.abs(dy);

        if (overlapX > 0 && overlapY > 0) {
          movedThisPass = true;
          repairedCount++;
          if (overlapY <= overlapX) {
            const dir = dy === 0 ? 1 : Math.sign(dy);
            const shift = Math.ceil(overlapY / 2);
            a.y -= dir * shift;
            b.y += dir * shift;
          } else {
            const dir = dx === 0 ? 1 : Math.sign(dx);
            const shift = Math.ceil(overlapX / 2);
            a.x -= dir * shift;
            b.x += dir * shift;
          }
        }
      }
    }
    if (!movedThisPass) break;
  }

  return {
    positions: boxes.map((b) => ({
      id: b.id,
      x: snapToGrid20(b.x),
      y: snapToGrid20(b.y),
    })),
    repairedCount,
  };
}

/**
 * Computes snug, non-overlapping spawn positions for newly added nodes directly
 * adjacent to the existing cluster of placed cards on the canvas (never far away
 * at hardcoded origin coordinates).
 */
export function computeClusterSpawnPositions(
  newNodes: readonly BoardNode[],
  existingPlaced: ReadonlyArray<{
    id: string;
    kind: BoardNode["kind"];
    x: number;
    y: number;
  }>,
  edges: readonly BoardEdge[],
): NodePositionItem[] {
  if (newNodes.length === 0) return [];
  if (existingPlaced.length === 0) {
    return computeSmartAutoLayout(newNodes, edges);
  }

  const occupied = existingPlaced.map((p) => ({ x: p.x, y: p.y }));

  // Compute bounding box & tier anchors of the current live cluster
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const tierStats = new Map<
    number,
    { sumX: number; count: number; minY: number; maxY: number }
  >();

  for (const p of existingPlaced) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    const t = tierForServiceKind(p.kind);
    const cur = tierStats.get(t);
    if (!cur) {
      tierStats.set(t, { sumX: p.x, count: 1, minY: p.y, maxY: p.y });
    } else {
      cur.sumX += p.x;
      cur.count += 1;
      if (p.y < cur.minY) cur.minY = p.y;
      if (p.y > cur.maxY) cur.maxY = p.y;
    }
  }

  const centerY = snapToGrid20((minY + maxY) / 2);
  const compactColGap = CARD_WIDTH + 104; // clean 360px column stride next to cluster
  const minClearX = CARD_WIDTH + 52;
  const minClearY = ROW_STRIDE - 12;

  const overlapsAny = (x: number, y: number): boolean =>
    occupied.some(
      (o) => Math.abs(o.x - x) < minClearX && Math.abs(o.y - y) < minClearY,
    );

  const sortedNew = [...newNodes].sort(
    (a, b) =>
      tierForServiceKind(a.kind) - tierForServiceKind(b.kind) ||
      a.label.localeCompare(b.label),
  );

  const placed: NodePositionItem[] = [];

  for (const node of sortedNew) {
    const tier = tierForServiceKind(node.kind);
    const sameTier = tierStats.get(tier);

    let candidateX: number;
    let candidateY: number;

    if (sameTier) {
      // Drop directly beneath the existing cards in the same tier column
      candidateX = snapToGrid20(sameTier.sumX / sameTier.count);
      candidateY = snapToGrid20(sameTier.maxY + ROW_STRIDE);
    } else {
      // Place immediately adjacent to the nearest populated tier inside the cluster
      const populatedTiers = Array.from(tierStats.keys()).sort((a, b) => a - b);
      const lowerTier = [...populatedTiers].reverse().find((t) => t < tier);
      const higherTier = populatedTiers.find((t) => t > tier);

      if (lowerTier !== undefined) {
        const ref = tierStats.get(lowerTier)!;
        candidateX = snapToGrid20(ref.sumX / ref.count + compactColGap);
        candidateY = centerY;
      } else if (higherTier !== undefined) {
        const ref = tierStats.get(higherTier)!;
        candidateX = snapToGrid20(ref.sumX / ref.count - compactColGap);
        candidateY = centerY;
      } else {
        candidateX = snapToGrid20(maxX + compactColGap);
        candidateY = centerY;
      }
    }

    // Step cleanly downward (never wildly away) until clear of existing cards
    let attempts = 0;
    while (overlapsAny(candidateX, candidateY) && attempts < 24) {
      candidateY = snapToGrid20(candidateY + ROW_STRIDE);
      attempts++;
    }

    occupied.push({ x: candidateX, y: candidateY });
    const cur = tierStats.get(tier);
    if (!cur) {
      tierStats.set(tier, {
        sumX: candidateX,
        count: 1,
        minY: candidateY,
        maxY: candidateY,
      });
    } else {
      cur.sumX += candidateX;
      cur.count += 1;
      if (candidateY < cur.minY) cur.minY = candidateY;
      if (candidateY > cur.maxY) cur.maxY = candidateY;
    }

    placed.push({ id: node.id, x: candidateX, y: candidateY });
  }

  return placed;
}
