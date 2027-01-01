import { Position, getBezierPath } from "@xyflow/react";

export type EdgeRoutingStyle = "orthogonal" | "curved";

const BASE_NODE_CLEARANCE = 16;
const MIN_NODE_CLEARANCE = 5;
const STUB_LENGTH = 26;
const MIN_STUB_LENGTH = 10;
const OUTER_RAIL_MARGIN = 48;
const BEND_PENALTY = 96;
const HUG_PENALTY = 64;
const LANE_GAP = 14;
const ORTHO_CORNER_RADIUS = 14;
const CURVED_DETOUR_RADIUS = 20;
const ALIGN_TOLERANCE = 2;

export interface MeasuredNodeBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BoardEdgeInput {
  id: string;
  source: string;
  target: string;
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

export interface CoordinatedEdgeRoute extends RoutedEdgePath {
  id: string;
  endpoints: BorderEndpoints;
  renderSourceSocket: boolean;
  renderTargetSocket: boolean;
}

type AxisDir = 0 | 1 | 2 | 3; // 0: +X (Right), 1: -X (Left), 2: +Y (Bottom), 3: -Y (Top)

interface Rect {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
}

function clamp(value: number, min: number, max: number): number {
  if (min >= max) return (min + max) / 2;
  return Math.min(Math.max(value, min), max);
}

function positionToDir(pos: Position): AxisDir {
  switch (pos) {
    case Position.Right:
      return 0;
    case Position.Left:
      return 1;
    case Position.Bottom:
      return 2;
    case Position.Top:
      return 3;
  }
}

function oppositeDir(dir: AxisDir): AxisDir {
  switch (dir) {
    case 0:
      return 1;
    case 1:
      return 0;
    case 2:
      return 3;
    case 3:
      return 2;
  }
}

/**
 * Exact cardinal handle center on a measured card border — matches `InfraServiceNode`'s
 * 4 `<Handle>` elements 1:1 with zero corner drift or floating offset.
 */
export function getCardinalAnchor(
  box: MeasuredNodeBox,
  side: Position,
): [number, number] {
  switch (side) {
    case Position.Left:
      return [box.x, box.y + box.height / 2];
    case Position.Right:
      return [box.x + box.width, box.y + box.height / 2];
    case Position.Top:
      return [box.x + box.width / 2, box.y];
    case Position.Bottom:
      return [box.x + box.width / 2, box.y + box.height];
  }
}

function stepOut(pos: Position, x: number, y: number, dist: number): [number, number] {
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
 * Checks whether any third card sits directly inside the vertical column corridor
 * between two horizontally overlapping stacked cards.
 */
function isVerticalColumnBlocked(
  source: MeasuredNodeBox,
  target: MeasuredNodeBox,
  allBoxes: readonly MeasuredNodeBox[],
): boolean {
  const topBox = source.y <= target.y ? source : target;
  const bottomBox = source.y <= target.y ? target : source;
  const spanMinY = topBox.y + topBox.height;
  const spanMaxY = bottomBox.y;
  if (spanMaxY <= spanMinY) return false;

  const minX = Math.min(source.x, target.x) - 6;
  const maxX = Math.max(source.x + source.width, target.x + target.width) + 6;

  for (const b of allBoxes) {
    if (b.id === source.id || b.id === target.id) continue;
    const horizOverlap = b.x < maxX && b.x + b.width > minX;
    const vertBetween = b.y < spanMaxY - 2 && b.y + b.height > spanMinY + 2;
    if (horizOverlap && vertBetween) return true;
  }
  return false;
}

/**
 * Checks whether a lateral vertical strip (`left` or `right` of a stacked column)
 * has fewer blocking cards and lower existing edge pressure.
 */
function chooseClearLateralSide(
  source: MeasuredNodeBox,
  target: MeasuredNodeBox,
  allBoxes: readonly MeasuredNodeBox[],
  sideLoad?: ReadonlyMap<string, number>,
): Position.Left | Position.Right {
  const minY = Math.min(source.y, target.y);
  const maxY = Math.max(source.y + source.height, target.y + target.height);
  const colLeft = Math.min(source.x, target.x);
  const colRight = Math.max(source.x + source.width, target.x + target.width);

  let leftObstacles = 0;
  let rightObstacles = 0;
  let minLeftGap = Infinity;
  let minRightGap = Infinity;

  for (const b of allBoxes) {
    if (b.id === source.id || b.id === target.id) continue;
    if (b.y + b.height <= minY - 12 || b.y >= maxY + 12) continue;

    // Obstacle to the left of the column
    if (b.x + b.width <= colLeft + 8) {
      const gap = colLeft - (b.x + b.width);
      if (gap < minLeftGap) minLeftGap = gap;
      if (gap < 72) leftObstacles++;
    }
    // Obstacle to the right of the column
    if (b.x >= colRight - 8) {
      const gap = b.x - colRight;
      if (gap < minRightGap) minRightGap = gap;
      if (gap < 72) rightObstacles++;
    }
  }

  if (leftObstacles !== rightObstacles) {
    return leftObstacles < rightObstacles ? Position.Left : Position.Right;
  }

  const leftLoad =
    (sideLoad?.get(`${source.id}:${Position.Left}`) ?? 0) +
    (sideLoad?.get(`${target.id}:${Position.Left}`) ?? 0);
  const rightLoad =
    (sideLoad?.get(`${source.id}:${Position.Right}`) ?? 0) +
    (sideLoad?.get(`${target.id}:${Position.Right}`) ?? 0);

  if (leftLoad !== rightLoad) {
    return leftLoad < rightLoad ? Position.Left : Position.Right;
  }

  if (minLeftGap !== minRightGap) {
    return minLeftGap > minRightGap ? Position.Left : Position.Right;
  }

  // Default to the right side for clean clockwise reading order
  return Position.Right;
}

/**
 * Obstacle-aware cardinal side selection (inspired by Railway, n8n, & Simple Floating Edges):
 * - Always anchors strictly to the 4 cardinal handle midpoints (never grazing rounded corners)
 * - Horizontally separated cards connect cleanly `Right -> Left` or `Left -> Right`
 * - Adjacent stacked cards connect straight `Bottom -> Top` or `Top -> Bottom`
 * - Non-adjacent stacked cards (with blocking cards between them, e.g. `inngest -> anilight-api`)
 *   exit cleanly out a clear lateral side (`Left -> Left` or `Right -> Right`) instead of
 *   slamming into the card directly above/below them!
 */
export function getClampedFloatingEndpoints(
  source: MeasuredNodeBox,
  target: MeasuredNodeBox,
  allBoxes: readonly MeasuredNodeBox[] = [],
  sideLoad?: ReadonlyMap<string, number>,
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

  let sourcePosition: Position;
  let targetPosition: Position;

  if (gapX >= 16) {
    // Distinct columns: clean horizontal flow across the inter-column gutter
    if (dx >= 0) {
      sourcePosition = Position.Right;
      targetPosition = Position.Left;
    } else {
      sourcePosition = Position.Left;
      targetPosition = Position.Right;
    }
  } else if (gapY >= 12) {
    // Stacked in the same column: check if intermediate cards sit between them
    const blockedBetween =
      allBoxes.length > 2 && isVerticalColumnBlocked(source, target, allBoxes);
    if (blockedBetween) {
      const lateral = chooseClearLateralSide(source, target, allBoxes, sideLoad);
      sourcePosition = lateral;
      targetPosition = lateral;
    } else if (dy >= 0) {
      sourcePosition = Position.Bottom;
      targetPosition = Position.Top;
    } else {
      sourcePosition = Position.Top;
      targetPosition = Position.Bottom;
    }
  } else {
    // Overlapping / tightly adjacent mid-drag fallback: dominant normalized axis
    const normX = Math.abs(dx) / Math.max(source.width, target.width, 1);
    const normY = Math.abs(dy) / Math.max(source.height, target.height, 1);
    if (normX >= normY) {
      sourcePosition = dx >= 0 ? Position.Right : Position.Left;
      targetPosition = dx >= 0 ? Position.Left : Position.Right;
    } else {
      sourcePosition = dy >= 0 ? Position.Bottom : Position.Top;
      targetPosition = dy >= 0 ? Position.Top : Position.Bottom;
    }
  }

  const [sourceX, sourceY] = getCardinalAnchor(source, sourcePosition);
  const [targetX, targetY] = getCardinalAnchor(target, targetPosition);

  return {
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  };
}

/**
 * Computes adaptive per-face obstacle clearance so tightly placed manual layouts
 * still keep open centerlines in visible gaps >= 10px while generous layouts keep 16px breathing room.
 */
function buildAdaptiveObstacles(allBoxes: readonly MeasuredNodeBox[]): Map<string, Rect> {
  const result = new Map<string, Rect>();

  for (const b of allBoxes) {
    let padLeft = BASE_NODE_CLEARANCE;
    let padRight = BASE_NODE_CLEARANCE;
    let padTop = BASE_NODE_CLEARANCE;
    let padBottom = BASE_NODE_CLEARANCE;

    for (const o of allBoxes) {
      if (o.id === b.id) continue;

      const vOverlap = o.y < b.y + b.height + 24 && o.y + o.height > b.y - 24;
      if (vOverlap) {
        if (o.x >= b.x + b.width) {
          const gap = o.x - (b.x + b.width);
          padRight = Math.min(padRight, Math.max(MIN_NODE_CLEARANCE, Math.floor(gap / 2) - 2));
        } else if (b.x >= o.x + o.width) {
          const gap = b.x - (o.x + o.width);
          padLeft = Math.min(padLeft, Math.max(MIN_NODE_CLEARANCE, Math.floor(gap / 2) - 2));
        }
      }

      const hOverlap = o.x < b.x + b.width + 24 && o.x + o.width > b.x - 24;
      if (hOverlap) {
        if (o.y >= b.y + b.height) {
          const gap = o.y - (b.y + b.height);
          padBottom = Math.min(padBottom, Math.max(MIN_NODE_CLEARANCE, Math.floor(gap / 2) - 2));
        } else if (b.y >= o.y + o.height) {
          const gap = b.y - (o.y + o.height);
          padTop = Math.min(padTop, Math.max(MIN_NODE_CLEARANCE, Math.floor(gap / 2) - 2));
        }
      }
    }

    result.set(b.id, {
      xMin: b.x - padLeft,
      yMin: b.y - padTop,
      xMax: b.x + b.width + padRight,
      yMax: b.y + b.height + padBottom,
    });
  }

  return result;
}

/**
 * Computes a guaranteed-clear perpendicular exit stub distance that never overshoots
 * into an opposing card directly facing the handle.
 */
function computeSafeStubDist(
  box: MeasuredNodeBox,
  side: Position,
  allBoxes: readonly MeasuredNodeBox[],
): number {
  const [ax, ay] = getCardinalAnchor(box, side);
  let maxClear = STUB_LENGTH;

  for (const o of allBoxes) {
    if (o.id === box.id) continue;
    switch (side) {
      case Position.Right:
        if (o.x >= ax && ay >= o.y - 12 && ay <= o.y + o.height + 12) {
          maxClear = Math.min(maxClear, Math.floor((o.x - ax) / 2));
        }
        break;
      case Position.Left:
        if (o.x + o.width <= ax && ay >= o.y - 12 && ay <= o.y + o.height + 12) {
          maxClear = Math.min(maxClear, Math.floor((ax - (o.x + o.width)) / 2));
        }
        break;
      case Position.Bottom:
        if (o.y >= ay && ax >= o.x - 12 && ax <= o.x + o.width + 12) {
          maxClear = Math.min(maxClear, Math.floor((o.y - ay) / 2));
        }
        break;
      case Position.Top:
        if (o.y + o.height <= ay && ax >= o.x - 12 && ax <= o.x + o.width + 12) {
          maxClear = Math.min(maxClear, Math.floor((ay - (o.y + o.height)) / 2));
        }
        break;
    }
  }

  return Math.max(MIN_STUB_LENGTH, Math.min(STUB_LENGTH, maxClear));
}

function segmentHitsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r: Rect,
  eps = 0.5,
): boolean {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);

