import { memo, useMemo } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  useInternalNode,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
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
  const edgeStyle = data?.edgeStyle ?? "orthogonal";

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
        : "color-mix(in srgb, var(--foreground) 78%, transparent)"
      : connectedToSelected
        ? "color-mix(in srgb, var(--accent) 48%, var(--border))"
        : edgeKind === "dns_route"
          ? "color-mix(in srgb, var(--accent) 36%, transparent)"
          : "color-mix(in srgb, var(--foreground) 22%, transparent)";

  const haloColor = isAccent
    ? "color-mix(in srgb, var(--accent) 22%, transparent)"
    : "color-mix(in srgb, var(--foreground) 14%, transparent)";

  const showAmbientPulse = Boolean(
    data?.animatedFlow && !isActiveFlow && !anyNodeSelected,
  );
  const pulseDelay = `${(data?.pulseDelaySec ?? 0).toFixed(2)}s`;
  const showLabel = Boolean((data?.showLabel || hovered) && data?.label);
  const showSourceSocket = resolved.renderSourceSocket || isHighlighted || connectedToSelected;
  const showTargetSocket = resolved.renderTargetSocket || isHighlighted || connectedToSelected;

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

      {/* Crisp hairline base wire */}
      <BaseEdge
        id={id}
        path={resolved.path}
        interactionWidth={0}
        style={{
          stroke: baseStrokeColor,
          strokeWidth: isHighlighted ? 1.85 : connectedToSelected ? 1.55 : 1.35,
          strokeLinecap: "round",
          strokeLinejoin: "round",
          transition: "stroke 160ms ease, stroke-width 160ms ease",
        }}
      />

      {/* Travelling signal flow pulses when selected or hovered */}
      {isActiveFlow ? (
        <g className="pointer-events-none">
          <path
            d={resolved.path}
            pathLength={100}
            fill="none"
            stroke={isAccent ? "var(--accent)" : "var(--foreground)"}
            strokeWidth={4.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="17 100"
            className="sf-edge-pulse-fwd"
            style={{
              opacity: isAccent ? 0.26 : 0.16,
              animationDelay: pulseDelay,
            }}
          />
          <path
            d={resolved.path}
            pathLength={100}
            fill="none"
            stroke={isAccent ? "var(--accent)" : "var(--foreground)"}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="15 100"
            className="sf-edge-pulse-fwd"
            style={{
              opacity: isAccent ? 0.96 : 0.78,
              animationDelay: pulseDelay,
            }}
          />

          {isBidirectional ? (
            <>
              <path
                d={resolved.path}
                pathLength={100}
                fill="none"
                stroke="var(--foreground)"
                strokeWidth={3.2}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray="10 100"
                className="sf-edge-pulse-rev"
                style={{ opacity: 0.13 }}
              />
              <path
                d={resolved.path}
                pathLength={100}
                fill="none"
                stroke="var(--foreground)"
                strokeWidth={1.45}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray="9 100"
                className="sf-edge-pulse-rev"
                style={{ opacity: 0.54 }}
              />
            </>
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
        {/* Deduplicated cardinal endpoint micro-sockets aligned 1:1 with the node's drag handles */}
        {showSourceSocket ? (
          <span
            aria-hidden="true"
            style={{
              transform: `translate(${resolved.endpoints.sourceX}px, ${resolved.endpoints.sourceY}px) translate(-50%, -50%)`,
              opacity: isDimmed ? 0.3 : 1,
            }}
            className="nodrag nopan pointer-events-none absolute top-0 left-0 flex items-center justify-center transition-opacity duration-150"
          >
            <span
              className={`block size-1.75 rounded-full border transition-[background-color,border-color,scale] duration-150 ${
                isHighlighted || connectedToSelected
                  ? isAccent
                    ? "scale-110 border-sf-panel bg-accent shadow-[0_0_6px_color-mix(in_srgb,var(--accent)_60%,transparent)]"
                    : "scale-110 border-sf-panel bg-foreground/85"
                  : "border-sf-panel bg-foreground/45"
              }`}
            />
          </span>
        ) : null}

        {showTargetSocket ? (
          <span
            aria-hidden="true"
            style={{
              transform: `translate(${resolved.endpoints.targetX}px, ${resolved.endpoints.targetY}px) translate(-50%, -50%)`,
              opacity: isDimmed ? 0.3 : 1,
            }}
            className="nodrag nopan pointer-events-none absolute top-0 left-0 flex items-center justify-center transition-opacity duration-150"
          >
            <span
              className={`block size-1.75 rounded-full border transition-[background-color,border-color,scale] duration-150 ${
                isHighlighted || connectedToSelected
                  ? isAccent
                    ? "scale-110 border-sf-panel bg-accent shadow-[0_0_6px_color-mix(in_srgb,var(--accent)_60%,transparent)]"
                    : "scale-110 border-sf-panel bg-foreground/85"
                  : "border-sf-panel bg-foreground/45"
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
            className={`nodrag nopan pointer-events-none absolute top-0 left-0 max-w-36 truncate rounded-full border px-2 py-0.5 font-mono text-xs shadow-xs transition-colors duration-150 ${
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
