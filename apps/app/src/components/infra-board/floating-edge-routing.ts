import { Position, getBezierPath } from "@xyflow/react";

const CORNER_INSET = 18;
const ALIGN_SNAP_PX = 20;
const OBSTACLE_PAD = 18;
const GRID_STEP = 20;

export interface MeasuredNodeBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BorderEndpoints {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition: Position;
  targetPosition: Position;
}

export interface RoutedEdgePath {
  path: string;
  labelX: number;
  labelY: number;
  wasDetoured: boolean;
  waypoints: Array<[number, number]>;
}

function clamp(value: number, min: number, max: number): number {
  if (min >= max) return (min + max) / 2;
  return Math.min(Math.max(value, min), max);
}

/**
 * Computes exact intersection of the center-to-center ray with `box`'s border,
 * then classifies which side it sits on and clamps away from rounded corners.
 */
function intersectBoxPerimeter(
  box: MeasuredNodeBox,
  other: MeasuredNodeBox,
): { x: number; y: number; position: Position } {
  const w2 = Math.max(box.width, 1) / 2;
  const h2 = Math.max(box.height, 1) / 2;
  const cx = box.x + w2;
  const cy = box.y + h2;
  const ocx = other.x + Math.max(other.width, 1) / 2;
  const ocy = other.y + Math.max(other.height, 1) / 2;

  const u = (ocx - cx) / (2 * w2) - (ocy - cy) / (2 * h2);
  const d = (ocx - cx) / (2 * w2) + (ocy - cy) / (2 * h2);
  const norm = 1 / (Math.abs(u) + Math.abs(d) || 1);
  const p = norm * u;
  const m = norm * d;

  const rawX = w2 * (p + m) + cx;
  const rawY = h2 * (-p + m) + cy;

  const rx = Math.round(box.x);
  const ry = Math.round(box.y);
  const rw = Math.round(box.width);
  const rh = Math.round(box.height);
  const px = Math.round(rawX);
  const py = Math.round(rawY);

  let position: Position;
  if (px <= rx + 1) {
    position = Position.Left;
  } else if (px >= rx + rw - 1) {
    position = Position.Right;
  } else if (py <= ry + 1) {
    position = Position.Top;
  } else {
    position = Position.Bottom;
  }

  switch (position) {
    case Position.Left:
      return {
        x: box.x,
        y: clamp(rawY, box.y + CORNER_INSET, box.y + box.height - CORNER_INSET),
        position,
      };
    case Position.Right:
      return {
        x: box.x + box.width,
        y: clamp(rawY, box.y + CORNER_INSET, box.y + box.height - CORNER_INSET),
        position,
      };
    case Position.Top:
      return {
        x: clamp(rawX, box.x + CORNER_INSET, box.x + box.width - CORNER_INSET),
        y: box.y,
        position,
      };
    case Position.Bottom:
      return {
        x: clamp(rawX, box.x + CORNER_INSET, box.x + box.width - CORNER_INSET),
        y: box.y + box.height,
        position,
      };
  }
}

/**
 * Computes exact 0px-gap border-anchored endpoints between two measured nodes:
 * - Snaps aligned row/column neighbors onto clean straight horizontal or vertical axes
 * - Uses continuous perimeter ray-intersection with rounded-corner insets for diagonals
 */