  if (Math.abs(x1 - x2) < 0.01) {
    // Vertical segment at x = x1
    return x1 > r.xMin + eps && x1 < r.xMax - eps && maxY > r.yMin + eps && minY < r.yMax - eps;
  }
  if (Math.abs(y1 - y2) < 0.01) {
    // Horizontal segment at y = y1
    return y1 > r.yMin + eps && y1 < r.yMax - eps && maxX > r.xMin + eps && minX < r.xMax - eps;
  }
  // General axis-aligned bounding check fallback
  return maxX > r.xMin + eps && minX < r.xMax - eps && maxY > r.yMin + eps && minY < r.yMax - eps;
}

function segmentBlockedByAny(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rects: readonly Rect[],
): boolean {
  for (const r of rects) {
    if (segmentHitsRect(x1, y1, x2, y2, r)) return true;
  }
  return false;
}

function pointInsideRect(x: number, y: number, r: Rect, eps = 0.5): boolean {
  return x > r.xMin + eps && x < r.xMax - eps && y > r.yMin + eps && y < r.yMax - eps;
}

function sampleBezierBlocked(
  sx: number,
  sy: number,
  c1x: number,
  c1y: number,
  c2x: number,
  c2y: number,
  tx: number,
  ty: number,
  rects: readonly Rect[],
): boolean {
  if (rects.length === 0) return false;
  const steps = 20;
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
    for (const r of rects) {
      if (pointInsideRect(x, y, r)) return true;
    }
  }
  return false;
}

function bezierControlPoint(
  pos: Position,
  x: number,
  y: number,
  otherX: number,
  otherY: number,
  curvature = 0.44,
): [number, number] {
  const dx = Math.abs(otherX - x);
  const dy = Math.abs(otherY - y);
  const isHoriz = pos === Position.Left || pos === Position.Right;
  const dist = Math.hypot(dx, dy);
  const forwardSpan = isHoriz ? dx : dy;
  // Adaptive n8n/Railway tension: smooth S-curves when forward-separated,
  // generous perpendicular exit pull when nodes are close or nearly aligned.
  const pull = clamp(
    Math.max(forwardSpan * curvature, dist * 0.28, 52),
    48,
    185,
  );
  switch (pos) {
    case Position.Left:
      return [x - pull, y];
    case Position.Right:
      return [x + pull, y];
    case Position.Top:
      return [x, y - pull];
    case Position.Bottom:
      return [x, y + pull];
  }
}

