import { memo, useMemo } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  Position,
  useInternalNode,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";

function targetArrowGeometry(
  x: number,
  y: number,
  targetPosition: Position,
): { transform: string; path: string } {
  // Crisp sleek solid arrow pointing flush into the target card border (no overlapping dot!).
  const angle =
    targetPosition === Position.Left
      ? 0
      : targetPosition === Position.Right
        ? 180
        : targetPosition === Position.Top
          ? 90
          : -90;
  return {
    transform: `translate(${x}px, ${y}px) rotate(${angle}deg)`,
    path: "M -8.5 -3.6 L -1 0 L -8.5 3.6 L -6.8 0 Z",
  };
}
import {
  buildSmartBoardEdgePath,
  getClampedFloatingEndpoints,
  type CoordinatedEdgeRoute,
  type EdgeRoutingStyle,
  type MeasuredNodeBox,
} from "./floating-edge-routing";

export type InfraDotEdgeData = {
  edgeKind: "deploys" | "connects" | "dns_route" | "observes";
  label?: string;
  showLabel?: boolean;
  animatedFlow?: boolean;
  connectedToSelected?: boolean;
  anyNodeSelected?: boolean;
  hovered?: boolean;
  edgeStyle?: EdgeRoutingStyle;
  routed?: CoordinatedEdgeRoute;
  obstacleBoxes?: ReadonlyArray<MeasuredNodeBox>;
  pulseDelaySec?: number;
};

export type InfraDotEdge = Edge<InfraDotEdgeData, "dotConnector">;