export function getClampedFloatingEndpoints(
  source: MeasuredNodeBox,
  target: MeasuredNodeBox,
): BorderEndpoints {
  const scx = source.x + source.width / 2;
  const scy = source.y + source.height / 2;
  const tcx = target.x + target.width / 2;
  const tcy = target.y + target.height / 2;

  const dx = tcx - scx;
  const dy = tcy - scy;

  const gapX =
    dx >= 0
      ? target.x - (source.x + source.width)
      : source.x - (target.x + target.width);
  const gapY =
    dy >= 0
      ? target.y - (source.y + source.height)
      : source.y - (target.y + target.height);

  // Clean horizontal snap when cards sit side-by-side on the same row
  if (gapX >= 12 && Math.abs(dy) <= ALIGN_SNAP_PX) {
    const minOverlapY = Math.max(source.y, target.y) + CORNER_INSET;
    const maxOverlapY = Math.min(source.y + source.height, target.y + target.height) - CORNER_INSET;
    const midY = clamp((scy + tcy) / 2, minOverlapY, maxOverlapY);
    return dx >= 0
      ? {
          sourceX: source.x + source.width,
          sourceY: midY,
          targetX: target.x,
          targetY: midY,
          sourcePosition: Position.Right,
          targetPosition: Position.Left,
        }
      : {
          sourceX: source.x,
          sourceY: midY,
          targetX: target.x + target.width,
          targetY: midY,
          sourcePosition: Position.Left,
          targetPosition: Position.Right,
        };
  }

  // Clean vertical snap when cards are stacked in the same column
  if (gapY >= 12 && Math.abs(dx) <= ALIGN_SNAP_PX) {
    const minOverlapX = Math.max(source.x, target.x) + CORNER_INSET;
    const maxOverlapX = Math.min(source.x + source.width, target.x + target.width) - CORNER_INSET;
    const midX = clamp((scx + tcx) / 2, minOverlapX, maxOverlapX);
    return dy >= 0
      ? {
          sourceX: midX,
          sourceY: source.y + source.height,
          targetX: midX,
          targetY: target.y,
          sourcePosition: Position.Bottom,
          targetPosition: Position.Top,
        }
      : {
          sourceX: midX,
          sourceY: source.y,
          targetX: midX,
          targetY: target.y + target.height,
          sourcePosition: Position.Top,
          targetPosition: Position.Bottom,
        };
  }

  const start = intersectBoxPerimeter(source, target);
  const end = intersectBoxPerimeter(target, source);

  return {
    sourceX: start.x,
    sourceY: start.y,
    targetX: end.x,
    targetY: end.y,
    sourcePosition: start.position,
    targetPosition: end.position,
  };
}

interface PaddedRect {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
}

function pointInsideAny(x: number, y: number, rects: readonly PaddedRect[]): boolean {
  for (const r of rects) {
    if (x > r.xMin && x < r.xMax && y > r.yMin && y < r.yMax) return true;
  }
  return false;
}

/**
 * Tests whether a cubic Bezier or straight path passes through any padded obstacle box.
 */
function sampleBezierBlocked(
  sx: number,
  sy: number,
  c1x: number,
  c1y: number,
  c2x: number,
  c2y: number,
  tx: number,
  ty: number,
  obstacles: readonly PaddedRect[],
): boolean {
  if (obstacles.length === 0) return false;
  const steps = 16;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x =
      mt * mt * mt * sx +
      3 * mt * mt * t * c1x +
      3 * mt * t * t * c2x +
      t * t * t * tx;
    const y =
      mt * mt * mt * sy +
      3 * mt * mt * t * c1y +
      3 * mt * t * t * c2y +
      t * t * t * ty;
    if (pointInsideAny(x, y, obstacles)) return true;
  }
  return false;
}

function bezierControlPoint(
  pos: Position,
  x: number,
  y: number,
  otherX: number,
  otherY: number,
  curvature = 0.28,
): [number, number] {
  const dx = Math.abs(otherX - x);
  const dy = Math.abs(otherY - y);
  const offsetX = Math.max(dx * curvature, 28);
  const offsetY = Math.max(dy * curvature, 28);
  switch (pos) {
    case Position.Left:
      return [x - offsetX, y];
    case Position.Right:
      return [x + offsetX, y];
    case Position.Top:
      return [x, y - offsetY];
    case Position.Bottom:
      return [x, y + offsetY];
  }
}

function stepOutPoint(pos: Position, x: number, y: number, dist: number): [number, number] {
  switch (pos) {
    case Position.Left:
      return [x - dist, y];
    case Position.Right:
      return [x + dist, y];
    case Position.Top:
      return [x, y - dist];
    case Position.Bottom:
      return [x, y + dist];
  }
}

/**
 * Lightweight orthogonal A* detour on a coarse 20px grid when a direct curve
 * would intersect another service card. Turns are smoothed with quadratic fillets.
 */
