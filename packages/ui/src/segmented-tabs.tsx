import { motion, useReducedMotion } from "motion/react";
import { useId, type ReactNode } from "react";
import { cn } from "./cn";

const TAB_SPRING = {
  type: "spring" as const,
  stiffness: 460,
  damping: 36,
  mass: 0.7,
};

export interface SegmentedTabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number;
  icon?: ReactNode;
}

export interface SegmentedTabsProps<T extends string = string> {
  items: ReadonlyArray<SegmentedTabItem<T>>;
  value: T;
  onValueChange: (value: T) => void;
  ariaLabel: string;
  size?: "xs" | "sm" | "md";
  /** Stretches the tab bar across 100% width with equal-width segments. */
  fullWidth?: boolean;
  className?: string;
}

/**
 * Stepfield segmented tab bar with large-rounded rectangular geometry and a
 * spring-sliding elevated thumb that adapts seamlessly to Dark and Light themes.
 */
export function SegmentedTabs<T extends string = string>({
  items,
  value,
  onValueChange,
  ariaLabel,
  size = "sm",
  fullWidth = false,
  className,
}: SegmentedTabsProps<T>) {
  const layoutId = useId();
  const reducedMotion = useReducedMotion();

  const btnHeight =
    size === "xs"
      ? "h-6 px-2.5 text-xs"
      : size === "md"
        ? "h-9 px-4 text-[13px]"
        : "h-7 px-3 text-xs";

  const trackRadius = size === "xs" ? "rounded-lg" : "rounded-xl";
  const thumbRadius = size === "xs" ? "rounded-[6px]" : "rounded-[9px]";

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        fullWidth
          ? "grid w-full grid-flow-col auto-cols-fr items-center"
          : "inline-flex w-fit max-w-full items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        "border border-[var(--sf-line-strong,rgba(255,255,255,0.1))] bg-[var(--sf-inset,var(--muted))] p-0.5",
        trackRadius,
        className,
      )}
    >
      {items.map((item) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onValueChange(item.id)}
            className={cn(
              "relative inline-flex cursor-pointer items-center justify-center gap-1.5 font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-selected:text-foreground",
              fullWidth ? "w-full min-w-0 px-2" : "shrink-0",
              thumbRadius,
              btnHeight,
            )}
          >
            {selected ? (
              <motion.span
                layoutId={layoutId}
                transition={reducedMotion ? { duration: 0 } : TAB_SPRING}
                className={cn(
                  "absolute inset-0 border border-[var(--sf-line-strong,rgba(255,255,255,0.12))] bg-[var(--sf-elevated,var(--card))] shadow-xs",
                  thumbRadius,
                )}
              />
            ) : null}
            {item.icon ? <span className="relative inline-flex shrink-0">{item.icon}</span> : null}
            <span className="relative">{item.label}</span>
            {typeof item.count === "number" && item.count > 0 ? (
              <span
                className={cn(
                  "relative font-mono text-xs tabular-nums",
                  selected ? "text-foreground/70" : "text-muted-foreground/75",
                )}
              >
                {item.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