function buildAdaptiveCubicBezier(
  sourceX: number,
  sourceY: number,
  sourcePosition: Position,
  targetX: number,
  targetY: number,
  targetPosition: Position,
  curvature = 0.44,
): { path: string; labelX: number; labelY: number; c1: [number, number]; c2: [number, number] } {
  const c1 = bezierControlPoint(sourcePosition, sourceX, sourceY, targetX, targetY, curvature);
  const c2 = bezierControlPoint(targetPosition, targetX, targetY, sourceX, sourceY, curvature);
  const path = `M ${sourceX} ${sourceY} C ${c1[0]} ${c1[1]}, ${c2[0]} ${c2[1]}, ${targetX} ${targetY}`;
  // Exact cubic Bezier midpoint at t = 0.5
  const labelX = 0.125 * sourceX + 0.375 * c1[0] + 0.375 * c2[0] + 0.125 * targetX;
  const labelY = 0.125 * sourceY + 0.375 * c1[1] + 0.375 * c2[1] + 0.125 * targetY;
  return { path, labelX, labelY, c1, c2 };
}

function applyFannedPortOffsets(
  prepared: ReadonlyArray<{
    edge: BoardEdgeInput;
    sourceBox: MeasuredNodeBox;
    targetBox: MeasuredNodeBox;
  }>,
  endpointsById: Map<string, BorderEndpoints>,
  socketFlags: Map<string, { src: boolean; tgt: boolean }>,
): void {
  interface PortSlot {
    edgeId: string;
    isSource: boolean;
    side: Position;
    box: MeasuredNodeBox;
    oppositeCoord: number;
  }

  const groups = new Map<string, PortSlot[]>();
  const addSlot = (slot: PortSlot) => {
    const key = `${slot.box.id}:${slot.side}`;
    const list = groups.get(key) ?? [];
    list.push(slot);
    groups.set(key, list);
  };

  for (const item of prepared) {
    const ep = endpointsById.get(item.edge.id);
    if (!ep) continue;
    const isSrcHoriz = ep.sourcePosition === Position.Left || ep.sourcePosition === Position.Right;
    const isTgtHoriz = ep.targetPosition === Position.Left || ep.targetPosition === Position.Right;
    addSlot({
      edgeId: item.edge.id,
      isSource: true,
      side: ep.sourcePosition,
      box: item.sourceBox,
      oppositeCoord: isSrcHoriz
        ? item.targetBox.y + item.targetBox.height / 2
        : item.targetBox.x + item.targetBox.width / 2,
    });
    addSlot({
      edgeId: item.edge.id,
      isSource: false,
      side: ep.targetPosition,
      box: item.targetBox,
      oppositeCoord: isTgtHoriz
        ? item.sourceBox.y + item.sourceBox.height / 2
        : item.sourceBox.x + item.sourceBox.width / 2,
    });
  }

  for (const slots of groups.values()) {
    if (slots.length < 2) continue;
    // Sort slots by opposite endpoint position so fanned wires never cross at the card border!
    slots.sort((a, b) => a.oppositeCoord - b.oppositeCoord || a.edgeId.localeCompare(b.edgeId));
    const sample = slots[0]!;
    const isVertFace = sample.side === Position.Left || sample.side === Position.Right;
    const faceLen = isVertFace ? sample.box.height : sample.box.width;
    const usable = Math.max(24, faceLen - 36);
    const gap = Math.min(18, usable / Math.max(slots.length - 1, 1));
    const totalSpread = gap * (slots.length - 1);
    const centerCoord = isVertFace
      ? sample.box.y + sample.box.height / 2
      : sample.box.x + sample.box.width / 2;

    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]!;
      const ep = endpointsById.get(slot.edgeId);
      if (!ep) continue;
      const coord = centerCoord - totalSpread / 2 + i * gap;
      if (slot.isSource) {
        if (isVertFace) ep.sourceY = coord;
        else ep.sourceX = coord;
      } else {
        if (isVertFace) ep.targetY = coord;
        else ep.targetX = coord;
      }
      const sf = socketFlags.get(slot.edgeId);
      if (sf) {
        if (slot.isSource) sf.src = true;
        else sf.tgt = true;
      }
    }
  }
}

function dedupeSortedCoords(values: number[], tol = 1.5): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) {
    if (out.length === 0 || v - out[out.length - 1]! > tol) {
      out.push(v);
    }
  }
  return out;
}

function simplifyOrthogonalPoints(pts: ReadonlyArray<[number, number]>): Array<[number, number]> {
  const nonDup: Array<[number, number]> = [];
  for (const pt of pts) {
    const prev = nonDup[nonDup.length - 1];
    if (prev && Math.abs(pt[0] - prev[0]) < 0.75 && Math.abs(pt[1] - prev[1]) < 0.75) {
      continue;
    }
    nonDup.push([pt[0], pt[1]]);
  }
  if (nonDup.length <= 2) return nonDup;

  const out: Array<[number, number]> = [nonDup[0]!];
  for (let i = 1; i < nonDup.length - 1; i++) {
    const a = out[out.length - 1]!;
    const b = nonDup[i]!;
    const c = nonDup[i + 1]!;
    const sameX = Math.abs(a[0] - b[0]) < 0.75 && Math.abs(b[0] - c[0]) < 0.75;
    const sameY = Math.abs(a[1] - b[1]) < 0.75 && Math.abs(b[1] - c[1]) < 0.75;
    if (!sameX && !sameY) {
      out.push(b);
    }
  }
  out.push(nonDup[nonDup.length - 1]!);
  return out;
}

/**
 * Orthogonal visibility-graph Dijkstra router (pure-TS Adaptagrams / libavoid principle):
 * - Builds exact non-uniform coordinate rails aligned with real node boundaries, exact gutter
 *   centerlines, and perpendicular handle stubs (zero coarse 20px quantization jitter!)
 * - Treats EVERY node (including source & target!) as a hard impassable obstacle
 * - Locks initial exit direction and forbids 180° reversals so hairpin/paperclip loops are
 *   mathematically impossible
 */