function routeAroundObstacles(
  endpoints: BorderEndpoints,
  obstacles: readonly PaddedRect[],
  allBoxes: readonly MeasuredNodeBox[],
): Array<[number, number]> | null {
  const startOut = stepOutPoint(endpoints.sourcePosition, endpoints.sourceX, endpoints.sourceY, OBSTACLE_PAD + 4);
  const endOut = stepOutPoint(endpoints.targetPosition, endpoints.targetX, endpoints.targetY, OBSTACLE_PAD + 4);

  let minX = Math.min(endpoints.sourceX, endpoints.targetX, startOut[0], endOut[0]);
  let maxX = Math.max(endpoints.sourceX, endpoints.targetX, startOut[0], endOut[0]);
  let minY = Math.min(endpoints.sourceY, endpoints.targetY, startOut[1], endOut[1]);
  let maxY = Math.max(endpoints.sourceY, endpoints.targetY, startOut[1], endOut[1]);
  for (const b of allBoxes) {
    if (b.x < minX) minX = b.x;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y < minY) minY = b.y;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }

  const margin = 80;
  const originX = Math.floor((minX - margin) / GRID_STEP) * GRID_STEP;
  const originY = Math.floor((minY - margin) / GRID_STEP) * GRID_STEP;
  const cols = Math.min(180, Math.ceil((maxX - originX + margin) / GRID_STEP) + 1);
  const rows = Math.min(180, Math.ceil((maxY - originY + margin) / GRID_STEP) + 1);
  if (cols <= 2 || rows <= 2) return null;

  const toCol = (x: number) => clamp(Math.round((x - originX) / GRID_STEP), 0, cols - 1);
  const toRow = (y: number) => clamp(Math.round((y - originY) / GRID_STEP), 0, rows - 1);

  const startCol = toCol(startOut[0]);
  const startRow = toRow(startOut[1]);
  const goalCol = toCol(endOut[0]);
  const goalRow = toRow(endOut[1]);

  const total = cols * rows;
  const blocked = new Uint8Array(total);
  for (const r of obstacles) {
    const c0 = clamp(Math.floor((r.xMin - originX) / GRID_STEP), 0, cols - 1);
    const c1 = clamp(Math.ceil((r.xMax - originX) / GRID_STEP), 0, cols - 1);
    const r0 = clamp(Math.floor((r.yMin - originY) / GRID_STEP), 0, rows - 1);
    const r1 = clamp(Math.ceil((r.yMax - originY) / GRID_STEP), 0, rows - 1);
    for (let gy = r0; gy <= r1; gy++) {
      const rowBase = gy * cols;
      for (let gx = c0; gx <= c1; gx++) {
        blocked[rowBase + gx] = 1;
      }
    }
  }
  // Always keep start & goal exit cells walkable
  blocked[startRow * cols + startCol] = 0;
  blocked[goalRow * cols + goalCol] = 0;

  const gScore = new Float32Array(total);
  gScore.fill(1e9);
  const parent = new Int32Array(total);
  parent.fill(-1);
  const closed = new Uint8Array(total);
  const parentDir = new Int8Array(total);
  parentDir.fill(-1);

  const startIdx = startRow * cols + startCol;
  const goalIdx = goalRow * cols + goalCol;
  gScore[startIdx] = 0;

  // Binary min-heap of [fScore, cellIndex]
  const heapF: number[] = [Math.abs(goalCol - startCol) + Math.abs(goalRow - startRow)];
  const heapIdx: number[] = [startIdx];

  const heapPush = (f: number, idx: number) => {
    heapF.push(f);
    heapIdx.push(idx);
    let i = heapF.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p]! <= heapF[i]!) break;
      [heapF[p], heapF[i]] = [heapF[i]!, heapF[p]!];
      [heapIdx[p], heapIdx[i]] = [heapIdx[i]!, heapIdx[p]!];
      i = p;
    }
  };

  const heapPop = (): number => {
    const top = heapIdx[0]!;
    const lastF = heapF.pop()!;
    const lastI = heapIdx.pop()!;
    if (heapF.length > 0) {
      heapF[0] = lastF;
      heapIdx[0] = lastI;
      let i = 0;
      const n = heapF.length;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < n && heapF[l]! < heapF[smallest]!) smallest = l;
        if (r < n && heapF[r]! < heapF[smallest]!) smallest = r;
        if (smallest === i) break;
        [heapF[i], heapF[smallest]] = [heapF[smallest]!, heapF[i]!];
        [heapIdx[i], heapIdx[smallest]] = [heapIdx[smallest]!, heapIdx[i]!];
        i = smallest;
      }
    }
    return top;
  };

  const dirs: ReadonlyArray<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  let found = false;
  let expansions = 0;
  const maxExpansions = 4000;

  while (heapF.length > 0 && expansions < maxExpansions) {
    const cur = heapPop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    expansions++;

    if (cur === goalIdx) {
      found = true;
      break;
    }

    const cx = cur % cols;
    const cy = (cur - cx) / cols;
    const prevDir = parentDir[cur]!;

    for (let d = 0; d < 4; d++) {
      const nx = cx + dirs[d]![0];
      const ny = cy + dirs[d]![1];
      if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
      const nIdx = ny * cols + nx;
      if (blocked[nIdx] || closed[nIdx]) continue;
      // Mild turn penalty produces clean, minimal-bend architectural channels
      const turnPenalty = prevDir !== -1 && prevDir !== d ? 0.45 : 0;
      const nextG = gScore[cur]! + 1 + turnPenalty;
      if (nextG < gScore[nIdx]!) {
        gScore[nIdx] = nextG;
        parent[nIdx] = cur;
        parentDir[nIdx] = d;
        const h = Math.abs(goalCol - nx) + Math.abs(goalRow - ny);
        heapPush(nextG + h, nIdx);
      }
    }
  }

  if (!found) return null;

  // Reconstruct & simplify collinear grid points
  const raw: Array<[number, number]> = [];
  let cur = goalIdx;
  while (cur !== -1) {
    const gx = cur % cols;
    const gy = (cur - gx) / cols;
    raw.push([originX + gx * GRID_STEP, originY + gy * GRID_STEP]);
    cur = parent[cur]!;
  }
  raw.reverse();

  const pts: Array<[number, number]> = [
    [endpoints.sourceX, endpoints.sourceY],
    startOut,
    ...raw,
    endOut,
    [endpoints.targetX, endpoints.targetY],
  ];

  // Collapse near-duplicate and strictly collinear intermediate points
  const simplified: Array<[number, number]> = [];
  for (const pt of pts) {
    const prev = simplified[simplified.length - 1];
    if (prev && Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) < 4) continue;
    simplified.push(pt);
  }

  const corners: Array<[number, number]> = [simplified[0]!];
  for (let i = 1; i < simplified.length - 1; i++) {
    const a = corners[corners.length - 1]!;
    const b = simplified[i]!;
    const c = simplified[i + 1]!;
    const collinear =
      (Math.abs(a[0] - b[0]) < 1.5 && Math.abs(b[0] - c[0]) < 1.5) ||
      (Math.abs(a[1] - b[1]) < 1.5 && Math.abs(b[1] - c[1]) < 1.5);
    if (!collinear) corners.push(b);
  }
  corners.push(simplified[simplified.length - 1]!);
  return corners;
}

