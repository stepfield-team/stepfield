import { memo, useMemo, useState } from "react";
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
  type MeasuredNodeBox,
} from "./floating-edge-routing";

export type InfraDotEdgeData = {
  edgeKind: "deploys" | "connects" | "dns_route" | "observes";
  label?: string;
  showLabel?: boolean;
  animatedFlow?: boolean;
  connectedToSelected?: boolean;
  anyNodeSelected?: boolean;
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
  const [hovered, setHovered] = useState(false);

  const sourceInternal = useInternalNode(source);
  const targetInternal = useInternalNode(target);
  const isDragging = Boolean(sourceInternal?.dragging || targetInternal?.dragging);

  // Compute exact 0px-gap border endpoints from React Flow's real measured card dimensions
  const endpoints = useMemo(() => {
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
      return getClampedFloatingEndpoints(sBox, tBox);
    }

    return {
      sourceX: fallbackSourceX,
      sourceY: fallbackSourceY,
      targetX: fallbackTargetX,
      targetY: fallbackTargetY,
      sourcePosition: fallbackSourcePosition,
      targetPosition: fallbackTargetPosition,
    };
  }, [
    source,
    target,
    sourceInternal,
    targetInternal,
    fallbackSourceX,
    fallbackSourceY,
    fallbackTargetX,
    fallbackTargetY,
    fallbackSourcePosition,
    fallbackTargetPosition,
  ]);

  // Obstacle-aware path: straight/smooth Bezier when clear or mid-drag;
  // smooth rounded detour around intermediate cards whenever a corridor is blocked.
  const routed = useMemo(
    () =>
      buildSmartBoardEdgePath(
        endpoints,
        data?.obstacleBoxes ?? [],
        source,
        target,
        isDragging,
      ),
    [endpoints, data?.obstacleBoxes, source, target, isDragging],
  );

  const edgeKind = data?.edgeKind ?? "connects";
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
        : "color-mix(in srgb, var(--foreground) 72%, transparent)"
      : connectedToSelected
        ? "color-mix(in srgb, var(--accent) 44%, var(--border))"
        : edgeKind === "dns_route"
          ? "color-mix(in srgb, var(--accent) 34%, transparent)"
          : "color-mix(in srgb, var(--foreground) 20%, transparent)";

  const haloColor = isAccent
    ? "color-mix(in srgb, var(--accent) 20%, transparent)"
    : "color-mix(in srgb, var(--foreground) 12%, transparent)";

  const showAmbientPulse = Boolean(
    data?.animatedFlow && !isActiveFlow && !anyNodeSelected,
  );
  const pulseDelay = `${(data?.pulseDelaySec ?? 0).toFixed(2)}s`;
  const showLabel = Boolean((data?.showLabel || hovered) && data?.label);

  return (
    <g
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        opacity: isDimmed ? 0.48 : 1,
        transition: "opacity 200ms ease",
      }}
      className="cursor-pointer"
    >
      {/* Wide invisible hit target for effortless click-select, hover, and double-click */}
      <path
        d={routed.path}
        fill="none"
        stroke="transparent"
        strokeWidth={24}
        style={{ pointerEvents: "stroke" }}
        className="react-flow__edge-interaction cursor-pointer"
      />

      {/* Soft aura under hovered or selected wire */}
      {isHighlighted ? (
        <path
          d={routed.path}
          fill="none"
          stroke={haloColor}
          strokeWidth={6}
          strokeLinecap="round"
          className="pointer-events-none"
        />
      ) : null}

      {/* Razor-clean solid hairline base wire */}
      <BaseEdge
        id={id}
        path={routed.path}
        interactionWidth={0}
        style={{
          stroke: baseStrokeColor,
          strokeWidth: isHighlighted ? 1.85 : connectedToSelected ? 1.55 : 1.3,
          strokeLinecap: "round",
          transition: "stroke 180ms ease, stroke-width 180ms ease",
        }}
      />

      {/* Single-wire bidirectional travelling light pulses when selected or hovered:
          - Forward request pulse (source -> target): warm Signal Ember beam
          - Return response pulse (target -> source): quiet uncolored neutral shimmer */}
      {isActiveFlow ? (
        <g className="pointer-events-none">
          <path
            d={routed.path}
            pathLength={100}
            fill="none"
            stroke={isAccent ? "var(--accent)" : "var(--foreground)"}
            strokeWidth={4.4}
            strokeLinecap="round"
            strokeDasharray="17 100"
            className="sf-edge-pulse-fwd"
            style={{
              opacity: isAccent ? 0.26 : 0.16,
              animationDelay: pulseDelay,
            }}
          />
          <path
            d={routed.path}
            pathLength={100}
            fill="none"
            stroke={isAccent ? "var(--accent)" : "var(--foreground)"}
            strokeWidth={2}
            strokeLinecap="round"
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
                d={routed.path}
                pathLength={100}
                fill="none"
                stroke="var(--foreground)"
                strokeWidth={3.2}
                strokeLinecap="round"
                strokeDasharray="10 100"
                className="sf-edge-pulse-rev"
                style={{ opacity: 0.13 }}
              />
              <path
                d={routed.path}
                pathLength={100}
                fill="none"
                stroke="var(--foreground)"
                strokeWidth={1.45}
                strokeLinecap="round"
                strokeDasharray="9 100"
                className="sf-edge-pulse-rev"
                style={{ opacity: 0.54 }}
              />
            </>
          ) : null}
        </g>
      ) : showAmbientPulse ? (
        <path
          d={routed.path}
          pathLength={100}
          fill="none"
          stroke="var(--foreground)"
          strokeWidth={1.35}
          strokeLinecap="round"
          strokeDasharray="10 100"
          className="sf-edge-pulse-ambient pointer-events-none"
          style={{
            opacity: 0.24,
            animationDelay: pulseDelay,
          }}
        />
      ) : null}

      <EdgeLabelRenderer>
        {/* Whole mini connector dots right on each card border endpoint (painted above cards, never half-clipped).
            Keep translate positioning on an unscaled outer wrapper so Tailwind v4's `scale` property never multiplies (X, Y). */}
        <span
          aria-hidden="true"
          style={{
            transform: `translate(${endpoints.sourceX}px, ${endpoints.sourceY}px) translate(-50%, -50%)`,
            opacity: isDimmed ? 0.35 : 1,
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
        <span
          aria-hidden="true"
          style={{
            transform: `translate(${endpoints.targetX}px, ${endpoints.targetY}px) translate(-50%, -50%)`,
            opacity: isDimmed ? 0.35 : 1,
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

        {showLabel ? (
          <div
            title={data?.label}
            style={{
              transform: `translate(${routed.labelX}px, ${routed.labelY}px) translate(-50%, -50%)`,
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
