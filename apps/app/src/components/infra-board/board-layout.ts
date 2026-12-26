import type { BoardEdge, BoardNode } from "@stepfield/contracts";

export const CARD_WIDTH = 256;
export const CARD_HEIGHT = 116;
export const COLUMN_STRIDE = 420;
export const ROW_STRIDE = 164;
export const ORIGIN_X = 120;
export const ORIGIN_Y = 100;
const GRID_SIZE = 20;

export function snapToGrid20(value: number): number {
  return Math.round(value / GRID_SIZE) * GRID_SIZE;
}

/**
 * Ideal production architecture tiers (left -> right):
 *   0: Entry & Source (Custom Domains / DNS, GitHub Repo)
 *   1: Frontend (Web Apps / Edge Sites)
 *   2: Backend & Workers (APIs, Background Workers, Queues)
 *   3: Data & Cache (Postgres Databases, Redis Caches)
 *   4: Observability (Sentry, PostHog, Better Stack, Resend)
 */
export function tierForServiceKind(kind: BoardNode["kind"]): number {
  switch (kind) {
    case "dns":
    case "repo":
      return 0;
    case "fullstack":
    case "frontend":
      return 1;
    case "api":
    case "worker":
    case "queue":
      return 2;
    case "database":
    case "cache":
      return 3;
    case "observability":
      return 4;
    default:
      return 2;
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
    case "api":
      return 0;
    case "worker":
      return 1;
    case "queue":
      return 2;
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

/**
 * Smart ideal architecture auto-layout:
 * - Groups services into clean Frontend -> Backend -> Data/Cache tiers
 * - Compacts empty tiers so there are zero giant empty columns
 * - Orders rows inside each tier by connected neighbor barycenter to minimize crossings
 * - Vertically centers every column symmetrically around the shared center axis
 */
export function computeSmartAutoLayout(
  nodes: readonly BoardNode[],
  edges: readonly BoardEdge[],
): NodePositionItem[] {
  if (nodes.length === 0) return [];

  const buckets = new Map<number, BoardNode[]>();
  for (const node of nodes) {
    const tier = tierForServiceKind(node.kind);
    const list = buckets.get(tier) ?? [];
    list.push(node);
    buckets.set(tier, list);
  }

  const activeTiers = Array.from(buckets.keys()).sort((a, b) => a - b);

  // Build undirected neighbor lookup for barycenter ordering across adjacent columns
  const neighbors = new Map<string, Set<string>>();
  for (const n of nodes) neighbors.set(n.id, new Set());
  for (const e of edges) {
    if (e.source === e.target) continue;
    neighbors.get(e.source)?.add(e.target);
    neighbors.get(e.target)?.add(e.source);
  }

  const maxRows = Math.max(...activeTiers.map((t) => buckets.get(t)!.length), 1);
  const totalHeight = (maxRows - 1) * ROW_STRIDE;
  const centerY = ORIGIN_Y + totalHeight / 2;

  const placedY = new Map<string, number>();
  const result: NodePositionItem[] = [];

  for (let colIdx = 0; colIdx < activeTiers.length; colIdx++) {
    const tier = activeTiers[colIdx]!;
    const items = [...buckets.get(tier)!];

    items.sort((a, b) => {
      const avgNeighborY = (id: string): number | null => {
        const linked = Array.from(neighbors.get(id) ?? [])
          .map((nid) => placedY.get(nid))
          .filter((y): y is number => typeof y === "number");
        if (linked.length === 0) return null;
        return linked.reduce((sum, v) => sum + v, 0) / linked.length;
      };

      const ya = avgNeighborY(a.id);
      const yb = avgNeighborY(b.id);
      if (ya !== null && yb !== null && Math.abs(ya - yb) > 1) {
        return ya - yb;
      }
      const subDiff = subOrderForKind(a.kind) - subOrderForKind(b.kind);
      if (subDiff !== 0) return subDiff;
      return a.label.localeCompare(b.label);
    });

    const colHeight = (items.length - 1) * ROW_STRIDE;
    const startY = centerY - colHeight / 2;
    const x = snapToGrid20(ORIGIN_X + colIdx * COLUMN_STRIDE);

    items.forEach((node, rowIdx) => {
      const y = snapToGrid20(startY + rowIdx * ROW_STRIDE);
      placedY.set(node.id, y);
      result.push({ id: node.id, x, y });
    });
  }

  return result;
}

/**
 * Minimally separates any overlapping cards on the canvas while preserving
 * the user's manual layout for non-colliding cards.
 */
export function repairNodeOverlaps(
  items: readonly NodePositionItem[],
): { positions: NodePositionItem[]; repairedCount: number } {
  const minDx = CARD_WIDTH + 44;
  const minDy = CARD_HEIGHT + 36;
  const boxes = items.map((item) => ({ ...item }));
  let repairedCount = 0;

  for (let iter = 0; iter < 18; iter++) {
    let movedThisPass = false;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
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
  const compactColGap = CARD_WIDTH + 96; // snug 352px column stride next to cluster
  const minClearX = CARD_WIDTH + 40;
  const minClearY = CARD_HEIGHT + 36;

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
