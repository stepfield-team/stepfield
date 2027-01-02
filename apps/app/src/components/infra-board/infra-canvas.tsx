import type {
  BoardEdge,
  BoardNode,
  Deployment,
  DetectedInfraNeed,
  ProviderId,
  ProjectBoardResponse,
} from "@stepfield/contracts";
import { Button } from "@stepfield/ui";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@stepfield/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@stepfield/ui/tooltip";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  ConnectionMode,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type EdgeTypes,
  type FitViewOptions,
  type NodeTypes,
} from "@xyflow/react";
import {
  GitCompareArrows,
  Grip,
  Layers,
  LayoutGrid,
  Maximize2,
  Minus,
  Network,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  Spline,
  Undo2,
  Wrench,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { api } from "~/lib/api";
import { AddServiceDialog } from "./add-service-dialog";
import {
  CARD_HEIGHT,
  CARD_WIDTH,
  computeClusterSpawnPositions,
  computeSmartAutoLayout,
  estimateCardHeight,
  repairNodeOverlaps,
  type NodePositionItem,
  type NodeSize,
} from "./board-layout";
import { EdgeQuickMenu } from "./edge-quick-menu";
import {
  routeBoardEdges,
  type EdgeRoutingStyle,
  type MeasuredNodeBox,
} from "./floating-edge-routing";
import { InfraDotConnectorEdge, type InfraDotEdge } from "./infra-dot-edge";
import { InfraServiceNode, type InfraFlowNode } from "./infra-service-node";
import { NodeQuickMenu, type InspectorInitialTab } from "./node-quick-menu";
import { RepoTreePanel } from "./repo-tree-panel";
import {
  ServiceInspectorDrawer,
  type DrawerTab,
} from "./service-inspector-drawer";

const NODE_TYPES: NodeTypes = {
  infraService: InfraServiceNode,
};

const EDGE_TYPES: EdgeTypes = {
  dotConnector: InfraDotConnectorEdge,
};

const FIT_VIEW_OPTIONS: FitViewOptions = {
  padding: { top: "96px", right: "96px", bottom: "96px", left: "112px" },
  maxZoom: 0.98,
  minZoom: 0.35,
};

const CONNECTION_LINE_STYLE = {
  stroke: "var(--accent)",
  strokeWidth: 1.75,
  strokeLinecap: "round" as const,
};

const SNAP_GRID: [number, number] = [20, 20];
const PRO_OPTIONS = { hideAttribution: true };
const BG_DOT_COLOR = "color-mix(in srgb, var(--foreground) 15%, transparent)";
const DELETE_KEY_CODES = ["Backspace", "Delete"];
const EDGE_STYLE_STORAGE_KEY = "sf-board-edge-style-v2";

function positionToHandleId(pos: Position): "left" | "right" | "top" | "bottom" {
  switch (pos) {
    case Position.Left:
      return "left";
    case Position.Right:
      return "right";
    case Position.Top:
      return "top";
    case Position.Bottom:
      return "bottom";
  }
}

function readStoredEdgeStyle(): EdgeRoutingStyle {
  if (typeof window === "undefined") return "curved";
  try {
    return window.localStorage.getItem(EDGE_STYLE_STORAGE_KEY) === "orthogonal"
      ? "orthogonal"
      : "curved";
  } catch {
    return "curved";
  }
}

type HistorySnapshot = NodePositionItem[];

function InfraCanvasInner({
  orgId,
  orgSlug,
  projectId,
  boardQueryKeyId,
  board,
  projectDeployments,
  addDialogOpen,
  onAddDialogOpenChange,
  onNotice,
  fullBleed = false,
}: {
  orgId: string;
  orgSlug: string;
  projectId: string;
  boardQueryKeyId?: string;
  board: ProjectBoardResponse;
  projectDeployments: Deployment[];
  addDialogOpen: boolean;
  onAddDialogOpenChange: (open: boolean) => void;
  onNotice: (notice: { kind: "ok" | "error"; text: string }) => void;
  fullBleed?: boolean;
}) {
  const boardKeySegment = boardQueryKeyId ?? projectId;
  const queryClient = useQueryClient();
  const rf = useReactFlow();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [edgeStyle, setEdgeStyle] = useState<EdgeRoutingStyle>("curved");
  const [drawerInitialTab, setDrawerInitialTab] = useState<DrawerTab | undefined>(undefined);
  const [drawerTabNonce, setDrawerTabNonce] = useState(0);
  const [quickMenu, setQuickMenu] = useState<{
    nodeId: string;
    x: number;
    y: number;
  } | null>(null);
  const [edgeMenu, setEdgeMenu] = useState<{
    edgeId: string;
    x: number;
    y: number;
  } | null>(null);
  const [addDialogHint, setAddDialogHint] = useState<{
    provider: ProviderId | null;
    query: string;
  }>({ provider: null, query: "" });
  const [visibleEdgeLabels, setVisibleEdgeLabels] = useState<Set<string>>(() => new Set());
  const [hideConnections, setHideConnections] = useState(false);
  const [showDeployEdges, setShowDeployEdges] = useState(true);
  const [showServiceLinks, setShowServiceLinks] = useState(true);
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const [layersMenuOpen, setLayersMenuOpen] = useState(false);
  const [syncingBoard, setSyncingBoard] = useState(false);
  const [refreshingTree, setRefreshingTree] = useState(false);
  const [history, setHistory] = useState<HistorySnapshot[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [layoutRevision, setLayoutRevision] = useState(0);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<{
    targetProjectId: string;
    positions: Array<{ serviceId: string; x: number; y: number }>;
  } | null>(null);
  const clickTimerRef = useRef<number | null>(null);
  const lastEnrichedScanRef = useRef<string | null>(null);
  const persistedSpawnIdsRef = useRef<Set<string>>(new Set());
  const localPositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const selectedNodeIdRef = useRef<string | null>(null);
  selectedNodeIdRef.current = selectedNodeId;

  useEffect(() => {
    setEdgeStyle(readStoredEdgeStyle());
  }, []);

  const handleToggleEdgeStyle = useCallback(() => {
    setEdgeStyle((prev) => {
      const next: EdgeRoutingStyle = prev === "orthogonal" ? "curved" : "orthogonal";
      try {
        window.localStorage.setItem(EDGE_STYLE_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors
      }
      return next;
    });
    setLayoutMenuOpen(false);
  }, []);

  const setInteractingClass = useCallback((active: boolean) => {
    const el = canvasWrapRef.current;
    if (!el) return;
    if (active) el.classList.add("sf-board-interacting");
    else el.classList.remove("sf-board-interacting");
  }, []);

  const detectedAppsQuery = useQuery({
    queryKey: ["project-detected-apps", orgId, projectId],
    queryFn: () => api.getProjectDetectedApps(projectId, orgId),
    enabled: Boolean(orgId && projectId),
    staleTime: 60_000,
    retry: 1,
  });

  useEffect(() => {
    const res = detectedAppsQuery.data;
    if (!res || !res.enrichedCount || res.enrichedCount <= 0) return;
    if (lastEnrichedScanRef.current === res.scannedAt) return;
    lastEnrichedScanRef.current = res.scannedAt;
    void queryClient.invalidateQueries({ queryKey: ["project-board", orgId] });
    void queryClient.invalidateQueries({ queryKey: ["services", orgId] });
  }, [detectedAppsQuery.data, orgId, queryClient]);

  const handleRefreshDetectedApps = useCallback(async () => {
    if (refreshingTree || !orgId || !projectId) return;
    setRefreshingTree(true);
    try {
      const fresh = await api.getProjectDetectedApps(projectId, orgId, true);
      queryClient.setQueryData(["project-detected-apps", orgId, projectId], fresh);
      if (fresh.enrichedCount && fresh.enrichedCount > 0) {
        lastEnrichedScanRef.current = fresh.scannedAt;
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["project-board", orgId] }),
          queryClient.invalidateQueries({ queryKey: ["services", orgId] }),
        ]);
      }
      onNotice({
        kind: "ok",
        text: `Scanned repository tree (${fresh.apps.length} deployable ${fresh.apps.length === 1 ? "app" : "apps"} detected).`,
      });
    } catch (err) {
      onNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not rescan repository tree.",
      });
    } finally {
      setRefreshingTree(false);
    }
  }, [refreshingTree, orgId, projectId, queryClient, onNotice]);

  const updateMappingMutation = useMutation({
    mutationFn: (args: { node: BoardNode; appId: string | null }) =>
      api.updateBoardServiceMapping(projectId, args.node.id, args.appId, orgId),
    onSuccess: (res, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId] });
      void queryClient.invalidateQueries({
        queryKey: ["project-detected-apps", orgId, projectId],
      });
      void queryClient.invalidateQueries({ queryKey: ["services", orgId] });
      onNotice({
        kind: "ok",
        text:
          vars.appId === null
            ? `Cleared Project Tree mapping for "${vars.node.label}".`
            : `Mapped "${vars.node.label}" to ${res.rootDirectory === "." ? (res.repoFullName ?? "root") : (res.rootDirectory ?? "project tree")}${res.frameworkLabel ? ` (${res.frameworkLabel})` : ""}.`,
      });
    },
    onError: (err) => {
      onNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not update project tree mapping.",
      });
    },
  });

  const handleOpenAddDialog = useCallback(
    (hint?: { provider: ProviderId | null; query: string }) => {
      setAddDialogHint(hint ?? { provider: null, query: "" });
      onAddDialogOpenChange(true);
    },
    [onAddDialogOpenChange],
  );

  const handleAddMissingInfra = useCallback(
    (need: DetectedInfraNeed) => {
      const connectedMatch = need.suggestedProviders.find((p) =>
        board.connectedProviders.some((c) => c.provider === p && c.connected),
      );
      const primaryProvider = connectedMatch ?? need.suggestedProviders[0] ?? null;
      handleOpenAddDialog({
        provider: primaryProvider,
        query: connectedMatch ? "" : need.kind === "database" ? "postgres" : need.kind === "cache" ? "redis" : "",
      });
    },
    [board.connectedProviders, handleOpenAddDialog],
  );

  const handleSelectMappedNode = useCallback(
    (serviceId: string) => {
      setQuickMenu(null);
      setEdgeMenu(null);
      setSelectedNodeId(serviceId);
      void rf.fitView({
        nodes: [{ id: serviceId }],
        duration: 280,
        maxZoom: 1.05,
        padding: 0.45,
      });
    },
    [rf],
  );

  useEffect(() => {
    return () => {
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current);
      }
    };
  }, []);

  const smartFallbackPositions = useMemo(() => {
    const placed: Array<{ id: string; kind: BoardNode["kind"]; x: number; y: number }> = [];
    const unplaced: BoardNode[] = [];

    for (const n of board.nodes) {
      const local = localPositionsRef.current.get(n.id);
      const saved =
        typeof n.positionX === "number" && typeof n.positionY === "number"
          ? { x: n.positionX, y: n.positionY }
          : null;
      const pos = local ?? saved;
      if (pos) {
        placed.push({ id: n.id, kind: n.kind, x: pos.x, y: pos.y });
      } else {
        unplaced.push(n);
      }
    }

    const result = new Map<string, { x: number; y: number }>();
    if (placed.length === 0) {
      const laid = computeSmartAutoLayout(board.nodes, board.edges);
      for (const p of laid) result.set(p.id, { x: p.x, y: p.y });
      return result;
    }

    for (const p of placed) result.set(p.id, { x: p.x, y: p.y });
    if (unplaced.length > 0) {
      const spawned = computeClusterSpawnPositions(unplaced, placed, board.edges);
      for (const p of spawned) result.set(p.id, { x: p.x, y: p.y });
    }
    return result;
  }, [board.nodes, board.edges]);

  const [nodes, setNodes, onNodesChange] = useNodesState<InfraFlowNode>(
    board.nodes.map((n) => {
      const pos =
        typeof n.positionX === "number" && typeof n.positionY === "number"
          ? { x: n.positionX, y: n.positionY }
          : (smartFallbackPositions.get(n.id) ?? { x: 120, y: 100 });
      return {
        id: n.id,
        type: "infraService" as const,
        position: pos,
        data: {
          node: n,
          selected: false,
        },
      };
    }),
  );

  useEffect(() => {
    setNodes((prev) => {
      const prevById = new Map(prev.map((item) => [item.id, item]));
      const next = board.nodes.map((n) => {
        const existing = prevById.get(n.id);
        const localPos = localPositionsRef.current.get(n.id);
        const savedPos =
          typeof n.positionX === "number" && typeof n.positionY === "number"
            ? { x: n.positionX, y: n.positionY }
            : null;
        const pos =
          existing?.position ??
          localPos ??
          savedPos ??
          smartFallbackPositions.get(n.id) ??
          { x: 120, y: 100 };
        localPositionsRef.current.set(n.id, pos);
        const isSel = n.id === selectedNodeIdRef.current;
        if (
          existing &&
          existing.data.node === n &&
          existing.data.selected === isSel &&
          existing.position.x === pos.x &&
          existing.position.y === pos.y
        ) {
          return existing;
        }
        return existing
          ? {
              ...existing,
              position: pos,
              selected: existing.selected ?? isSel,
              data: {
                node: n,
                selected: isSel,
              },
            }
          : {
              id: n.id,
              type: "infraService" as const,
              position: pos,
              selected: isSel,
              data: {
                node: n,
                selected: isSel,
              },
            };
      });
      return next;
    });
    setLayoutRevision((r) => r + 1);
  }, [board.nodes, smartFallbackPositions, setNodes]);

  useEffect(() => {
    setNodes((curr) =>
      curr.map((item) => {
        const isSel = item.id === selectedNodeId;
        if (item.data.selected === isSel && Boolean(item.selected) === isSel) return item;
        return {
          ...item,
          selected: isSel,
          data: {
            ...item.data,
            selected: isSel,
          },
        };
      }),
    );
  }, [selectedNodeId, setNodes]);

  const historySeededRef = useRef(false);
  useEffect(() => {
    if (!historySeededRef.current && board.nodes.length > 0) {
      historySeededRef.current = true;
      const initialSnap = board.nodes.map((n) => {
        const pos =
          localPositionsRef.current.get(n.id) ??
          (typeof n.positionX === "number" && typeof n.positionY === "number"
            ? { x: n.positionX, y: n.positionY }
            : (smartFallbackPositions.get(n.id) ?? { x: 120, y: 100 }));
        return { id: n.id, x: pos.x, y: pos.y };
      });
      setHistory([initialSnap]);
      setHistoryIdx(0);
    }
  }, [board.nodes, smartFallbackPositions]);

  // Track real DOM-measured card rectangles (updating only when settled, never mid-drag)
  // so obstacle avoidance uses exact card heights (repo badges, health alerts, compact cards).
  const isAnyNodeDragging = nodes.some((n) => n.dragging);
  const measuredBoxesSignature = isAnyNodeDragging
    ? "dragging"
    : nodes
        .map(
          (n) =>
            `${n.id}:${Math.round(n.position.x)},${Math.round(n.position.y)},${Math.round(n.measured?.width ?? CARD_WIDTH)},${Math.round(n.measured?.height ?? estimateCardHeight(n.data.node))}`,
        )
        .join("|");

  const settledObstacleBoxesRef = useRef<MeasuredNodeBox[]>([]);
  const obstacleBoxes = useMemo<MeasuredNodeBox[]>(() => {
    if (measuredBoxesSignature === "dragging") {
      return settledObstacleBoxesRef.current;
    }
    const boxes: MeasuredNodeBox[] = nodes.map((n) => ({
      id: n.id,
      x: n.position.x,
      y: n.position.y,
      width: n.measured?.width ?? CARD_WIDTH,
      height: n.measured?.height ?? estimateCardHeight(n.data.node),
    }));
    settledObstacleBoxesRef.current = boxes;
    return boxes;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed strictly by settled measured geometry
  }, [measuredBoxesSignature]);

  const visibleBoardEdges = useMemo(() => {
    if (hideConnections) return [];
    return board.edges.filter((e) => {
      if (e.edgeKind === "connects") return showServiceLinks;
      if (e.edgeKind === "deploys" || e.edgeKind === "dns_route") {
        return showDeployEdges;
      }
      return showDeployEdges || showServiceLinks;
    });
  }, [board.edges, hideConnections, showDeployEdges, showServiceLinks]);

  // Coordinated graph-level routing pass (visibility graph + parallel corridor lane nudging)
  const routedEdgesMap = useMemo(
    () => routeBoardEdges(obstacleBoxes, visibleBoardEdges, edgeStyle),
    [obstacleBoxes, visibleBoardEdges, edgeStyle],
  );

  const computedEdges = useMemo<InfraDotEdge[]>(() => {
    void layoutRevision;
    if (visibleBoardEdges.length === 0) return [];

    const anyNodeSelected = Boolean(selectedNodeId);

    return visibleBoardEdges.map((e, idx) => {
      const connectedToSelected =
        selectedNodeId === e.source || selectedNodeId === e.target;
      const hovered = hoveredEdgeId === e.id;
      const routed = routedEdgesMap.get(e.id);

      return {
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: routed ? positionToHandleId(routed.endpoints.sourcePosition) : "right",
        targetHandle: routed ? positionToHandleId(routed.endpoints.targetPosition) : "left",
        type: "dotConnector",
        zIndex: hovered ? 25 : connectedToSelected ? 12 : 0,
        data: {
          edgeKind: e.edgeKind,
          label: e.label,
          showLabel: visibleEdgeLabels.has(e.id),
          animatedFlow: showDeployEdges,
          connectedToSelected,
          anyNodeSelected,
          hovered,
          edgeStyle,
          routed,
          obstacleBoxes,
          // Negative stagger so pulses start visibly gliding the instant a node is selected
          pulseDelaySec: -(idx % 4) * 0.42,
        },
      };
    });
  }, [
    visibleBoardEdges,
    routedEdgesMap,
    showDeployEdges,
    visibleEdgeLabels,
    layoutRevision,
    selectedNodeId,
    hoveredEdgeId,
    edgeStyle,
    obstacleBoxes,
  ]);

  const [edges, setEdges, onEdgesChange] = useEdgesState<InfraDotEdge>(computedEdges);

  useEffect(() => {
    setEdges((prev) => {
      const selectedById = new Set(prev.filter((e) => e.selected).map((e) => e.id));
      return computedEdges.map((e) =>
        selectedById.has(e.id) ? { ...e, selected: true } : e,
      );
    });
  }, [computedEdges, setEdges]);

  const saveLayoutMutation = useMutation({
    mutationFn: (payload: {
      targetProjectId: string;
      positions: Array<{ serviceId: string; x: number; y: number }>;
    }) => api.saveBoardLayout(payload.targetProjectId, { positions: payload.positions }, orgId),
  });

  // Flush any pending debounced layout save strictly to its originating projectId on unmount
  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const pending = pendingSaveRef.current;
      if (pending) {
        pendingSaveRef.current = null;
        void api
          .saveBoardLayout(pending.targetProjectId, { positions: pending.positions }, orgId)
          .catch(() => undefined);
      }
    };
  }, [orgId]);

  // Persist cluster-adjacent spawn coordinates for newly mapped nodes so they stay near the cluster
  useEffect(() => {
    const hasExistingSaved = board.nodes.some(
      (n) => typeof n.positionX === "number" && typeof n.positionY === "number",
    );
    if (!hasExistingSaved) return;
    const toPersist: Array<{ serviceId: string; x: number; y: number }> = [];
    for (const n of board.nodes) {
      if (
        typeof n.positionX !== "number" &&
        typeof n.positionY !== "number" &&
        !persistedSpawnIdsRef.current.has(n.id)
      ) {
        const pos = localPositionsRef.current.get(n.id) ?? smartFallbackPositions.get(n.id);
        if (pos) {
          persistedSpawnIdsRef.current.add(n.id);
          toPersist.push({
            serviceId: n.id,
            x: Math.round(pos.x),
            y: Math.round(pos.y),
          });
        }
      }
    }
    if (toPersist.length > 0) {
      saveLayoutMutation.mutate({ targetProjectId: projectId, positions: toPersist });
    }
  }, [board.nodes, smartFallbackPositions, saveLayoutMutation, projectId]);

  const boardQueryKey = ["project-board", orgId, boardKeySegment] as const;

  const createEdgeMutation = useMutation({
    mutationFn: (conn: Connection) =>
      api.createBoardEdge(
        projectId,
        {
          sourceServiceId: conn.source!,
          targetServiceId: conn.target!,
          edgeKind: "connects",
        },
        orgId,
      ),
    onMutate: async (conn) => {
      await queryClient.cancelQueries({ queryKey: boardQueryKey });
      const prev = queryClient.getQueryData<ProjectBoardResponse>(boardQueryKey);
      const tempId = `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      if (conn.source && conn.target) {
        const optimisticEdge: BoardEdge = {
          id: tempId,
          source: conn.source,
          target: conn.target,
          edgeKind: "connects",
        };
        queryClient.setQueryData<ProjectBoardResponse>(boardQueryKey, (old) => {
          if (!old) return old;
          if (
            old.edges.some(
              (e) =>
                (e.source === conn.source && e.target === conn.target) ||
                (e.source === conn.target && e.target === conn.source),
            )
          ) {
            return old;
          }
          return { ...old, edges: [...old.edges, optimisticEdge] };
        });
      }
      return { prev, tempId };
    },
    onSuccess: (res, conn, ctx) => {
      queryClient.setQueryData<ProjectBoardResponse>(boardQueryKey, (old) => {
        if (!old) return old;
        const serverId = res.id ?? ctx?.tempId;
        const withoutTemp = old.edges.filter((e) => e.id !== ctx?.tempId && e.id !== serverId);
        if (!conn.source || !conn.target) return { ...old, edges: withoutTemp };
        return {
          ...old,
          edges: [
            ...withoutTemp,
            {
              id: serverId,
              source: conn.source,
              target: conn.target,
              edgeKind:
                res.edgeKind === "deploys" ||
                res.edgeKind === "dns_route" ||
                res.edgeKind === "observes" ||
                res.edgeKind === "connects"
                  ? res.edgeKind
                  : "connects",
            },
          ],
        };
      });
      if (res.sourceName && res.targetName) {
        onNotice({
          kind: "ok",
          text: `Mapped connection (${res.sourceName} → ${res.targetName}).`,
        });
      } else {
        onNotice({ kind: "ok", text: "Mapped service relationship on Infra Board." });
      }
    },
    onError: (err, _conn, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(boardQueryKey, ctx.prev);
      onNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not save connection.",
      });
    },
  });

  const updateEdgeMutation = useMutation({
    mutationFn: (args: {
      edge: BoardEdge;
      edgeKind?: BoardEdge["edgeKind"];
      reverse?: boolean;
    }) =>
      api.updateBoardEdge(
        projectId,
        args.edge.id,
        { edgeKind: args.edgeKind, reverse: args.reverse },
        orgId,
      ),
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: boardQueryKey });
      const prev = queryClient.getQueryData<ProjectBoardResponse>(boardQueryKey);
      queryClient.setQueryData<ProjectBoardResponse>(boardQueryKey, (old) => {
        if (!old) return old;
        return {
          ...old,
          edges: old.edges.map((e) =>
            e.id !== vars.edge.id
              ? e
              : {
                  ...e,
                  source: vars.reverse ? e.target : e.source,
                  target: vars.reverse ? e.source : e.target,
                  edgeKind: vars.edgeKind ?? e.edgeKind,
                },
          ),
        };
      });
      return { prev };
    },
    onSuccess: (_res, vars) => {
      onNotice({
        kind: "ok",
        text: vars.reverse
          ? "Reversed connection direction."
          : `Updated connection type to ${vars.edgeKind}.`,
      });
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(boardQueryKey, ctx.prev);
      onNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not update connection.",
      });
    },
  });

  const deleteEdgeMutation = useMutation({
    mutationFn: (edge: BoardEdge) => api.deleteBoardEdge(projectId, edge.id, orgId),
    onMutate: async (edge) => {
      await queryClient.cancelQueries({ queryKey: boardQueryKey });
      const prev = queryClient.getQueryData<ProjectBoardResponse>(boardQueryKey);
      queryClient.setQueryData<ProjectBoardResponse>(boardQueryKey, (old) => {
        if (!old) return old;
        return { ...old, edges: old.edges.filter((e) => e.id !== edge.id) };
      });
      return { prev };
    },
    onSuccess: () => {
      onNotice({ kind: "ok", text: "Connection removed from Infra Board." });
    },
    onError: (err, _edge, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(boardQueryKey, ctx.prev);
      onNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not remove connection.",
      });
    },
  });

  const unlinkQuickNodeMutation = useMutation({
    mutationFn: (node: BoardNode) => api.removeBoardService(projectId, node.id, orgId),
    onSuccess: (_res, node) => {
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["project-detected-apps", orgId, projectId] });
      void queryClient.invalidateQueries({ queryKey: ["services", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["linkable-resources", orgId, projectId] });
      if (selectedNodeId === node.id) setSelectedNodeId(null);
      onNotice({
        kind: "ok",
        text: `Unlinked "${node.label}" from this project (your cloud service remains untouched).`,
      });
    },
    onError: (err) => {
      onNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not unlink service.",
      });
    },
  });

  const activeConnectionIds = useMemo(
    () =>
      board.connectedProviders
        .filter((c) => c.connected && c.connectionId)
        .map((c) => c.connectionId!),
    [board.connectedProviders],
  );

  const handleSyncBoard = useCallback(async () => {
    if (syncingBoard || activeConnectionIds.length === 0) return;
    setSyncingBoard(true);
    try {
      await Promise.allSettled(
        activeConnectionIds.map((connId) => api.syncConnection(connId, orgId)),
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["project-board", orgId] }),
        queryClient.invalidateQueries({ queryKey: ["project-detected-apps", orgId, projectId] }),
        queryClient.invalidateQueries({ queryKey: ["deployments", orgId] }),
        queryClient.invalidateQueries({ queryKey: ["linkable-resources", orgId, projectId] }),
      ]);
      onNotice({ kind: "ok", text: "Synced live infrastructure from connected providers." });
    } finally {
      setSyncingBoard(false);
    }
  }, [syncingBoard, activeConnectionIds, orgId, projectId, queryClient, onNotice]);

  const persistPositions = useCallback(
    (snapshot: HistorySnapshot) => {
      const roundedById = new Map<string, { x: number; y: number }>();
      for (const p of snapshot) {
        const pos = { x: Math.round(p.x), y: Math.round(p.y) };
        localPositionsRef.current.set(p.id, pos);
        roundedById.set(p.id, pos);
      }

      queryClient.setQueryData<ProjectBoardResponse>(
        ["project-board", orgId, boardKeySegment],
        (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            nodes: prev.nodes.map((node) => {
              const next = roundedById.get(node.id);
              return next ? { ...node, positionX: next.x, positionY: next.y } : node;
            }),
          };
        },
      );

      const positionsPayload = snapshot.map((p) => ({
        serviceId: p.id,
        x: Math.round(p.x),
        y: Math.round(p.y),
      }));
      pendingSaveRef.current = {
        targetProjectId: projectId,
        positions: positionsPayload,
      };
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        const pending = pendingSaveRef.current;
        if (!pending) return;
        pendingSaveRef.current = null;
        saveLayoutMutation.mutate(pending);
      }, 280);
    },
    [saveLayoutMutation, queryClient, orgId, boardKeySegment, projectId],
  );

  const pushHistory = useCallback(
    (snapshot: HistorySnapshot) => {
      setHistory((prev) => [...prev.slice(0, historyIdx + 1), snapshot].slice(-20));
      setHistoryIdx((prev) => Math.min(prev + 1, 19));
    },
    [historyIdx],
  );

  const fitCanvasWithGap = useCallback(
    (duration = 240) => {
      void rf.fitView({ ...FIT_VIEW_OPTIONS, duration });
    },
    [rf],
  );

  const onNodeDragStart = useCallback(() => {
    setInteractingClass(true);
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    setQuickMenu(null);
  }, [setInteractingClass]);

  const onNodeDragStop = useCallback(() => {
    setInteractingClass(false);
    const liveNodes = rf.getNodes();
    const snap = liveNodes.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y }));
    pushHistory(snap);
    persistPositions(snap);
    setLayoutRevision((r) => r + 1);
  }, [rf, pushHistory, persistPositions, setInteractingClass]);

  const applyPositions = useCallback(
    (nextPositions: NodePositionItem[], shouldFit = true) => {
      const posById = new Map(nextPositions.map((p) => [p.id, p]));
      setNodes((curr) =>
        curr.map((item) => {
          const match = posById.get(item.id);
          return match ? { ...item, position: { x: match.x, y: match.y } } : item;
        }),
      );
      pushHistory(nextPositions);
      persistPositions(nextPositions);
      setLayoutRevision((r) => r + 1);
      if (shouldFit) {
        window.setTimeout(() => fitCanvasWithGap(260), 40);
      }
    },
    [setNodes, pushHistory, persistPositions, fitCanvasWithGap],
  );

  const handleAutoLayout = useCallback(() => {
    setLayoutMenuOpen(false);
    const liveHeights = new Map<string, number>();
    for (const n of rf.getNodes()) {
      if (typeof n.measured?.height === "number" && n.measured.height > 0) {
        liveHeights.set(n.id, n.measured.height);
      }
    }
    const arranged = computeSmartAutoLayout(board.nodes, board.edges, liveHeights);
    applyPositions(arranged, true);
  }, [rf, board.nodes, board.edges, applyPositions]);

  const handleRepairOverlaps = useCallback(() => {
    setLayoutMenuOpen(false);
    const liveNodes = rf.getNodes();
    const current = liveNodes.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y }));
    const sizes = new Map<string, NodeSize>();
    for (const n of liveNodes) {
      sizes.set(n.id, {
        width: n.measured?.width ?? CARD_WIDTH,
        height: n.measured?.height ?? CARD_HEIGHT,
      });
    }
    const { positions, repairedCount } = repairNodeOverlaps(current, sizes);
    if (repairedCount === 0) {
      onNotice({ kind: "ok", text: "No overlapping service cards found." });
      return;
    }
    applyPositions(positions, true);
    onNotice({ kind: "ok", text: "Separated overlapping service cards." });
  }, [rf, applyPositions, onNotice]);

  const handleResetCanvas = useCallback(() => {
    setLayoutMenuOpen(false);
    setHideConnections(false);
    setShowDeployEdges(true);
    setShowServiceLinks(true);
    const liveHeights = new Map<string, number>();
    for (const n of rf.getNodes()) {
      if (typeof n.measured?.height === "number" && n.measured.height > 0) {
        liveHeights.set(n.id, n.measured.height);
      }
    }
    const arranged = computeSmartAutoLayout(board.nodes, board.edges, liveHeights);
    applyPositions(arranged, true);
  }, [rf, board.nodes, board.edges, applyPositions]);

  const applyHistoryAt = useCallback(
    (idx: number) => {
      const snap = history[idx];
      if (!snap) return;
      setHistoryIdx(idx);
      const posById = new Map(snap.map((p) => [p.id, p]));
      setNodes((curr) =>
        curr.map((item) => {
          const match = posById.get(item.id);
          return match ? { ...item, position: { x: match.x, y: match.y } } : item;
        }),
      );
      persistPositions(snap);
      setLayoutRevision((r) => r + 1);
    },
    [history, setNodes, persistPositions],
  );

  const handleNodeClick = useCallback((ev: ReactMouseEvent, n: InfraFlowNode) => {
    if (ev.detail >= 2) return;
    setQuickMenu(null);
    setEdgeMenu(null);
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
    }
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      setSelectedNodeId(n.id);
    }, 190);
  }, []);

  const handleNodeDoubleClick = useCallback((ev: ReactMouseEvent, n: InfraFlowNode) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    setEdgeMenu(null);
    setQuickMenu({
      nodeId: n.id,
      x: ev.clientX,
      y: ev.clientY,
    });
  }, []);

  const handleNodeContextMenu = useCallback((ev: ReactMouseEvent, n: InfraFlowNode) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    setEdgeMenu(null);
    setQuickMenu({
      nodeId: n.id,
      x: ev.clientX,
      y: ev.clientY,
    });
  }, []);

  const handleEdgeClick = useCallback(() => {
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    setQuickMenu(null);
    setEdgeMenu(null);
    setSelectedNodeId(null);
  }, []);

  const handleEdgeMouseEnter = useCallback((_ev: ReactMouseEvent, edge: InfraDotEdge) => {
    setHoveredEdgeId(edge.id);
  }, []);

  const handleEdgeMouseLeave = useCallback((_ev: ReactMouseEvent, edge: InfraDotEdge) => {
    setHoveredEdgeId((curr) => (curr === edge.id ? null : curr));
  }, []);

  const handleEdgeDoubleClick = useCallback((ev: ReactMouseEvent, edge: InfraDotEdge) => {
    ev.preventDefault();
    ev.stopPropagation();
    setQuickMenu(null);
    setEdgeMenu({
      edgeId: edge.id,
      x: ev.clientX,
      y: ev.clientY,
    });
  }, []);

  const handleDelete = useCallback(
    ({
      nodes: deletedNodes,
      edges: deletedEdges,
    }: {
      nodes: InfraFlowNode[];
      edges: InfraDotEdge[];
    }) => {
      const deletedNodeIds = new Set(deletedNodes.map((n) => n.id));
      if (deletedNodes.length > 0) {
        setQuickMenu(null);
        for (const n of deletedNodes) {
          const match = board.nodes.find((bn) => bn.id === n.id);
          if (match) {
            unlinkQuickNodeMutation.mutate(match);
          }
        }
      }
      if (deletedEdges.length > 0) {
        setEdgeMenu(null);
        for (const edge of deletedEdges) {
          // Unlinking a node already deletes its incident edges server-side; skip redundant edge DELETEs
          if (deletedNodeIds.has(edge.source) || deletedNodeIds.has(edge.target)) {
            continue;
          }
          const match = board.edges.find((e) => e.id === edge.id);
          if (match) {
            deleteEdgeMutation.mutate(match);
          }
        }
      }
    },
    [board.nodes, board.edges, unlinkQuickNodeMutation, deleteEdgeMutation],
  );

  const handleEdgeContextMenu = useCallback((ev: ReactMouseEvent, edge: InfraDotEdge) => {
    ev.preventDefault();
    ev.stopPropagation();
    setQuickMenu(null);
    setEdgeMenu({
      edgeId: edge.id,
      x: ev.clientX,
      y: ev.clientY,
    });
  }, []);

  const handlePaneClick = useCallback(() => {
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    setQuickMenu(null);
    setEdgeMenu(null);
    setSelectedNodeId(null);
  }, []);

  const handleConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target || conn.source === conn.target) return;
      // Keep one crisp bidirectional wire per service pair instead of duplicate parallel lines
      const duplicate = board.edges.find(
        (e) =>
          (e.source === conn.source && e.target === conn.target) ||
          (e.source === conn.target && e.target === conn.source),
      );
      if (duplicate) {
        onNotice({
          kind: "ok",
          text: "These services are already connected — double-click the line to reverse or edit.",
        });
        return;
      }
      createEdgeMutation.mutate(conn);
    },
    [board.edges, createEdgeMutation, onNotice],
  );

  const handleMoveStart = useCallback(() => setInteractingClass(true), [setInteractingClass]);
  const handleMoveEnd = useCallback(() => setInteractingClass(false), [setInteractingClass]);

  const selectedNode = useMemo(
    () => board.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [board.nodes, selectedNodeId],
  );
  const quickMenuNode = useMemo(
    () => (quickMenu ? board.nodes.find((n) => n.id === quickMenu.nodeId) ?? null : null),
    [board.nodes, quickMenu],
  );
  const edgeMenuEdge = useMemo(
    () => (edgeMenu ? board.edges.find((e) => e.id === edgeMenu.edgeId) ?? null : null),
    [board.edges, edgeMenu],
  );
  const edgeMenuSourceNode = useMemo(
    () =>
      edgeMenuEdge ? board.nodes.find((n) => n.id === edgeMenuEdge.source) ?? null : null,
    [board.nodes, edgeMenuEdge],
  );
  const edgeMenuTargetNode = useMemo(
    () =>
      edgeMenuEdge ? board.nodes.find((n) => n.id === edgeMenuEdge.target) ?? null : null,
    [board.nodes, edgeMenuEdge],
  );
  const lastDrawerNodeRef = useRef<BoardNode | null>(null);
  if (selectedNode) {
    lastDrawerNodeRef.current = selectedNode;
  }
  const drawerNode = selectedNode ?? lastDrawerNodeRef.current;
  const drawerOpen = Boolean(selectedNode);

  const handleInspectTab = useCallback((node: BoardNode, tab: InspectorInitialTab) => {
    setQuickMenu(null);
    setSelectedNodeId(node.id);
    setDrawerInitialTab(tab);
    setDrawerTabNonce((n) => n + 1);
  }, []);

  return (
    <div
      className={
        fullBleed
          ? "relative flex h-full min-h-0 w-full flex-1 overflow-hidden bg-sf-inset"
          : "relative flex min-h-136 h-[calc(100dvh-15.5rem)] w-full overflow-hidden rounded-2xl border border-sf-line bg-sf-inset"
      }
    >
      {/* Interactive Visual Production Map */}
      <div
        ref={canvasWrapRef}
        className="relative min-h-0 min-w-0 flex-1"
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onDelete={handleDelete}
          onNodeDragStart={onNodeDragStart}
          onNodeDragStop={onNodeDragStop}
          onNodeClick={handleNodeClick}
          onNodeDoubleClick={handleNodeDoubleClick}
          onNodeContextMenu={handleNodeContextMenu}
          onEdgeClick={handleEdgeClick}
          onEdgeMouseEnter={handleEdgeMouseEnter}
          onEdgeMouseLeave={handleEdgeMouseLeave}
          onEdgeDoubleClick={handleEdgeDoubleClick}
          onEdgeContextMenu={handleEdgeContextMenu}
          onPaneClick={handlePaneClick}
          onConnect={handleConnect}
          onMoveStart={handleMoveStart}
          onMoveEnd={handleMoveEnd}
          deleteKeyCode={addDialogOpen ? null : DELETE_KEY_CODES}
          connectionMode={ConnectionMode.Loose}
          connectionLineType={
            edgeStyle === "curved"
              ? ConnectionLineType.Bezier
              : ConnectionLineType.SmoothStep
          }
          connectionLineStyle={CONNECTION_LINE_STYLE}
          onlyRenderVisibleElements={nodes.length > 40}
          elevateNodesOnSelect={false}
          panOnScrollSpeed={1.35}
          snapToGrid
          snapGrid={SNAP_GRID}
          fitView
          fitViewOptions={FIT_VIEW_OPTIONS}
          minZoom={0.35}
          maxZoom={1.75}
          proOptions={PRO_OPTIONS}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={20}
            size={1.2}
            color={BG_DOT_COLOR}
          />
        </ReactFlow>

        {/* Top-Left Collapsible Project Tree (GitHub deployables, missing infra & board mapping) */}
        <RepoTreePanel
          data={detectedAppsQuery.data}
          isLoading={detectedAppsQuery.isLoading}
          isRefreshing={refreshingTree || detectedAppsQuery.isFetching}
          selectedNodeId={selectedNodeId}
          onRefresh={() => void handleRefreshDetectedApps()}
          onSelectMappedNode={handleSelectMappedNode}
          onOpenMapServices={() => handleOpenAddDialog()}
          onAddMissingInfra={handleAddMissingInfra}
        />

        {/* Top-Right Action Cluster — glides smoothly beside the Inspector Drawer */}
        <div
          className={`pointer-events-none absolute top-4 right-4 z-20 flex flex-wrap items-center justify-end gap-2 transition-[right] duration-240 ease-sf ${
            drawerOpen ? "sm:right-100" : ""
          }`}
        >
          {activeConnectionIds.length > 0 ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={syncingBoard}
              onClick={() => void handleSyncBoard()}
              className="pointer-events-auto shadow-sm"
            >
              <RefreshCw
                className={`size-3.5 ${syncingBoard ? "animate-spin" : ""}`}
                aria-hidden
              />
              <span>{syncingBoard ? "Syncing…" : "Sync"}</span>
            </Button>
          ) : null}

          <Button
            variant="primary"
            size="sm"
            onClick={() => handleOpenAddDialog()}
            className="pointer-events-auto shadow-sm"
          >
            <Plus className="size-3.5" aria-hidden />
            <span>Map services</span>
          </Button>
        </div>

        {/* Bottom-Left Floating Vertical Control Rail */}
        <div className="pointer-events-auto absolute bottom-4 left-4 z-20 flex flex-col gap-2">
          {/* 1. Layout & Canvas Actions Menu */}
          <Popover open={layoutMenuOpen} onOpenChange={setLayoutMenuOpen}>
            <Tooltip>
              <TooltipTrigger asChild>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label="Canvas layout options"
                    aria-expanded={layoutMenuOpen}
                    className={`flex size-8.5 cursor-pointer items-center justify-center rounded-xl border border-sf-line-strong bg-sf-panel shadow-md transition-colors hover:bg-sf-hover hover:text-foreground ${
                      layoutMenuOpen ? "bg-sf-elevated text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    <Grip className="size-4" aria-hidden />
                  </button>
                </PopoverTrigger>
              </TooltipTrigger>
              {!layoutMenuOpen ? (
                <TooltipContent side="right">Canvas layout</TooltipContent>
              ) : null}
            </Tooltip>

            <PopoverContent
              side="right"
              align="start"
              sideOffset={10}
              className="w-52 p-1.5"
            >
              <div className="flex flex-col gap-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setHideConnections((v) => !v);
                    setLayoutMenuOpen(false);
                  }}
                  className="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-foreground/90 transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <GitCompareArrows
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                  <span>{hideConnections ? "Show Connections" : "Hide Connections"}</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleEdgeStyle}
                  className="flex h-9 w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-foreground/90 transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Spline
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <span>Line style</span>
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {edgeStyle === "orthogonal" ? "Stepped" : "Curved"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleAutoLayout}
                  className="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-foreground/90 transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <LayoutGrid
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                  <span>Auto Layout</span>
                </button>
                <button
                  type="button"
                  onClick={handleRepairOverlaps}
                  className="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-foreground/90 transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <Wrench
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                  <span>Repair Overlaps</span>
                </button>
                <button
                  type="button"
                  onClick={handleResetCanvas}
                  className="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium text-foreground/90 transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <RotateCcw
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                  <span>Reset Canvas</span>
                </button>
              </div>
            </PopoverContent>
          </Popover>

          {/* 2. Zoom & Fit View Cluster */}
          <div className="flex flex-col divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line-strong bg-sf-panel shadow-md">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Zoom in"
                  onClick={() => void rf.zoomIn({ duration: 180 })}
                  className="flex size-8.5 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <Plus className="size-3.5" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">Zoom in</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Zoom out"
                  onClick={() => void rf.zoomOut({ duration: 180 })}
                  className="flex size-8.5 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <Minus className="size-3.5" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">Zoom out</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Fit view"
                  onClick={() => fitCanvasWithGap(240)}
                  className="flex size-8.5 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <Maximize2 className="size-3.5" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">Fit view</TooltipContent>
            </Tooltip>
          </div>

          {/* 3. Undo / Redo Cluster */}
          <div className="flex flex-col divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line-strong bg-sf-panel shadow-md">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Undo layout"
                  disabled={historyIdx <= 0}
                  onClick={() => applyHistoryAt(historyIdx - 1)}
                  className="flex size-8.5 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Undo2 className="size-3.5" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">Undo layout</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Redo layout"
                  disabled={historyIdx < 0 || historyIdx >= history.length - 1}
                  onClick={() => applyHistoryAt(historyIdx + 1)}
                  className="flex size-8.5 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Redo2 className="size-3.5" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">Redo layout</TooltipContent>
            </Tooltip>
          </div>

          {/* 4. Visibility Layers Popover */}
          <Popover open={layersMenuOpen} onOpenChange={setLayersMenuOpen}>
            <Tooltip>
              <TooltipTrigger asChild>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label="Visibility layers"
                    aria-expanded={layersMenuOpen}
                    className={`flex size-8.5 cursor-pointer items-center justify-center rounded-xl border border-sf-line-strong bg-sf-panel shadow-md transition-colors hover:bg-sf-hover hover:text-foreground ${
                      layersMenuOpen || (!hideConnections && (showDeployEdges || showServiceLinks))
                        ? "text-foreground"
                        : "text-muted-foreground"
                    }`}
                  >
                    <Layers className="size-4" aria-hidden />
                  </button>
                </PopoverTrigger>
              </TooltipTrigger>
              {!layersMenuOpen ? (
                <TooltipContent side="right">Visibility layers</TooltipContent>
              ) : null}
            </Tooltip>

            <PopoverContent
              side="right"
              align="end"
              sideOffset={10}
              className="w-72 p-2"
            >
              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  aria-pressed={!hideConnections && showDeployEdges}
                  onClick={() => {
                    if (hideConnections) {
                      setHideConnections(false);
                      setShowDeployEdges(true);
                    } else {
                      setShowDeployEdges((v) => !v);
                    }
                  }}
                  className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                    !hideConnections && showDeployEdges
                      ? "bg-sf-elevated text-foreground ring-1 ring-sf-line-strong"
                      : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                  }`}
                >
                  <Network
                    className={`size-4.5 shrink-0 ${
                      !hideConnections && showDeployEdges
                        ? "text-foreground"
                        : "text-muted-foreground"
                    }`}
                    aria-hidden
                  />
                  <span className="min-w-0">
                    <span className="block text-[13.5px]/snug font-semibold text-foreground">
                      Deploy &amp; DNS flow
                    </span>
                    <span className="mt-0.5 block text-xs/snug text-muted-foreground">
                      Show repo deploy and DNS routing links
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  aria-pressed={!hideConnections && showServiceLinks}
                  onClick={() => {
                    if (hideConnections) {
                      setHideConnections(false);
                      setShowServiceLinks(true);
                    } else {
                      setShowServiceLinks((v) => !v);
                    }
                  }}
                  className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                    !hideConnections && showServiceLinks
                      ? "bg-sf-elevated text-foreground ring-1 ring-sf-line-strong"
                      : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                  }`}
                >
                  <GitCompareArrows
                    className={`size-4.5 shrink-0 ${
                      !hideConnections && showServiceLinks
                        ? "text-foreground"
                        : "text-muted-foreground"
                    }`}
                    aria-hidden
                  />
                  <span className="min-w-0">
                    <span className="block text-[13.5px]/snug font-semibold text-foreground">
                      Service relationships
                    </span>
                    <span className="mt-0.5 block text-xs/snug text-muted-foreground">
                      Show mapped dependencies between nodes
                    </span>
                  </span>
                </button>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {/* Animated Right-Hand Slide-Over Service Inspector Drawer */}
      <div
        aria-hidden={!drawerOpen}
        className={`pointer-events-none absolute inset-y-0 right-0 z-40 flex w-full justify-end transition-opacity duration-200 ease-sf sm:w-108 ${
          drawerOpen ? "opacity-100" : "opacity-0"
        }`}
      >
        <div
          className={`h-full w-full shadow-[-18px_0_42px_-20px_rgba(0,0,0,0.55)] transition-transform duration-240 ease-sf will-change-transform ${
            drawerOpen
              ? "pointer-events-auto translate-x-0"
              : "pointer-events-none translate-x-full"
          }`}
        >
          {drawerNode ? (
            <ServiceInspectorDrawer
              orgId={orgId}
              orgSlug={orgSlug}
              projectId={projectId}
              projectSlug={boardQueryKeyId}
              node={drawerNode}
              isOpen={drawerOpen}
              initialTab={drawerInitialTab}
              initialTabNonce={drawerTabNonce}
              projectDeployments={projectDeployments}
              detectedApps={detectedAppsQuery.data?.apps ?? []}
              mappingPending={updateMappingMutation.isPending}
              onChangeMapping={(target, appId) =>
                updateMappingMutation.mutate({ node: target, appId })
              }
              onOpenMapServices={() => handleOpenAddDialog()}
              onClose={() => setSelectedNodeId(null)}
              onNotice={onNotice}
            />
          ) : null}
        </div>
      </div>

      {/* Double-click / Right-click Quick Action Menu */}
      <NodeQuickMenu
        node={quickMenuNode}
        position={quickMenu ? { x: quickMenu.x, y: quickMenu.y } : null}
        allNodes={board.nodes}
        edges={board.edges}
        detectedApps={detectedAppsQuery.data?.apps ?? []}
        onOpenChange={(open) => {
          if (!open) setQuickMenu(null);
        }}
        onInspect={handleInspectTab}
        onCopyUrl={(url, label) => {
          setQuickMenu(null);
          void navigator.clipboard.writeText(url).then(() => {
            onNotice({ kind: "ok", text: `Copied ${label} URL to clipboard.` });
          });
        }}
        onConnect={(sourceId, targetId) => {
          setQuickMenu(null);
          handleConnect({
            source: sourceId,
            target: targetId,
            sourceHandle: null,
            targetHandle: null,
          });
        }}
        onChangeMapping={(target, appId) => {
          setQuickMenu(null);
          updateMappingMutation.mutate({ node: target, appId });
        }}
        onOpenMapServices={() => {
          setQuickMenu(null);
          handleOpenAddDialog();
        }}
        onUnlink={(target) => {
          setQuickMenu(null);
          unlinkQuickNodeMutation.mutate(target);
        }}
      />

      <EdgeQuickMenu
        edge={edgeMenuEdge}
        sourceNode={edgeMenuSourceNode}
        targetNode={edgeMenuTargetNode}
        position={edgeMenu ? { x: edgeMenu.x, y: edgeMenu.y } : null}
        labelVisible={edgeMenuEdge ? visibleEdgeLabels.has(edgeMenuEdge.id) : false}
        onOpenChange={(open) => {
          if (!open) setEdgeMenu(null);
        }}
        onChangeKind={(edge, nextKind) => {
          setEdgeMenu(null);
          updateEdgeMutation.mutate({ edge, edgeKind: nextKind });
        }}
        onReverse={(edge) => {
          setEdgeMenu(null);
          updateEdgeMutation.mutate({ edge, reverse: true });
        }}
        onToggleLabel={(edgeId) => {
          setEdgeMenu(null);
          setVisibleEdgeLabels((prev) => {
            const next = new Set(prev);
            if (next.has(edgeId)) next.delete(edgeId);
            else next.add(edgeId);
            return next;
          });
        }}
        onInspectNode={(nodeId) => {
          setEdgeMenu(null);
          setSelectedNodeId(nodeId);
        }}
        onBreakEdge={(edge) => {
          setEdgeMenu(null);
          deleteEdgeMutation.mutate(edge);
        }}
      />

      <AddServiceDialog
        open={addDialogOpen}
        onOpenChange={(next) => {
          if (!next) setAddDialogHint({ provider: null, query: "" });
          onAddDialogOpenChange(next);
        }}
        orgId={orgId}
        orgSlug={orgSlug}
        projectId={projectId}
        connectedProviders={board.connectedProviders}
        initialProvider={addDialogHint.provider}
        initialQuery={addDialogHint.query}
        onActionNotice={onNotice}
      />
    </div>
  );
}

export function InfraCanvas(props: Parameters<typeof InfraCanvasInner>[0]) {
  return (
    <ReactFlowProvider>
      <InfraCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