export const InfraDotConnectorEdge = memo(function InfraDotConnectorEdge({
  id,
  source,
  target,
  sourceX: fallbackSourceX,
  sourceY: fallbackSourceY,
  targetX: fallbackTargetX,
  targetY: fallbackTargetY,
  sourcePosition: fallbackSourcePosition,
  targetPosition: fallbackTargetPosition,
  selected,
  data,
}: EdgeProps<InfraDotEdge>) {
  const sourceInternal = useInternalNode(source);
  const targetInternal = useInternalNode(target);
  const isDragging = Boolean(sourceInternal?.dragging || targetInternal?.dragging);
  const edgeStyle = data?.edgeStyle ?? "curved";

  // When settled, use the graph-coordinated route (with parallel corridor lane nudging
  // and deduplicated cardinal sockets). While dragging a connected card, compute an instant
  // 60fps cardinal preview directly from live absolute coordinates.
  const resolved = useMemo(() => {
    if (!isDragging && data?.routed) {
      return {
        endpoints: data.routed.endpoints,
        path: data.routed.path,
        labelX: data.routed.labelX,
        labelY: data.routed.labelY,
        renderSourceSocket: data.routed.renderSourceSocket,
        renderTargetSocket: data.routed.renderTargetSocket,
      };
    }

    const allBoxes = data?.obstacleBoxes ?? [];
    if (
      sourceInternal &&
      targetInternal &&
      sourceInternal.measured.width &&
      sourceInternal.measured.height &&
      targetInternal.measured.width &&
      targetInternal.measured.height
    ) {
      const sBox: MeasuredNodeBox = {
        id: source,
        x: sourceInternal.internals.positionAbsolute.x,
        y: sourceInternal.internals.positionAbsolute.y,
        width: sourceInternal.measured.width,
        height: sourceInternal.measured.height,
      };
      const tBox: MeasuredNodeBox = {
        id: target,
        x: targetInternal.internals.positionAbsolute.x,
        y: targetInternal.internals.positionAbsolute.y,
        width: targetInternal.measured.width,
        height: targetInternal.measured.height,
      };
      const endpoints = getClampedFloatingEndpoints(sBox, tBox, allBoxes);
      const livePath = buildSmartBoardEdgePath(
        endpoints,
        allBoxes,
        source,
        target,
        isDragging,
        edgeStyle,
      );
      return {
        endpoints,
        path: livePath.path,
        labelX: livePath.labelX,
        labelY: livePath.labelY,
        renderSourceSocket: true,
        renderTargetSocket: true,
      };
    }

    const fallbackEndpoints = {
      sourceX: fallbackSourceX,
      sourceY: fallbackSourceY,
      targetX: fallbackTargetX,
      targetY: fallbackTargetY,
      sourcePosition: fallbackSourcePosition,
      targetPosition: fallbackTargetPosition,
    };
    const fallbackPath = buildSmartBoardEdgePath(
      fallbackEndpoints,
      allBoxes,
      source,
      target,
      true,
      edgeStyle,
    );
    return {
      endpoints: fallbackEndpoints,
      path: fallbackPath.path,
      labelX: fallbackPath.labelX,
      labelY: fallbackPath.labelY,
      renderSourceSocket: true,
      renderTargetSocket: true,
    };
  }, [
    isDragging,
    data?.routed,
    data?.obstacleBoxes,
    sourceInternal,
    targetInternal,
    source,
    target,
    edgeStyle,
    fallbackSourceX,
    fallbackSourceY,
    fallbackTargetX,
    fallbackTargetY,
    fallbackSourcePosition,
    fallbackTargetPosition,
  ]);

  const edgeKind = data?.edgeKind ?? "connects";
  const hovered = Boolean(data?.hovered);
  const connectedToSelected = Boolean(data?.connectedToSelected);
  const anyNodeSelected = Boolean(data?.anyNodeSelected);
  const isHighlighted = Boolean(selected || hovered);
  const isActiveFlow = Boolean(connectedToSelected || selected || hovered);
  const isBidirectional = edgeKind === "connects" || edgeKind === "dns_route";
  const isAccent = Boolean(selected || connectedToSelected || edgeKind === "dns_route");
  const isDimmed = Boolean(anyNodeSelected && !connectedToSelected && !isHighlighted);

  const baseStrokeColor = selected
    ? "var(--accent)"
    : hovered
      ? connectedToSelected
        ? "var(--accent)"
        : "color-mix(in srgb, var(--foreground) 85%, transparent)"
      : connectedToSelected
        ? "color-mix(in srgb, var(--accent) 78%, var(--foreground))"
        : edgeKind === "dns_route"
          ? "color-mix(in srgb, var(--accent) 56%, transparent)"
          : edgeKind === "observes"
            ? "color-mix(in srgb, var(--foreground) 26%, transparent)"
            : "color-mix(in srgb, var(--foreground) 32%, transparent)";

  const strokeDasharray =
    edgeKind === "deploys"
      ? "4 4"
      : edgeKind === "observes"
        ? "2 3.5"
        : undefined;

  const arrow = targetArrowGeometry(
    resolved.endpoints.targetX,
    resolved.endpoints.targetY,
    resolved.endpoints.targetPosition,
  );

  const haloColor = isAccent
    ? "color-mix(in srgb, var(--accent) 18%, transparent)"
    : "color-mix(in srgb, var(--foreground) 12%, transparent)";

  const showAmbientPulse = Boolean(
    data?.animatedFlow && !isActiveFlow && !anyNodeSelected,
  );
  const pulseDelay = `${(data?.pulseDelaySec ?? 0).toFixed(2)}s`;
  const showLabel = Boolean((data?.showLabel || hovered) && data?.label);
  const showSourceSocket = resolved.renderSourceSocket || isHighlighted || connectedToSelected;

  return (
    <g
      style={{
        opacity: isDimmed ? 0.42 : 1,
        transition: "opacity 180ms ease",
      }}
      className="cursor-pointer"
    >
      {/* Wide invisible hit target for effortless click-select, hover, and double-click */}
      <path
        d={resolved.path}
        fill="none"
        stroke="transparent"
        strokeWidth={24}
        style={{ pointerEvents: "stroke" }}
        className="react-flow__edge-interaction cursor-pointer"
      />

      {/* Soft aura under hovered or selected wire */}
      {isHighlighted ? (
        <path
          d={resolved.path}
          fill="none"
          stroke={haloColor}
          strokeWidth={6}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="pointer-events-none"
        />
      ) : null}

      {/* Crisp hairline base wire with semantic edge-type styling */}
      <BaseEdge
        id={id}
        path={resolved.path}
        interactionWidth={0}
        style={{
          stroke: baseStrokeColor,
          strokeWidth: isHighlighted ? 2.1 : connectedToSelected ? 1.75 : 1.5,
          strokeDasharray,
          strokeLinecap: "round",
          strokeLinejoin: "round",
          transition: "stroke 140ms ease, stroke-width 140ms ease",
        }}
      />

      {/* Directional target arrowhead (tapered filled chevron, never colliding with a dot socket) */}
      <g transform={arrow.transform} className="pointer-events-none">
        <path
          d={arrow.path}
          fill={baseStrokeColor}
          stroke={baseStrokeColor}
          strokeWidth={0.7}
          strokeLinejoin="round"
          style={{ transition: "fill 140ms ease, stroke 140ms ease" }}
        />
      </g>

      {/* Single calm travelling comet pulse when selected or hovered (reverse pulse on hovered bidirectional) */}
      {isActiveFlow ? (
        <g className="pointer-events-none">
          <path
            d={resolved.path}
            pathLength={100}
            fill="none"
            stroke={isAccent ? "var(--accent)" : "var(--foreground)"}
            strokeWidth={2.3}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="13 100"
            className="sf-edge-pulse-fwd"
            style={{
              opacity: isAccent ? 0.92 : 0.72,
              animationDelay: pulseDelay,
            }}
          />
          {hovered && isBidirectional ? (
            <path
              d={resolved.path}
              pathLength={100}
              fill="none"
              stroke="var(--foreground)"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="8 100"
              className="sf-edge-pulse-rev"
              style={{ opacity: 0.48 }}
            />
          ) : null}
        </g>
      ) : showAmbientPulse ? (
        <path
          d={resolved.path}
          pathLength={100}
          fill="none"
          stroke="var(--foreground)"
          strokeWidth={1.35}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray="10 100"
          className="sf-edge-pulse-ambient pointer-events-none"
          style={{
            opacity: 0.22,
            animationDelay: pulseDelay,
          }}
        />
      ) : null}

      <EdgeLabelRenderer>
        {/* Crisp output port socket (target side uses the sleek arrowhead cleanly with zero overlap!) */}
        {showSourceSocket ? (
          <span
            aria-hidden="true"
            style={{
              transform: `translate(${resolved.endpoints.sourceX}px, ${resolved.endpoints.sourceY}px) translate(-50%, -50%)`,
              opacity: isDimmed ? 0.25 : 1,
            }}
            className="nodrag nopan pointer-events-none absolute top-0 left-0 flex items-center justify-center transition-opacity duration-150"
          >
            <span
              className={`block size-1.5 rounded-full border transition-[background-color,border-color,scale] duration-150 ${
                isHighlighted || connectedToSelected
                  ? isAccent
                    ? "scale-120 border-sf-panel bg-accent shadow-[0_0_6px_color-mix(in_srgb,var(--accent)_55%,transparent)]"
                    : "scale-115 border-sf-panel bg-foreground/85"
                  : "border-sf-panel bg-foreground/55"
              }`}
            />
          </span>
        ) : null}

        {showLabel ? (
          <div
            title={data?.label}
            style={{
              transform: `translate(${resolved.labelX}px, ${resolved.labelY}px) translate(-50%, -50%)`,
            }}
            className={`nodrag nopan pointer-events-none absolute top-0 left-0 max-w-36 truncate rounded-md border px-2 py-0.5 font-mono text-xs shadow-sm transition-colors duration-150 ${
              isHighlighted || connectedToSelected
                ? "border-sf-line-strong bg-sf-elevated text-foreground"
                : "border-sf-line-strong bg-sf-panel text-muted-foreground"
            }`}
          >
            {data?.label}
          </div>
        ) : null}
      </EdgeLabelRenderer>
    </g>
  );
});