function routeOrthogonalVisibility(
  endpoints: BorderEndpoints,
  sourceBox: MeasuredNodeBox | undefined,
  targetBox: MeasuredNodeBox | undefined,
  allBoxes: readonly MeasuredNodeBox[],
  paddedMap: ReadonlyMap<string, Rect>,
  strictBodies: readonly Rect[],
): Array<[number, number]> | null {
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition } = endpoints;

  const srcStubDist = sourceBox
    ? computeSafeStubDist(sourceBox, sourcePosition, allBoxes)
    : STUB_LENGTH;
  const tgtStubDist = targetBox
    ? computeSafeStubDist(targetBox, targetPosition, allBoxes)
    : STUB_LENGTH;

  const startOut = stepOut(sourcePosition, sourceX, sourceY, srcStubDist);
  const endOut = stepOut(targetPosition, targetX, targetY, tgtStubDist);

  // Build padded obstacle list for ALL nodes (including source & target!)
  // Shrink source/target padding on their active exit/entry face so stubs sit right on the rail.
  const paddedObstacles: Rect[] = [];
  for (const b of allBoxes) {
    const base = paddedMap.get(b.id) ?? {
      xMin: b.x - BASE_NODE_CLEARANCE,
      yMin: b.y - BASE_NODE_CLEARANCE,
      xMax: b.x + b.width + BASE_NODE_CLEARANCE,
      yMax: b.y + b.height + BASE_NODE_CLEARANCE,
    };
    const r = { ...base };
    if (b.id === sourceBox?.id) {
      if (sourcePosition === Position.Left) r.xMin = Math.max(r.xMin, startOut[0] + 0.5);
      if (sourcePosition === Position.Right) r.xMax = Math.min(r.xMax, startOut[0] - 0.5);
      if (sourcePosition === Position.Top) r.yMin = Math.max(r.yMin, startOut[1] + 0.5);
      if (sourcePosition === Position.Bottom) r.yMax = Math.min(r.yMax, startOut[1] - 0.5);
    }
    if (b.id === targetBox?.id) {
      if (targetPosition === Position.Left) r.xMin = Math.max(r.xMin, endOut[0] + 0.5);
      if (targetPosition === Position.Right) r.xMax = Math.min(r.xMax, endOut[0] - 0.5);
      if (targetPosition === Position.Top) r.yMin = Math.max(r.yMin, endOut[1] + 0.5);
      if (targetPosition === Position.Bottom) r.yMax = Math.min(r.yMax, endOut[1] - 0.5);
    }
    // Always protect at least the strict card body itself (zero piercing ever!)
    r.xMin = Math.min(r.xMin, b.x);
    r.yMin = Math.min(r.yMin, b.y);
    r.xMax = Math.max(r.xMax, b.x + b.width);
    r.yMax = Math.max(r.yMax, b.y + b.height);
    paddedObstacles.push(r);
  }

  // Fast-path 1: clean collinear straight line when clear of every other node
  const otherObstacles = paddedObstacles.filter(
    (_, idx) => allBoxes[idx]?.id !== sourceBox?.id && allBoxes[idx]?.id !== targetBox?.id,
  );
  const horizOpposite =
    (sourcePosition === Position.Right && targetPosition === Position.Left && targetX > sourceX) ||
    (sourcePosition === Position.Left && targetPosition === Position.Right && sourceX > targetX);
  const vertOpposite =
    (sourcePosition === Position.Bottom && targetPosition === Position.Top && targetY > sourceY) ||
    (sourcePosition === Position.Top && targetPosition === Position.Bottom && sourceY > targetY);

  if (horizOpposite && Math.abs(targetY - sourceY) <= ALIGN_TOLERANCE) {
    const midY = (sourceY + targetY) / 2;
    if (!segmentBlockedByAny(sourceX, midY, targetX, midY, otherObstacles)) {
      return [
        [sourceX, midY],
        [targetX, midY],
      ];
    }
  }
  if (vertOpposite && Math.abs(targetX - sourceX) <= ALIGN_TOLERANCE) {
    const midX = (sourceX + targetX) / 2;
    if (!segmentBlockedByAny(midX, sourceY, midX, targetY, otherObstacles)) {
      return [
        [midX, sourceY],
        [midX, targetY],
      ];
    }
  }

  // Build exact non-uniform visibility rails from node margins, gutter centerlines, and stubs
  const rawXs: number[] = [startOut[0], endOut[0]];
  const rawYs: number[] = [startOut[1], endOut[1]];
  const marginXs = new Set<number>();
  const marginYs = new Set<number>();
  const centerXs = new Set<number>();
  const centerYs = new Set<number>();

  let minX = Math.min(sourceX, targetX, startOut[0], endOut[0]);
  let maxX = Math.max(sourceX, targetX, startOut[0], endOut[0]);
  let minY = Math.min(sourceY, targetY, startOut[1], endOut[1]);
  let maxY = Math.max(sourceY, targetY, startOut[1], endOut[1]);

  for (const b of allBoxes) {
    const r = paddedMap.get(b.id);
    const xL = r ? r.xMin : b.x - BASE_NODE_CLEARANCE;
    const xR = r ? r.xMax : b.x + b.width + BASE_NODE_CLEARANCE;
    const yT = r ? r.yMin : b.y - BASE_NODE_CLEARANCE;
    const yB = r ? r.yMax : b.y + b.height + BASE_NODE_CLEARANCE;
    rawXs.push(xL, xR);
    rawYs.push(yT, yB);
    marginXs.add(Math.round(xL));
    marginXs.add(Math.round(xR));
    marginYs.add(Math.round(yT));
    marginYs.add(Math.round(yB));
    if (b.x < minX) minX = b.x;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y < minY) minY = b.y;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }

  // Exact inter-column and inter-row gutter centerlines so routes float dead-center in whitespace
  for (let i = 0; i < allBoxes.length; i++) {
    const a = allBoxes[i]!;
    for (let j = i + 1; j < allBoxes.length; j++) {
      const b = allBoxes[j]!;
      if (b.x > a.x + a.width + 6) {
        const cx = (a.x + a.width + b.x) / 2;
        rawXs.push(cx);
        centerXs.add(Math.round(cx));
      } else if (a.x > b.x + b.width + 6) {
        const cx = (b.x + b.width + a.x) / 2;
        rawXs.push(cx);
        centerXs.add(Math.round(cx));
      }
      if (b.y > a.y + a.height + 6) {
        const cy = (a.y + a.height + b.y) / 2;
        rawYs.push(cy);
        centerYs.add(Math.round(cy));
      } else if (a.y > b.y + b.height + 6) {
        const cy = (b.y + b.height + a.y) / 2;
        rawYs.push(cy);
        centerYs.add(Math.round(cy));
      }
    }
  }

  // Direct midpoint rail between startOut and endOut for symmetric Z-shapes
  if (Math.abs(endOut[0] - startOut[0]) > 8) {
    const mx = (startOut[0] + endOut[0]) / 2;
    rawXs.push(mx);
    centerXs.add(Math.round(mx));
  }
  if (Math.abs(endOut[1] - startOut[1]) > 8) {
    const my = (startOut[1] + endOut[1]) / 2;
    rawYs.push(my);
    centerYs.add(Math.round(my));
  }

  // Outer perimeter rails around the entire board
  rawXs.push(minX - OUTER_RAIL_MARGIN, maxX + OUTER_RAIL_MARGIN);
  rawYs.push(minY - OUTER_RAIL_MARGIN, maxY + OUTER_RAIL_MARGIN);

  const xs = dedupeSortedCoords(rawXs, 2);
  const ys = dedupeSortedCoords(rawYs, 2);
  const nx = xs.length;
  const ny = ys.length;
  if (nx < 2 || ny < 2) return null;

  const nearestIdx = (arr: readonly number[], v: number): number => {
    let best = 0;
    let bestDiff = Math.abs(arr[0]! - v);
    for (let i = 1; i < arr.length; i++) {
      const d = Math.abs(arr[i]! - v);
      if (d < bestDiff) {
        bestDiff = d;
        best = i;
      }
    }
    return best;
  };

  const sxi = nearestIdx(xs, startOut[0]);
  const syi = nearestIdx(ys, startOut[1]);
  const txi = nearestIdx(xs, endOut[0]);
  const tyi = nearestIdx(ys, endOut[1]);

  const startExitDir = positionToDir(sourcePosition);
  const targetForbiddenEntryDir = positionToDir(targetPosition); // arriving in this dir means going 180° back into target

  const runSearch = (activeObstacles: readonly Rect[]): Array<[number, number]> | null => {
    // State index: ((yi * nx + xi) << 2) | dir
    const numStates = nx * ny * 4;
    const dist = new Float64Array(numStates);
    dist.fill(Infinity);
    const prevState = new Int32Array(numStates);
    prevState.fill(-1);
    const visited = new Uint8Array(numStates);

    const encode = (xi: number, yi: number, dir: AxisDir): number => ((yi * nx + xi) << 2) | dir;

    // Binary min-heap
    const heapCost: number[] = [];
    const heapState: number[] = [];

    const push = (cost: number, st: number) => {
      heapCost.push(cost);
      heapState.push(st);
      let i = heapCost.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapCost[p]! <= heapCost[i]!) break;
        [heapCost[p], heapCost[i]] = [heapCost[i]!, heapCost[p]!];
        [heapState[p], heapState[i]] = [heapState[i]!, heapState[p]!];
        i = p;
      }
    };

    const pop = (): [number, number] => {
      const topC = heapCost[0]!;
      const topS = heapState[0]!;
      const lastC = heapCost.pop()!;
      const lastS = heapState.pop()!;
      if (heapCost.length > 0) {
        heapCost[0] = lastC;
        heapState[0] = lastS;
        let i = 0;
        const n = heapCost.length;
        while (true) {
          const l = i * 2 + 1;
          const r = l + 1;
          let smallest = i;
          if (l < n && heapCost[l]! < heapCost[smallest]!) smallest = l;
          if (r < n && heapCost[r]! < heapCost[smallest]!) smallest = r;
          if (smallest === i) break;
          [heapCost[i], heapCost[smallest]] = [heapCost[smallest]!, heapCost[i]!];
          [heapState[i], heapState[smallest]] = [heapState[smallest]!, heapState[i]!];
          i = smallest;
        }
      }
      return [topC, topS];
    };

    const startState = encode(sxi, syi, startExitDir);
    dist[startState] = 0;
    push(0, startState);

    const stepDirs: ReadonlyArray<[AxisDir, number, number]> = [
      [0, 1, 0],
      [1, -1, 0],
      [2, 0, 1],
      [3, 0, -1],
    ];

    let goalState = -1;
    let bestGoalCost = Infinity;

    while (heapCost.length > 0) {
      const [curCost, curSt] = pop();
      if (visited[curSt]) continue;
      visited[curSt] = 1;
      if (curCost >= bestGoalCost) break;

      const curDir = (curSt & 3) as AxisDir;
      const cell = curSt >> 2;
      const xi = cell % nx;
      const yi = (cell - xi) / nx;

      if (xi === txi && yi === tyi) {
        // Reaching targetStub: ensure we do NOT need a 180° hairpin to enter targetAnchor,
        // and charge the full bend penalty for turning at targetStub so vertical/horizontal
        // legs stay dead-center in the gutter instead of hugging target cards!
        if (curDir !== targetForbiddenEntryDir) {
          const finalTurnCost = curDir === oppositeDir(targetForbiddenEntryDir) ? 0 : BEND_PENALTY;
          if (curCost + finalTurnCost < bestGoalCost) {
            bestGoalCost = curCost + finalTurnCost;
            goalState = curSt;
          }
        }
        continue;
      }

      const x1 = xs[xi]!;
      const y1 = ys[yi]!;
      const forbiddenRev = oppositeDir(curDir);

      for (const [d, dxStep, dyStep] of stepDirs) {
        // Strictly forbid 180° hairpins at every single node!
        if (d === forbiddenRev) continue;
        const nxi = xi + dxStep;
        const nyi = yi + dyStep;
        if (nxi < 0 || nxi >= nx || nyi < 0 || nyi >= ny) continue;

        const x2 = xs[nxi]!;
        const y2 = ys[nyi]!;
        if (segmentBlockedByAny(x1, y1, x2, y2, activeObstacles)) continue;

        const segLen = Math.abs(x2 - x1) + Math.abs(y2 - y1);
        const turnCost = d !== curDir ? BEND_PENALTY : 0;

        // Strongly prefer open gutter centerlines (0 penalty) over stub rails (+24) and card margins (+64)
        const isVert = dxStep === 0;
        const coordKey = Math.round(isVert ? x1 : y1);
        const isCenter = isVert ? centerXs.has(coordKey) : centerYs.has(coordKey);
        const isMargin = isVert ? marginXs.has(coordKey) : marginYs.has(coordKey);
        const hugCost = isCenter ? 0 : isMargin ? HUG_PENALTY : 24;

        // Keep parallel routes centered on the clean gutter spine; `nudgeParallelCorridorSegments`
        // handles symmetric lane separation afterwards so wires never get pushed onto card walls.
        const nextCost = curCost + segLen + turnCost + hugCost;
        const nextSt = encode(nxi, nyi, d);
        if (nextCost < dist[nextSt]!) {
          dist[nextSt] = nextCost;
          prevState[nextSt] = curSt;
          push(nextCost, nextSt);
        }
      }
    }

    if (goalState === -1) return null;

    const raw: Array<[number, number]> = [];
    let st = goalState;
    while (st !== -1) {
      const cell = st >> 2;
      const xi = cell % nx;
      const yi = (cell - xi) / nx;
      raw.push([xs[xi]!, ys[yi]!]);
      st = prevState[st]!;
    }
    raw.reverse();

    const full: Array<[number, number]> = [
      [sourceX, sourceY],
      startOut,
      ...raw,
      endOut,
      [targetX, targetY],
    ];
    return simplifyOrthogonalPoints(full);
  };

  // Primary pass: full adaptive padding around all nodes.
  // Secondary pass (only if cards are jammed tighter than padding): strict card bodies only.
  return runSearch(paddedObstacles) ?? runSearch(strictBodies);
}

