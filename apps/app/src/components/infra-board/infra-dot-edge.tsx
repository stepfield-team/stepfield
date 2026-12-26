import { memo, useState } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  Position,
  getBezierPath,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";

export type InfraDotEdgeData = {
  edgeKind: "deploys" | "connects" | "dns_route" | "observes";
  label?: string;
  showLabel?: boolean;
  animatedFlow?: boolean;
};

export type InfraDotEdge = Edge<InfraDotEdgeData, "dotConnector">;

/**
 * Returns rotation angle (degrees) so a rightward chevron/arrow pointing to (0,0)
 * enters the target handle cleanly from the approach direction.
 */
function arrowRotationForTarget(position: Position): number {
  switch (position) {
    case Position.Left:
      return 0; // entering left side -> pointing right
    case Position.Right:
      return 180; // entering right side -> pointing left
    case Position.Top:
      return 90; // entering top side -> pointing down
    case Position.Bottom:
      return -90; // entering bottom side -> pointing up
    default:
      return 0;
  }
}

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
  const [hovered, setHovered] = useState(false);

  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    curvature: 0.34,
  });

  const edgeKind = data?.edgeKind ?? "connects";
  const isHighlighted = Boolean(selected || hovered);
  const isAccent = Boolean(selected || edgeKind === "dns_route");

  const strokeColor = isAccent
    ? "var(--accent)"
    : hovered
      ? "color-mix(in srgb, var(--foreground) 85%, transparent)"
      : edgeKind === "connects"
        ? "color-mix(in srgb, var(--foreground) 44%, transparent)"
        : "color-mix(in srgb, var(--muted-foreground) 58%, transparent)";

  const haloColor = isAccent
    ? "color-mix(in srgb, var(--accent) 22%, transparent)"
    : "color-mix(in srgb, var(--foreground) 14%, transparent)";

  const arrowAngle = arrowRotationForTarget(targetPosition);
  const arrowScale = isHighlighted ? 1.15 : 1;
  const animated = Boolean(data?.animatedFlow);
  const showLabel = Boolean((data?.showLabel || hovered) && data?.label);

  return (
    <g
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="cursor-pointer"
    >
      {/* Wide invisible hit target for effortless hover & double-click */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={24}
        style={{ pointerEvents: "stroke" }}
        className="react-flow__edge-interaction cursor-pointer"
      />

      {/* Soft hover / selection aura under the line */}
      {isHighlighted ? (
        <path
          d={edgePath}
          fill="none"
          stroke={haloColor}
          strokeWidth={7}
          strokeLinecap="round"
          className="pointer-events-none"
        />
      ) : null}

      <BaseEdge
        id={id}
        path={edgePath}
        interactionWidth={0}
        className={animated ? "sf-dot-edge-flow" : undefined}
        style={{
          stroke: strokeColor,
          strokeWidth: selected ? 2.5 : hovered ? 2.4 : 1.9,
          strokeDasharray: hovered || selected ? "4 5" : "2 7",
          strokeLinecap: "round",
          transition: "stroke 140ms ease, stroke-width 140ms ease",
        }}
      />

      {/* Source origin anchor dot */}
      <circle
        cx={sourceX}
        cy={sourceY}
        r={isHighlighted ? 3.8 : 3}
        fill="var(--sf-panel)"
        stroke={strokeColor}
        strokeWidth={1.75}
        style={{ transition: "r 140ms ease, stroke 140ms ease" }}
        className="pointer-events-none"
      />

      {/* Crisp directional arrowhead pointing cleanly into target handle */}
      <g
        transform={`translate(${targetX}, ${targetY}) rotate(${arrowAngle})`}
        className="pointer-events-none"
      >
        <g
          style={{
            transform: `scale(${arrowScale})`,
            transition: "transform 140ms ease",
          }}
        >
          <path
            d="M -9 -4.5 L -1 0 L -9 4.5 L -7.2 0 Z"
            fill={strokeColor}
            stroke={strokeColor}
            strokeWidth={0.75}
            strokeLinejoin="round"
            style={{ transition: "fill 140ms ease, stroke 140ms ease" }}
          />
        </g>
      </g>

      {showLabel ? (
        <EdgeLabelRenderer>
          <div
            title={data?.label}
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
            className={`nodrag nopan pointer-events-none absolute max-w-36 truncate rounded-full border px-2 py-0.5 font-mono text-xs shadow-xs transition-colors duration-150 ${
              isHighlighted
                ? "border-sf-line-strong bg-sf-elevated text-foreground"
                : "border-sf-line-strong bg-sf-panel text-muted-foreground"
            }`}
          >
            {data?.label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </g>
  );
});
