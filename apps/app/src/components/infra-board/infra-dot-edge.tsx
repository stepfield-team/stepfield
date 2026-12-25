import { memo } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";

export type InfraDotEdgeData = {
  edgeKind: "deploys" | "env_wire" | "dns_route" | "observes";
  label?: string;
  showLabel?: boolean;
  animatedFlow?: boolean;
};

export type InfraDotEdge = Edge<InfraDotEdgeData, "dotConnector">;

export const InfraDotConnectorEdge = memo(function InfraDotConnectorEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  data,
}: EdgeProps<InfraDotEdge>) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.34,
  });

  const edgeKind = data?.edgeKind ?? "env_wire";
  const isAccent = selected || edgeKind === "dns_route";
  const strokeColor = isAccent
    ? "var(--accent)"
    : edgeKind === "env_wire"
      ? "color-mix(in srgb, var(--foreground) 44%, transparent)"
      : "color-mix(in srgb, var(--muted-foreground) 58%, transparent)";

  const dotColor = isAccent
    ? "var(--accent)"
    : "color-mix(in srgb, var(--foreground) 68%, transparent)";

  const animated = Boolean(data?.animatedFlow);

  return (
    <>
      {/* Subtle hit-target path for comfortable selection */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={16}
        className="react-flow__edge-interaction"
      />

      {/* Crisp dot-by-dot connector line (zero arrowheads) */}
      <BaseEdge
        id={id}
        path={edgePath}
        className={animated ? "sf-dot-edge-flow" : undefined}
        style={{
          stroke: strokeColor,
          strokeWidth: selected ? 2.4 : 2,
          strokeDasharray: "2 7",
          strokeLinecap: "round",
          transition: "stroke 150ms ease",
        }}
      />

      {/* Clean circular endpoint anchor dots pinned directly to source & target slots */}
      <circle
        cx={sourceX}
        cy={sourceY}
        r={selected ? 4 : 3.25}
        fill="var(--sf-panel)"
        stroke={dotColor}
        strokeWidth={1.75}
        className="pointer-events-none"
      />
      <circle
        cx={targetX}
        cy={targetY}
        r={selected ? 4 : 3.25}
        fill={isAccent ? "var(--accent)" : "var(--sf-panel)"}
        stroke={dotColor}
        strokeWidth={1.75}
        className="pointer-events-none"
      />

      {data?.showLabel && data?.label ? (
        <EdgeLabelRenderer>
          <div
            title={data.label}
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
            className="nodrag nopan pointer-events-none absolute max-w-36 truncate rounded-full border border-sf-line-strong bg-sf-panel px-2 py-0.5 font-mono text-xs text-muted-foreground shadow-xs"
          >
            {data.label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
});