interface InteriorSegment {
  edgeIdx: number;
  segIdx: number; // points[segIdx] -> points[segIdx + 1]
  coord: number; // X for vertical, Y for horizontal
  minSpan: number;
  maxSpan: number;
  orderHint: number; // secondary axis coordinate to minimize crossings
}

/**
 * Graph-level parallel lane nudging (libavoid-style channel separation):
 * Detects interior vertical/horizontal segments belonging to distinct edges that share
 * the same corridor track and overlap along their length, then separates them symmetrically
 * by `LANE_GAP` pixels clamped strictly inside the gutter's free clearance.
 */
function nudgeParallelCorridorSegments(
  polylines: Array<Array<[number, number]>>,
  allBoxes: readonly MeasuredNodeBox[],
): void {
  const applyAxisNudge = (isVertical: boolean) => {
    const segs: InteriorSegment[] = [];

    for (let eIdx = 0; eIdx < polylines.length; eIdx++) {
      const pts = polylines[eIdx]!;
      // Need at least 4 points (3 segments) to have a movable interior segment
      if (pts.length < 4) continue;
      for (let i = 1; i < pts.length - 2; i++) {
        const a = pts[i]!;
        const b = pts[i + 1]!;
        const segIsVert = Math.abs(a[0] - b[0]) < 0.75 && Math.abs(a[1] - b[1]) >= 4;
        const segIsHoriz = Math.abs(a[1] - b[1]) < 0.75 && Math.abs(a[0] - b[0]) >= 4;
        if (isVertical && !segIsVert) continue;
        if (!isVertical && !segIsHoriz) continue;

        const coord = isVertical ? a[0] : a[1];
        const minSpan = isVertical ? Math.min(a[1], b[1]) : Math.min(a[0], b[0]);
        const maxSpan = isVertical ? Math.max(a[1], b[1]) : Math.max(a[0], b[0]);
        const targetEnd = pts[pts.length - 1]!;
        const sourceEnd = pts[0]!;
        const orderHint = isVertical
          ? (sourceEnd[1] + targetEnd[1]) / 2
          : (sourceEnd[0] + targetEnd[0]) / 2;

        segs.push({
          edgeIdx: eIdx,
          segIdx: i,
          coord,
          minSpan,
          maxSpan,
          orderHint,
        });
      }
    }

    if (segs.length < 2) return;

    // Group segments sharing nearly identical primary coordinate (within 3px)
    segs.sort((a, b) => a.coord - b.coord);
    const coordGroups: InteriorSegment[][] = [];
    for (const s of segs) {
      const lastGroup = coordGroups[coordGroups.length - 1];
      if (lastGroup && Math.abs(s.coord - lastGroup[0]!.coord) <= 3) {
        lastGroup.push(s);
      } else {
        coordGroups.push([s]);
      }
    }

    for (const group of coordGroups) {
      if (group.length < 2) continue;

      // Connected components of overlapping spans along the perpendicular axis
      const used = new Uint8Array(group.length);
      for (let i = 0; i < group.length; i++) {
        if (used[i]) continue;
        const cluster: InteriorSegment[] = [group[i]!];
        used[i] = 1;
        let expanded = true;
        while (expanded) {
          expanded = false;
          for (let j = 0; j < group.length; j++) {
            if (used[j]) continue;
            const cand = group[j]!;
            const overlapsCluster = cluster.some(
              (m) => Math.min(m.maxSpan, cand.maxSpan) > Math.max(m.minSpan, cand.minSpan) - 2,
            );
            if (overlapsCluster) {
              cluster.push(cand);
              used[j] = 1;
              expanded = true;
            }
          }
        }

        // Only separate if at least 2 distinct edges overlap here
        const distinctEdges = new Set(cluster.map((c) => c.edgeIdx));
        if (distinctEdges.size < 2) continue;

        const baseCoord = cluster.reduce((sum, c) => sum + c.coord, 0) / cluster.length;
        const spanMin = Math.min(...cluster.map((c) => c.minSpan));
        const spanMax = Math.max(...cluster.map((c) => c.maxSpan));

        // Find free gutter bounds around `baseCoord` across [spanMin, spanMax]
        let lowBound = -Infinity;
        let highBound = Infinity;
        for (const box of allBoxes) {
          if (isVertical) {
            if (box.y + box.height <= spanMin - 4 || box.y >= spanMax + 4) continue;
            if (box.x + box.width <= baseCoord) {
              lowBound = Math.max(lowBound, box.x + box.width + MIN_NODE_CLEARANCE + 2);
            } else if (box.x >= baseCoord) {
              highBound = Math.min(highBound, box.x - MIN_NODE_CLEARANCE - 2);
            }
          } else {
            if (box.x + box.width <= spanMin - 4 || box.x >= spanMax + 4) continue;
            if (box.y + box.height <= baseCoord) {
              lowBound = Math.max(lowBound, box.y + box.height + MIN_NODE_CLEARANCE + 2);
            } else if (box.y >= baseCoord) {
              highBound = Math.min(highBound, box.y - MIN_NODE_CLEARANCE - 2);
            }
          }
        }

        // Also ensure nudging never pushes a stub past its source or target anchor
        for (const c of cluster) {
          const pts = polylines[c.edgeIdx]!;
          const prev = pts[c.segIdx - 1]!;
          const next = pts[c.segIdx + 2]!;
          if (isVertical) {
            const a = pts[c.segIdx]!;
            if (prev[0] < a[0]) lowBound = Math.max(lowBound, prev[0] + 10);
            if (prev[0] > a[0]) highBound = Math.min(highBound, prev[0] - 10);
            if (next[0] < a[0]) lowBound = Math.max(lowBound, next[0] + 10);
            if (next[0] > a[0]) highBound = Math.min(highBound, next[0] - 10);
          } else {
            const a = pts[c.segIdx]!;
            if (prev[1] < a[1]) lowBound = Math.max(lowBound, prev[1] + 10);
            if (prev[1] > a[1]) highBound = Math.min(highBound, prev[1] - 10);
            if (next[1] < a[1]) lowBound = Math.max(lowBound, next[1] + 10);
            if (next[1] > a[1]) highBound = Math.min(highBound, next[1] - 10);
          }
        }

        const freeWidth =
          Number.isFinite(lowBound) && Number.isFinite(highBound)
            ? Math.max(0, highBound - lowBound)
            : cluster.length * LANE_GAP * 2;
        if (freeWidth < 6) continue;

        cluster.sort((a, b) => a.orderHint - b.orderHint || a.edgeIdx - b.edgeIdx);
        const step = Math.min(LANE_GAP, freeWidth / Math.max(cluster.length, 1));
        const totalSpread = step * (cluster.length - 1);
        const startOffset = -totalSpread / 2;

        for (let k = 0; k < cluster.length; k++) {
          const item = cluster[k]!;
          const rawCoord = baseCoord + startOffset + k * step;
          const clampedCoord =
            Number.isFinite(lowBound) && Number.isFinite(highBound)
              ? clamp(rawCoord, lowBound, highBound)
              : rawCoord;
          const pts = polylines[item.edgeIdx]!;
          if (isVertical) {
            pts[item.segIdx] = [clampedCoord, pts[item.segIdx]![1]];
            pts[item.segIdx + 1] = [clampedCoord, pts[item.segIdx + 1]![1]];
          } else {
            pts[item.segIdx] = [pts[item.segIdx]![0], clampedCoord];
            pts[item.segIdx + 1] = [pts[item.segIdx + 1]![0], clampedCoord];
          }
        }
      }
    }
  };

  applyAxisNudge(true);
  applyAxisNudge(false);
}

