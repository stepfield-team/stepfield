import type * as React from "react";
import { cn } from "./cn";

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Optional animation stagger delay in milliseconds (e.g. `rowIndex * 65`). */
  delayMs?: number;
}

/**
 * Precision micro tech-box matrix shimmer skeleton.
 * Renders a stationary 3x3px Bayer-dithered square grid clipped to the element
 * boundary while a slow GPU-composited shimmer wave glides across it.
 */
export function Skeleton({
  className,
  delayMs,
  style,
  ...props
}: SkeletonProps) {
  const mergedStyle =
    delayMs !== undefined
      ? ({ ...style, "--sf-skeleton-delay": `${delayMs}ms` } as React.CSSProperties)
      : style;

  return (
    <div
      aria-hidden="true"
      className={cn("sf-skeleton rounded-md", className)}
      style={mergedStyle}
      {...props}
    >
      <span className="sf-skeleton-matrix">
        <span className="sf-skeleton-wave" />
      </span>
    </div>
  );
}
