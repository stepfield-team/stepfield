import type { TopologyResponse } from "@stepfield/contracts";
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react";
import { useMemo } from "react";

export function TopologyBoard({
  topology,
  className = "min-h-110 flex-1",
}: {
  topology: TopologyResponse;
  className?: string;
}) {
  const { nodes, edges } = useMemo(() => {
    const rawNodes = topology.nodes ?? [];
    const rawEdges = topology.edges ?? [];

    const laneX: Record<string, number> = {
      repo: 60,
      dns: 60,
      frontend: 360,
      api: 660,
      worker: 660,
      database: 960,
      cache: 960,
      queue: 960,
      observability: 960,
    };
    const laneCount = new Map<string, number>();

    const rfNodes: Node[] = rawNodes.map((n) => {
      const idx = laneCount.get(n.kind) ?? 0;
      laneCount.set(n.kind, idx + 1);
      const statusColor =
        n.status === "healthy"
          ? "var(--status-ok)"
          : n.status === "down"
            ? "var(--status-alert)"
            : n.status === "degraded"
              ? "var(--status-warn)"
              : "var(--border)";
      return {
        id: n.id,
        position: { x: laneX[n.kind] ?? 360, y: 60 + idx * 116 },
        data: {
          label: (
            <div className="min-w-44 text-left">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-medium text-foreground">
                  {n.label}
                </span>
                <span
                  className="size-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: statusColor }}
                />
              </div>
              <div className="mt-1 flex items-center justify-between font-mono text-xs text-muted-foreground">
                <span>{n.provider}</span>
                <span>{n.latestCommitSha ?? n.kind}</span>
              </div>
            </div>
          ),
        },
        style: {
          background: "var(--card)",
          color: "var(--foreground)",
          border:
            n.status === "healthy" || n.status === "down" || n.status === "degraded"
              ? `1px solid color-mix(in srgb, ${statusColor} 45%, transparent)`
              : "1px solid var(--border)",
          borderRadius: 12,
          padding: 12,
          width: 210,
        },
      };
    });

    const rfEdges: Edge[] = rawEdges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      label: e.label,
      animated: true,
      style: { stroke: "var(--accent)", strokeWidth: 1.5 },
      labelStyle: { fill: "var(--muted-foreground)", fontSize: 11 },
    }));

    return { nodes: rfNodes, edges: rfEdges };
  }, [topology]);

  return (
    <div
      className={`overflow-hidden rounded-2xl border border-sf-line bg-sf-inset ${className}`}
    >
      <ReactFlow nodes={nodes} edges={edges} fitView>
        <Background
          variant={BackgroundVariant.Dots}
          gap={22}
          size={1}
          color="var(--border)"
        />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