/**
 * Draws a crisp smooth-cornered orthogonal SVG path with quadratic corner fillets
 * and computes the true arc-length midpoint for edge labels & toolbars.
 */
export function buildRoundedPolylinePath(
  pts: ReadonlyArray<[number, number]>,
  radius = ORTHO_CORNER_RADIUS,
): { path: string; labelX: number; labelY: number } {
  const clean = simplifyOrthogonalPoints(pts);
  if (clean.length < 2) {
    const p = clean[0] ?? [0, 0];
    return { path: `M ${p[0]} ${p[1]}`, labelX: p[0], labelY: p[1] };
  }
  if (clean.length === 2) {
    const [a, b] = [clean[0]!, clean[1]!];
    return {
      path: `M ${a[0]} ${a[1]} L ${b[0]} ${b[1]}`,
      labelX: (a[0] + b[0]) / 2,
      labelY: (a[1] + b[1]) / 2,
    };
  }

  let d = `M ${clean[0]![0]} ${clean[0]![1]}`;
  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1]!;
    const curr = clean[i]!;
    const next = clean[i + 1]!;
    const len1 = Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);
    const len2 = Math.hypot(next[0] - curr[0], next[1] - curr[1]);
    const r = Math.min(radius, len1 * 0.45, len2 * 0.45);

    const p1x = curr[0] - ((curr[0] - prev[0]) / (len1 || 1)) * r;
    const p1y = curr[1] - ((curr[1] - prev[1]) / (len1 || 1)) * r;
    const p2x = curr[0] + ((next[0] - curr[0]) / (len2 || 1)) * r;
    const p2y = curr[1] + ((next[1] - curr[1]) / (len2 || 1)) * r;

    d += ` L ${p1x} ${p1y} Q ${curr[0]} ${curr[1]} ${p2x} ${p2y}`;
  }
  const last = clean[clean.length - 1]!;
  d += ` L ${last[0]} ${last[1]}`;

  // Place label at exact midpoint along total polyline arc length
  let totalLen = 0;
  for (let i = 1; i < clean.length; i++) {
    totalLen += Math.hypot(clean[i]![0] - clean[i - 1]![0], clean[i]![1] - clean[i - 1]![1]);
  }
  let acc = 0;
  const half = totalLen / 2;
  let labelX = (clean[0]![0] + last[0]) / 2;
  let labelY = (clean[0]![1] + last[1]) / 2;
  for (let i = 1; i < clean.length; i++) {
    const seg = Math.hypot(clean[i]![0] - clean[i - 1]![0], clean[i]![1] - clean[i - 1]![1]);
    if (acc + seg >= half && seg > 0) {
      const frac = (half - acc) / seg;
      labelX = clean[i - 1]![0] + (clean[i]![0] - clean[i - 1]![0]) * frac;
      labelY = clean[i - 1]![1] + (clean[i]![1] - clean[i - 1]![1]) * frac;
      break;
    }
    acc += seg;
  }

  return { path: d, labelX, labelY };
}