/**
 * Draws a smooth rounded polyline (quadratic corner fillets) from simplified waypoints.
 */
function buildRoundedPolylinePath(
  pts: ReadonlyArray<[number, number]>,
  radius = 18,
): { path: string; labelX: number; labelY: number } {
  if (pts.length < 2) {
    const p = pts[0] ?? [0, 0];
    return { path: `M ${p[0]} ${p[1]}`, labelX: p[0], labelY: p[1] };
  }
  if (pts.length === 2) {
    const [a, b] = [pts[0]!, pts[1]!];
    return {
      path: `M ${a[0]} ${a[1]} L ${b[0]} ${b[1]}`,
      labelX: (a[0] + b[0]) / 2,
      labelY: (a[1] + b[1]) / 2,
    };
  }

  let d = `M ${pts[0]![0]} ${pts[0]![1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1]!;
    const curr = pts[i]!;
    const next = pts[i + 1]!;
    const len1 = Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);
    const len2 = Math.hypot(next[0] - curr[0], next[1] - curr[1]);
    const r = Math.min(radius, len1 / 2, len2 / 2);

    const p1x = curr[0] - ((curr[0] - prev[0]) / (len1 || 1)) * r;
    const p1y = curr[1] - ((curr[1] - prev[1]) / (len1 || 1)) * r;
    const p2x = curr[0] + ((next[0] - curr[0]) / (len2 || 1)) * r;
    const p2y = curr[1] + ((next[1] - curr[1]) / (len2 || 1)) * r;

    d += ` L ${p1x} ${p1y} Q ${curr[0]} ${curr[1]} ${p2x} ${p2y}`;
  }
  const last = pts[pts.length - 1]!;
  d += ` L ${last[0]} ${last[1]}`;

  // Place label at midpoint along total polyline arc length
  let totalLen = 0;
  for (let i = 1; i < pts.length; i++) {
    totalLen += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  }
  let acc = 0;
  const half = totalLen / 2;
  let labelX = (pts[0]![0] + last[0]) / 2;
  let labelY = (pts[0]![1] + last[1]) / 2;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
    if (acc + seg >= half && seg > 0) {
      const frac = (half - acc) / seg;
      labelX = pts[i - 1]![0] + (pts[i]![0] - pts[i - 1]![0]) * frac;
      labelY = pts[i - 1]![1] + (pts[i]![1] - pts[i - 1]![1]) * frac;
      break;
    }
    acc += seg;
  }

  return { path: d, labelX, labelY };
}

/**
 * Builds an obstacle-aware edge path between exact border endpoints:
 * - Fast-path: razor-straight or native Bezier curve whenever unobstructed (or mid-drag)
 * - Blocked corridor: automatically runs A* detour with smooth rounded corners around any
 *   intervening service cards so wires never cut through blocks.
 */
export function buildSmartBoardEdgePath(
  endpoints: BorderEndpoints,
  allBoxes: readonly MeasuredNodeBox[],
  sourceId: string,
  targetId: string,
  skipDetour = false,
): RoutedEdgePath {
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition } = endpoints;

  const obstacles: PaddedRect[] = skipDetour
    ? []
    : allBoxes
        .filter((b) => b.id !== sourceId && b.id !== targetId)
        .map((b) => ({
          xMin: b.x - OBSTACLE_PAD,
          yMin: b.y - OBSTACLE_PAD,
          xMax: b.x + b.width + OBSTACLE_PAD,
          yMax: b.y + b.height + OBSTACLE_PAD,
        }));

  const horizOpposite =
    (sourcePosition === Position.Right && targetPosition === Position.Left) ||
    (sourcePosition === Position.Left && targetPosition === Position.Right);
  const vertOpposite =
    (sourcePosition === Position.Bottom && targetPosition === Position.Top) ||
    (sourcePosition === Position.Top && targetPosition === Position.Bottom);

  // Collinear straight line fast-path
  if (horizOpposite && Math.abs(targetY - sourceY) < 2) {
    const y = (sourceY + targetY) / 2;
    const blocked = sampleBezierBlocked(sourceX, y, sourceX, y, targetX, y, targetX, y, obstacles);
    if (!blocked) {
      return {
        path: `M ${sourceX} ${y} L ${targetX} ${y}`,
        labelX: (sourceX + targetX) / 2,
        labelY: y,
        wasDetoured: false,
        waypoints: [
          [sourceX, y],
          [targetX, y],
        ],
      };
    }
  }

  if (vertOpposite && Math.abs(targetX - sourceX) < 2) {
    const x = (sourceX + targetX) / 2;
    const blocked = sampleBezierBlocked(x, sourceY, x, sourceY, x, targetY, x, targetY, obstacles);
    if (!blocked) {
      return {
        path: `M ${x} ${sourceY} L ${x} ${targetY}`,
        labelX: x,
        labelY: (sourceY + targetY) / 2,
        wasDetoured: false,
        waypoints: [
          [x, sourceY],
          [x, targetY],
        ],
      };
    }
  }

  // Smooth Bezier candidate check
  const [c1x, c1y] = bezierControlPoint(sourcePosition, sourceX, sourceY, targetX, targetY, 0.28);
  const [c2x, c2y] = bezierControlPoint(targetPosition, targetX, targetY, sourceX, sourceY, 0.28);
  const bezierBlocked = sampleBezierBlocked(
    sourceX,
    sourceY,
    c1x,
    c1y,
    c2x,
    c2y,
    targetX,
    targetY,
    obstacles,
  );

  if (!bezierBlocked) {
    const [path, labelX, labelY] = getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
      curvature: 0.28,
    });
    return {
      path,
      labelX,
      labelY,
      wasDetoured: false,
      waypoints: [
        [sourceX, sourceY],
        [targetX, targetY],
      ],
    };
  }

  // Blocked corridor -> smooth rounded A* detour cleanly around intermediate service cards
  const detourPts = routeAroundObstacles(endpoints, obstacles, allBoxes);
  if (detourPts && detourPts.length >= 2) {
    const rounded = buildRoundedPolylinePath(detourPts, 18);
    return {
      ...rounded,
      wasDetoured: true,
      waypoints: detourPts,
    };
  }

  // Graceful fallback if cards overlap completely
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.28,
  });
  return {
    path,
    labelX,
    labelY,
    wasDetoured: false,
    waypoints: [
      [sourceX, sourceY],
      [targetX, targetY],
    ],
  };
}
