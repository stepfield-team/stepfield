import type { BoardNode, Deployment, ProjectBoardResponse } from "@stepfield/contracts";
import { Button } from "@stepfield/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Background,
  BackgroundVariant,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type NodeTypes,
} from "@xyflow/react";
import {
  Layers,
  LayoutGrid,
  Maximize2,
  Minus,
  Plus,
  Redo2,
  Rocket,
  Undo2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "~/lib/api";
import { AddServiceDialog } from "./add-service-dialog";
import { DeployStackDialog } from "./deploy-stack-dialog";
import { InfraServiceNode, type InfraFlowNode } from "./infra-service-node";
import { ServiceInspectorDrawer } from "./service-inspector-drawer";

const NODE_TYPES: NodeTypes = {
  infraService: InfraServiceNode,
};

function computeAutoPosition(node: BoardNode, laneCounters: Map<string, number>) {
  const colByKind: Record<string, number> = {
    repo: 80,
    dns: 80,
    frontend: 400,
    api: 400,
    worker: 400,
    database: 740,
    cache: 740,
    queue: 740,
    observability: 1060,
  };
  const col = colByKind[node.kind] ?? 400;
  const colKey = String(col);
  const idx = laneCounters.get(colKey) ?? 0;
  laneCounters.set(colKey, idx + 1);
  return { x: col, y: 80 + idx * 156 };
}

type HistorySnapshot = Array<{ id: string; x: number; y: number }>;

function InfraCanvasInner({
  orgId,
  orgSlug,
  projectId,
  projectSlug,
  projectName,
  defaultBranch,
  board,
  projectDeployments,
  addDialogOpen,
  onAddDialogOpenChange,
  onNotice,
}: {
  orgId: string;
  orgSlug: string;
  projectId: string;
  projectSlug: string;
  projectName: string;
  defaultBranch: string;
  board: ProjectBoardResponse;
  projectDeployments: Deployment[];
  addDialogOpen: boolean;
  onAddDialogOpenChange: (open: boolean) => void;
  onNotice: (notice: { kind: "ok" | "error"; text: string }) => void;
}) {
  const queryClient = useQueryClient();
  const rf = useReactFlow();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [showEdgeLabels, setShowEdgeLabels] = useState(true);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [deployOpen, setDeployOpen] = useState(false);
  const [history, setHistory] = useState<HistorySnapshot[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const saveTimerRef = useRef<number | null>(null);

  const initialNodes = useMemo<InfraFlowNode[]>(() => {
    const laneCounters = new Map<string, number>();
    return board.nodes.map((n) => {
      const pos =
        typeof n.positionX === "number" && typeof n.positionY === "number"
          ? { x: n.positionX, y: n.positionY }
          : computeAutoPosition(n, laneCounters);
      return {
        id: n.id,
        type: "infraService",
        position: pos,
        data: {
          node: n,
          selected: n.id === selectedNodeId,
          onSelect: setSelectedNodeId,
        },
      };
    });
  }, [board.nodes, selectedNodeId]);

  const initialEdges = useMemo<Edge[]>(() => {
    return board.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      type: "smoothstep",
      animated: e.edgeKind === "env_wire" || e.edgeKind === "deploys",
      label: showEdgeLabels ? e.label : undefined,
      style: {
        stroke:
          e.edgeKind === "dns_route"
            ? "var(--accent)"
            : "color-mix(in srgb, var(--muted-foreground) 60%, transparent)",
        strokeWidth: 1.5,
        strokeDasharray: "4 4",
      },
      labelStyle: {
        fill: "var(--muted-foreground)",
        fontSize: 11,
        fontFamily: "var(--font-mono)",
      },
      labelBgStyle: {
        fill: "var(--sf-panel)",
        fillOpacity: 0.9,
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color:
          e.edgeKind === "dns_route"
            ? "var(--accent)"
            : "color-mix(in srgb, var(--muted-foreground) 70%, transparent)",
        width: 14,
        height: 14,
      },
    }));
  }, [board.edges, showEdgeLabels]);

  const [nodes, setNodes, onNodesChange] = useNodesState<InfraFlowNode>(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

  useEffect(() => {
    setNodes(initialNodes);
  }, [initialNodes, setNodes]);

  useEffect(() => {
    setEdges(initialEdges);
  }, [initialEdges, setEdges]);

  const saveLayoutMutation = useMutation({
    mutationFn: (positions: Array<{ serviceId: string; x: number; y: number }>) =>
      api.saveBoardLayout(projectId, { positions }, orgId),
  });

  const createEdgeMutation = useMutation({
    mutationFn: (conn: Connection) =>
      api.createBoardEdge(
        projectId,
        {
          sourceServiceId: conn.source!,
          targetServiceId: conn.target!,
          edgeKind: "env_wire",
          envMappings: [],
        },
        orgId,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
      onNotice({ kind: "ok", text: "Connected service dependency edge for auto env wiring." });
    },
  });

  const persistPositions = useCallback(
    (snapshot: HistorySnapshot) => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveLayoutMutation.mutate(
          snapshot.map((p) => ({ serviceId: p.id, x: Math.round(p.x), y: Math.round(p.y) })),
        );
      }, 320);
    },
    [saveLayoutMutation],
  );

  const pushHistory = useCallback(
    (snapshot: HistorySnapshot) => {
      setHistory((prev) => [...prev.slice(0, historyIdx + 1), snapshot].slice(-20));
      setHistoryIdx((prev) => Math.min(prev + 1, 19));
    },
    [historyIdx],
  );

  const onNodeDragStop = useCallback(() => {
    const snap = nodes.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y }));
    pushHistory(snap);
    persistPositions(snap);
  }, [nodes, pushHistory, persistPositions]);

  const handleAutoArrange = useCallback(() => {
    const laneCounters = new Map<string, number>();
    const arranged = board.nodes.map((n) => {
      const pos = computeAutoPosition(n, laneCounters);
      return { id: n.id, x: pos.x, y: pos.y };
    });
    setNodes((curr) =>
      curr.map((item) => {
        const match = arranged.find((a) => a.id === item.id);
        return match ? { ...item, position: { x: match.x, y: match.y } } : item;
      }),
    );
    pushHistory(arranged);
    persistPositions(arranged);
    window.setTimeout(() => void rf.fitView({ padding: 0.24, duration: 240 }), 40);
  }, [board.nodes, setNodes, pushHistory, persistPositions, rf]);

  const applyHistoryAt = useCallback(
    (idx: number) => {
      const snap = history[idx];
      if (!snap) return;
      setHistoryIdx(idx);
      setNodes((curr) =>
        curr.map((item) => {
          const match = snap.find((p) => p.id === item.id);
          return match ? { ...item, position: { x: match.x, y: match.y } } : item;
        }),
      );
      persistPositions(snap);
    },
    [history, setNodes, persistPositions],
  );

  const selectedNode = useMemo(
    () => board.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [board.nodes, selectedNodeId],
  );

  const deployableCount = useMemo(
    () =>
      board.nodes.filter(
        (n) =>
          n.kind !== "repo" &&
          n.kind !== "observability" &&
          (n.provisionState === "draft" ||
            n.provisionState === "failed" ||
            n.managedByStepfield),
      ).length,
    [board.nodes],
  );

  return (
    <div className="relative flex min-h-136 h-[calc(100dvh-15.5rem)] w-full overflow-hidden rounded-2xl border border-sf-line bg-sf-inset">
      {/* Main Interactive Visual Infra Canvas */}
      <div className="relative min-w-0 flex-1">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeDragStop={onNodeDragStop}
          onNodeClick={(_ev, n) => setSelectedNodeId(n.id)}
          onPaneClick={() => setSelectedNodeId(null)}
          onConnect={(conn) => {
            if (conn.source && conn.target) createEdgeMutation.mutate(conn);
          }}
          snapToGrid={snapToGrid}
          snapGrid={[20, 20]}
          fitView
          fitViewOptions={{ padding: 0.28 }}
          proOptions={{ hideAttribution: true }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={20}
            size={1.2}
            color="color-mix(in srgb, var(--foreground) 16%, transparent)"
          />
        </ReactFlow>

        {/* Top-Right Action Cluster (matches Railway's top-right + Add + Deploy Stack CTA) */}
        <div className="pointer-events-none absolute top-3.5 right-3.5 z-20 flex flex-wrap items-center justify-end gap-2">
          {deployableCount > 0 ? (
            <Button
              variant="accent"
              size="sm"
              className="pointer-events-auto shadow-md"
              onClick={() => setDeployOpen(true)}
            >
              <Rocket className="size-3.5" aria-hidden />
              <span>
                {board.pendingDeployCount > 0
                  ? `Deploy stack (${board.pendingDeployCount})`
                  : "Deploy stack"}
              </span>
            </Button>
          ) : null}

          <button
            type="button"
            onClick={() => onAddDialogOpenChange(true)}
            className="pointer-events-auto inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-sf-line-strong bg-sf-panel px-3 text-xs font-medium text-foreground shadow-sm transition-colors hover:bg-sf-elevated focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Plus className="size-3.5" aria-hidden />
            <span>Add</span>
          </button>
        </div>

        {/* Live Stack Deploy Progress Banner (when a run is active or just finished) */}
        {board.activeRun && board.activeRun.status === "running" ? (
          <div className="pointer-events-auto absolute top-3.5 left-3.5 z-20 max-w-sm rounded-xl border border-accent/40 bg-sf-panel/95 px-3.5 py-2.5 text-xs shadow-lg backdrop-blur-md">
            <p className="font-medium text-foreground">Deploying stack into your accounts…</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {board.activeRun.steps.map((st) => (
                <span
                  key={st.id}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-xs ${
                    st.status === "succeeded"
                      ? "bg-status-ok/15 text-status-ok"
                      : st.status === "running"
                        ? "bg-accent-soft text-accent-ink"
                        : st.status === "failed"
                          ? "bg-status-alert/15 text-status-alert"
                          : "bg-sf-chip text-muted-foreground"
                  }`}
                >
                  {st.serviceName ?? st.provider}
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {/* Bottom-Left Floating Vertical Control Rail (exact Railway rhythm) */}
        <div className="pointer-events-auto absolute bottom-3.5 left-3.5 z-20 flex flex-col gap-2">
          <div className="overflow-hidden rounded-xl border border-sf-line-strong bg-sf-panel/95 shadow-md backdrop-blur-sm">
            <button
              type="button"
              title="Auto-arrange & snap grid"
              aria-label="Auto-arrange canvas"
              onClick={handleAutoArrange}
              className="flex size-8 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
            >
              <LayoutGrid className="size-3.5" aria-hidden />
            </button>
          </div>

          <div className="flex flex-col divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line-strong bg-sf-panel/95 shadow-md backdrop-blur-sm">
            <button
              type="button"
              title="Zoom in"
              aria-label="Zoom in"
              onClick={() => void rf.zoomIn({ duration: 180 })}
              className="flex size-8 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
            >
              <Plus className="size-3.5" aria-hidden />
            </button>
            <button
              type="button"
              title="Zoom out"
              aria-label="Zoom out"
              onClick={() => void rf.zoomOut({ duration: 180 })}
              className="flex size-8 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
            >
              <Minus className="size-3.5" aria-hidden />
            </button>
            <button
              type="button"
              title="Fit view"
              aria-label="Fit view"
              onClick={() => void rf.fitView({ padding: 0.28, duration: 220 })}
              className="flex size-8 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
            >
              <Maximize2 className="size-3.5" aria-hidden />
            </button>
          </div>

          <div className="flex flex-col divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line-strong bg-sf-panel/95 shadow-md backdrop-blur-sm">
            <button
              type="button"
              title="Undo layout"
              aria-label="Undo layout"
              disabled={historyIdx <= 0}
              onClick={() => applyHistoryAt(historyIdx - 1)}
              className="flex size-8 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Undo2 className="size-3.5" aria-hidden />
            </button>
            <button
              type="button"
              title="Redo layout"
              aria-label="Redo layout"
              disabled={historyIdx < 0 || historyIdx >= history.length - 1}
              onClick={() => applyHistoryAt(historyIdx + 1)}
              className="flex size-8 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Redo2 className="size-3.5" aria-hidden />
            </button>
          </div>

          <div className="overflow-hidden rounded-xl border border-sf-line-strong bg-sf-panel/95 shadow-md backdrop-blur-sm">
            <button
              type="button"
              title={showEdgeLabels ? "Hide env edge labels" : "Show env edge labels"}
              aria-label="Toggle edge labels"
              aria-pressed={showEdgeLabels}
              onClick={() => {
                setShowEdgeLabels((v) => !v);
                setSnapToGrid((g) => g);
              }}
              className={`flex size-8 cursor-pointer items-center justify-center transition-colors hover:bg-sf-hover ${
                showEdgeLabels ? "text-foreground" : "text-muted-foreground"
              }`}
            >
              <Layers className="size-3.5" aria-hidden />
            </button>
          </div>
        </div>
      </div>

      {/* Right-Hand Slide-Over Service Inspector Drawer */}
      {selectedNode ? (
        <ServiceInspectorDrawer
          orgId={orgId}
          projectId={projectId}
          node={selectedNode}
          allNodes={board.nodes}
          projectDeployments={projectDeployments}
          onClose={() => setSelectedNodeId(null)}
          onNotice={onNotice}
        />
      ) : null}

      <AddServiceDialog
        open={addDialogOpen}
        onOpenChange={onAddDialogOpenChange}
        orgId={orgId}
        orgSlug={orgSlug}
        projectId={projectId}
        projectSlug={projectSlug}
        defaultBranch={defaultBranch}
        existingNodes={board.nodes}
        capabilities={board.capabilities}
        onActionNotice={onNotice}
      />

      <DeployStackDialog
        open={deployOpen}
        onOpenChange={setDeployOpen}
        orgId={orgId}
        orgSlug={orgSlug}
        projectId={projectId}
        projectName={projectName}
        onDeployed={(res) =>
          onNotice({ kind: res.ok ? "ok" : "error", text: res.summary })
        }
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