/**
 * Single-edge obstacle-aware path builder (also used directly during interactive card dragging
 * with `skipDetour = true` for 60fps zero-lag responsiveness).
 */
export function buildSmartBoardEdgePath(
  endpoints: BorderEndpoints,
  allBoxes: readonly MeasuredNodeBox[],
  sourceId: string,
  targetId: string,
  skipDetour = false,
  style: EdgeRoutingStyle = "orthogonal",
): RoutedEdgePath {
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition } = endpoints;

  const boxById = new Map(allBoxes.map((b) => [b.id, b]));
  const sourceBox = boxById.get(sourceId);
  const targetBox = boxById.get(targetId);

  const strictBodies: Rect[] = allBoxes.map((b) => ({
    xMin: b.x,
    yMin: b.y,
    xMax: b.x + b.width,
    yMax: b.y + b.height,
  }));
  const paddedMap = buildAdaptiveObstacles(allBoxes);
  const otherObstacles: Rect[] = skipDetour
    ? []
    : allBoxes
        .filter((b) => b.id !== sourceId && b.id !== targetId)
        .map(
          (b) =>
            paddedMap.get(b.id) ?? {
              xMin: b.x - BASE_NODE_CLEARANCE,
              yMin: b.y - BASE_NODE_CLEARANCE,
              xMax: b.x + b.width + BASE_NODE_CLEARANCE,
              yMax: b.y + b.height + BASE_NODE_CLEARANCE,
            },
        );

  const horizOpposite =
    (sourcePosition === Position.Right && targetPosition === Position.Left && targetX > sourceX) ||
    (sourcePosition === Position.Left && targetPosition === Position.Right && sourceX > targetX);
  const vertOpposite =
    (sourcePosition === Position.Bottom && targetPosition === Position.Top && targetY > sourceY) ||
    (sourcePosition === Position.Top && targetPosition === Position.Bottom && sourceY > targetY);

  // Straight line fast-path when aligned and unobstructed
  if (horizOpposite && Math.abs(targetY - sourceY) <= ALIGN_TOLERANCE) {
    const y = (sourceY + targetY) / 2;
    if (!segmentBlockedByAny(sourceX, y, targetX, y, otherObstacles)) {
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
  if (vertOpposite && Math.abs(targetX - sourceX) <= ALIGN_TOLERANCE) {
    const x = (sourceX + targetX) / 2;
    if (!segmentBlockedByAny(x, sourceY, x, targetY, otherObstacles)) {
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

  // Fast-path during active card drag
  if (skipDetour) {
    if (style === "curved") {
      const bez = buildAdaptiveCubicBezier(
        sourceX,
        sourceY,
        sourcePosition,
        targetX,
        targetY,
        targetPosition,
        0.44,
      );
      return {
        path: bez.path,
        labelX: bez.labelX,
        labelY: bez.labelY,
        wasDetoured: false,
        waypoints: [
          [sourceX, sourceY],
          [targetX, targetY],
        ],
      };
    }
    // Lightweight smooth orthogonal preview while dragging
    const startOut = stepOut(sourcePosition, sourceX, sourceY, 22);
    const endOut = stepOut(targetPosition, targetX, targetY, 22);
    const midX = (startOut[0] + endOut[0]) / 2;
    const midY = (startOut[1] + endOut[1]) / 2;
    const isSourceHoriz = sourcePosition === Position.Left || sourcePosition === Position.Right;
    const pts: Array<[number, number]> = isSourceHoriz
      ? [
          [sourceX, sourceY],
          startOut,
          [midX, startOut[1]],
          [midX, endOut[1]],
          endOut,
          [targetX, targetY],
        ]
      : [
          [sourceX, sourceY],
          startOut,
          [startOut[0], midY],
          [endOut[0], midY],
          endOut,
          [targetX, targetY],
        ];
    const rounded = buildRoundedPolylinePath(pts, ORTHO_CORNER_RADIUS);
    return { ...rounded, wasDetoured: false, waypoints: simplifyOrthogonalPoints(pts) };
  }

  // Curved (n8n / Railway) mode: silky adaptive cubic Bezier whenever clear of ALL boxes
  if (style === "curved") {
    const bez = buildAdaptiveCubicBezier(
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
      0.44,
    );
    const allObstWithOwn = allBoxes.map((b) =>
      b.id === sourceId || b.id === targetId
        ? { xMin: b.x, yMin: b.y, xMax: b.x + b.width, yMax: b.y + b.height }
        : (paddedMap.get(b.id) ?? {
            xMin: b.x - BASE_NODE_CLEARANCE,
            yMin: b.y - BASE_NODE_CLEARANCE,
            xMax: b.x + b.width + BASE_NODE_CLEARANCE,
            yMax: b.y + b.height + BASE_NODE_CLEARANCE,
          }),
    );
    const sameSide = sourcePosition === targetPosition;
    const blocked =
      !sameSide &&
      sampleBezierBlocked(
        sourceX,
        sourceY,
        bez.c1[0],
        bez.c1[1],
        bez.c2[0],
        bez.c2[1],
        targetX,
        targetY,
        allObstWithOwn,
      );
    if (!sameSide && !blocked) {
      return {
        path: bez.path,
        labelX: bez.labelX,
        labelY: bez.labelY,
        wasDetoured: false,
        waypoints: [
          [sourceX, sourceY],
          [targetX, targetY],
        ],
      };
    }
  }

  // Orthogonal visibility-graph routing (default for Orthogonal mode & obstacle detours in Curved mode)
  const routedPts = routeOrthogonalVisibility(
    endpoints,
    sourceBox,
    targetBox,
    allBoxes,
    paddedMap,
    strictBodies,
  );
  if (routedPts && routedPts.length >= 2) {
    const radius = style === "curved" ? CURVED_DETOUR_RADIUS : ORTHO_CORNER_RADIUS;
    const rounded = buildRoundedPolylinePath(routedPts, radius);
    return {
      ...rounded,
      wasDetoured: routedPts.length > 2,
      waypoints: routedPts,
    };
  }

  // Graceful fallback if boxes completely overlap each other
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

/**
 * Graph-level coordinated routing pass across all visible edges on the Infra Board:
 * 1. Computes obstacle-aware cardinal handle anchors for every edge with side load balancing
 * 2. Deduplicates cardinal micro-sockets per `(nodeId, side)` so shared handles paint ONE crisp dot
 * 3. Routes all edges through the orthogonal visibility graph (with congestion awareness)
 * 4. Separates overlapping parallel interior segments into evenly spaced corridor lanes
 */
export function routeBoardEdges(
  allBoxes: readonly MeasuredNodeBox[],
  edges: readonly BoardEdgeInput[],
  style: EdgeRoutingStyle = "orthogonal",
): Map<string, CoordinatedEdgeRoute> {
  const routes = new Map<string, CoordinatedEdgeRoute>();
  if (allBoxes.length === 0 || edges.length === 0) return routes;

  const boxById = new Map(allBoxes.map((b) => [b.id, b]));
  const paddedMap = buildAdaptiveObstacles(allBoxes);
  const strictBodies: Rect[] = allBoxes.map((b) => ({
    xMin: b.x,
    yMin: b.y,
    xMax: b.x + b.width,
    yMax: b.y + b.height,
  }));

  // 1. Choose sides for cross-column & adjacent edges first so sideLoad accurately informs
  //    blocked same-column wrap-arounds (e.g. `inngest -> anilight-api`) to pick the quieter gutter!
  const sideLoad = new Map<string, number>();
  const bumpSide = (nodeId: string, side: Position) => {
    const k = `${nodeId}:${side}`;
    sideLoad.set(k, (sideLoad.get(k) ?? 0) + 1);
  };

  type PreparedEdge = {
    edge: BoardEdgeInput;
    sourceBox: MeasuredNodeBox;
    targetBox: MeasuredNodeBox;
    isBlockedVertical: boolean;
  };
  const prepared: PreparedEdge[] = [];
  for (const edge of edges) {
    const sourceBox = boxById.get(edge.source);
    const targetBox = boxById.get(edge.target);
    if (!sourceBox || !targetBox) continue;
    const dx =
      targetBox.x + targetBox.width / 2 - (sourceBox.x + sourceBox.width / 2);
    const gapX =
      dx >= 0
        ? targetBox.x - (sourceBox.x + sourceBox.width)
        : sourceBox.x - (targetBox.x + targetBox.width);
    const dy =
      targetBox.y + targetBox.height / 2 - (sourceBox.y + sourceBox.height / 2);
    const gapY =
      dy >= 0
        ? targetBox.y - (sourceBox.y + sourceBox.height)
        : sourceBox.y - (targetBox.y + targetBox.height);
    const isBlockedVertical =
      gapX < 16 && gapY >= 12 && isVerticalColumnBlocked(sourceBox, targetBox, allBoxes);
    prepared.push({ edge, sourceBox, targetBox, isBlockedVertical });
  }

  // Assign direct edges first, then blocked vertical wrap-arounds
  const endpointsById = new Map<string, BorderEndpoints>();
  for (const item of prepared) {
    if (item.isBlockedVertical) continue;
    const ep = getClampedFloatingEndpoints(item.sourceBox, item.targetBox, allBoxes, sideLoad);
    endpointsById.set(item.edge.id, ep);
    bumpSide(item.edge.source, ep.sourcePosition);
    bumpSide(item.edge.target, ep.targetPosition);
  }
  for (const item of prepared) {
    if (!item.isBlockedVertical) continue;
    const ep = getClampedFloatingEndpoints(item.sourceBox, item.targetBox, allBoxes, sideLoad);
    endpointsById.set(item.edge.id, ep);
    bumpSide(item.edge.source, ep.sourcePosition);
    bumpSide(item.edge.target, ep.targetPosition);
  }

  // 2. Deduplicate cardinal micro-sockets per (nodeId, side) for stepped mode,
  //    or fan sorted non-crossing ports across the card face for smart curved mode!
  const claimedSockets = new Set<string>();
  const socketFlags = new Map<string, { src: boolean; tgt: boolean }>();
  for (const item of prepared) {
    const ep = endpointsById.get(item.edge.id)!;
    const sk = `${item.edge.source}:${ep.sourcePosition}`;
    const tk = `${item.edge.target}:${ep.targetPosition}`;
    const src = !claimedSockets.has(sk);
    if (src) claimedSockets.add(sk);
    const tgt = !claimedSockets.has(tk);
    if (tgt) claimedSockets.add(tk);
    socketFlags.set(item.edge.id, { src, tgt });
  }
  if (style === "curved") {
    applyFannedPortOffsets(prepared, endpointsById, socketFlags);
  }

  // 3. Route edges (curved direct edges skip polyline nudging; orthogonal edges & curved detours join lane nudging)
  const orthoIndices: number[] = [];
  const orthoPolylines: Array<Array<[number, number]>> = [];

  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i]!;
    const ep = endpointsById.get(item.edge.id)!;
    const flags = socketFlags.get(item.edge.id)!;

    if (style === "curved") {
      const candidate = buildSmartBoardEdgePath(
        ep,
        allBoxes,
        item.edge.source,
        item.edge.target,
        false,
        "curved",
      );
      if (!candidate.wasDetoured) {
        routes.set(item.edge.id, {
          ...candidate,
          id: item.edge.id,
          endpoints: ep,
          renderSourceSocket: flags.src,
          renderTargetSocket: flags.tgt,
        });
        continue;
      }
    }

    const pts = routeOrthogonalVisibility(
      ep,
      item.sourceBox,
      item.targetBox,
      allBoxes,
      paddedMap,
      strictBodies,
    );

    if (pts && pts.length >= 2) {
      orthoIndices.push(i);
      orthoPolylines.push(pts);
    } else {
      const fallback = buildSmartBoardEdgePath(
        ep,
        allBoxes,
        item.edge.source,
        item.edge.target,
        true,
        style,
      );
      routes.set(item.edge.id, {
        ...fallback,
        id: item.edge.id,
        endpoints: ep,
        renderSourceSocket: flags.src,
        renderTargetSocket: flags.tgt,
      });
    }
  }

  // 4. Separate overlapping parallel interior segments into evenly spaced corridor tracks
  if (orthoPolylines.length > 1) {
    nudgeParallelCorridorSegments(orthoPolylines, allBoxes);
  }

  // 5. Finalize smooth rounded SVG paths
  const radius = style === "curved" ? CURVED_DETOUR_RADIUS : ORTHO_CORNER_RADIUS;
  for (let idx = 0; idx < orthoIndices.length; idx++) {
    const item = prepared[orthoIndices[idx]!]!;
    const ep = endpointsById.get(item.edge.id)!;
    const flags = socketFlags.get(item.edge.id)!;
    const pts = simplifyOrthogonalPoints(orthoPolylines[idx]!);
    const rounded = buildRoundedPolylinePath(pts, radius);
    routes.set(item.edge.id, {
      ...rounded,
      id: item.edge.id,
      endpoints: ep,
      wasDetoured: pts.length > 2,
      waypoints: pts,
      renderSourceSocket: flags.src,
      renderTargetSocket: flags.tgt,
    });
  }

  return routes;
}
