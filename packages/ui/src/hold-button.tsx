"use client";

import { cva, type VariantProps } from "class-variance-authority";
import { Check, Loader2 } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { cn } from "./cn";

const holdButtonVariants = cva(
  "relative inline-flex shrink-0 cursor-pointer items-center justify-center overflow-hidden border font-medium whitespace-nowrap select-none touch-none transition-[border-color,box-shadow,opacity] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-status-alert disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      size: {
        xs: "h-7 rounded-md px-2.5 text-xs/none",
        sm: "h-8 rounded-lg px-3 text-xs/none",
        md: "h-9 rounded-lg px-3.5 text-[13px]/none",
        lg: "h-10 rounded-lg px-4 text-sm/none",
      },
      tone: {
        danger:
          "border-status-alert/40 bg-[var(--sf-chip,rgba(255,255,255,0.04))] text-accent-ink hover:border-status-alert/70",
        accent:
          "border-accent/40 bg-[var(--sf-chip,rgba(255,255,255,0.04))] text-foreground hover:border-accent/70",
      },
    },
    defaultVariants: {
      size: "md",
      tone: "danger",
    },
  },
);

export interface HoldButtonProps extends VariantProps<typeof holdButtonVariants> {
  /** Hold duration in milliseconds before triggering onComplete. Default 1600ms. */
  holdTime?: number;
  /** Rewind duration in milliseconds when released early. Default 220ms. */
  releaseTime?: number;
  /** Liquid fill sweep direction. Default "right". */
  fillDirection?: "right" | "up";
  /** Leading edge wave amplitude in pixels. Default 5. */
  waveSize?: number;
  /** Scale factor applied while holding. Default 0.975. */
  pressScale?: number;
  /** Optional custom fill color (defaults to semantic alert/accent token). */
  fillColor?: string;
  /** Label shown once the hold completes. */
  doneLabel?: ReactNode;
  /** Optional external async pending state after hold completes. */
  loading?: boolean;
  /** Label shown while loading is true. */
  loadingLabel?: ReactNode;
  /** Optional reset delay in ms after completion when not controlled by loading. */
  resetAfter?: number;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
  onComplete: () => void;
  "aria-label"?: string;
}

/**
 * ReactBits-inspired hold-to-confirm micro-interaction button.
 * Sweeps a liquid wave fill across the button while held (pointer, touch, or Space/Enter),
 * smoothly snaps back if released early, and fires `onComplete` only at 100%.
 */
export function HoldButton({
  holdTime = 1600,
  releaseTime = 220,
  fillDirection = "right",
  waveSize = 5,
  pressScale = 0.975,
  fillColor,
  doneLabel = "Confirmed",
  loading = false,
  loadingLabel = "Deleting…",
  resetAfter = 1400,
  disabled = false,
  size,
  tone = "danger",
  className,
  children,
  onComplete,
  "aria-label": ariaLabel,
}: HoldButtonProps) {
  const prefersReducedMotion = useReducedMotion();
  const [holding, setHolding] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [progress, setProgress] = useState(0);

  const progressRef = useRef(0);
  const holdingRef = useRef(false);
  const completedRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number>(0);
  const resetTimerRef = useRef<number | null>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopRaf();
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, [stopRaf]);

  // Reset visual state if loading transitions from true back to false (e.g. after an error)
  const prevLoadingRef = useRef(loading);
  useEffect(() => {
    if (prevLoadingRef.current && !loading) {
      completedRef.current = false;
      progressRef.current = 0;
      setCompleted(false);
      setHolding(false);
      setProgress(0);
    }
    prevLoadingRef.current = loading;
  }, [loading]);

  const startLoop = useCallback(
    (direction: "forward" | "rewind") => {
      stopRaf();
      lastFrameRef.current = performance.now();

      const step = (now: number) => {
        const dt = Math.min(64, Math.max(0, now - lastFrameRef.current));
        lastFrameRef.current = now;

        if (direction === "forward") {
          const next = Math.min(1, progressRef.current + dt / Math.max(150, holdTime));
          progressRef.current = next;
          setProgress(next);

          if (next >= 1) {
            rafRef.current = null;
            holdingRef.current = false;
            completedRef.current = true;
            setHolding(false);
            setCompleted(true);
            onCompleteRef.current();
            if (resetAfter > 0) {
              if (resetTimerRef.current !== null) {
                window.clearTimeout(resetTimerRef.current);
              }
              resetTimerRef.current = window.setTimeout(() => {
                if (!prevLoadingRef.current) {
                  completedRef.current = false;
                  progressRef.current = 0;
                  setCompleted(false);
                  setProgress(0);
                }
              }, resetAfter);
            }
            return;
          }
          rafRef.current = window.requestAnimationFrame(step);
        } else {
          const next = Math.max(0, progressRef.current - dt / Math.max(80, releaseTime));
          progressRef.current = next;
          setProgress(next);
          if (next <= 0) {
            rafRef.current = null;
            return;
          }
          rafRef.current = window.requestAnimationFrame(step);
        }
      };

      rafRef.current = window.requestAnimationFrame(step);
    },
    [holdTime, releaseTime, resetAfter, stopRaf],
  );

  const beginHold = useCallback(() => {
    if (disabled || loading || completedRef.current || holdingRef.current) return;
    holdingRef.current = true;
    setHolding(true);
    startLoop("forward");
  }, [disabled, loading, startLoop]);

  const cancelHold = useCallback(() => {
    if (!holdingRef.current || completedRef.current) return;
    holdingRef.current = false;
    setHolding(false);
    startLoop("rewind");
  }, [startLoop]);

  const handlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    beginHold();
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    }
    cancelHold();
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if ((e.key === " " || e.key === "Enter") && !e.repeat) {
      e.preventDefault();
      beginHold();
    }
  };

  const handleKeyUp = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      cancelHold();
    }
  };

  const effectiveFill =
    fillColor ??
    (tone === "accent"
      ? "var(--accent, #ff7d42)"
      : "var(--status-alert, #ef4444)");

  const pct = loading || completed ? 100 : Math.round(progress * 1000) / 10;
  const clipPath =
    fillDirection === "up"
      ? `inset(${Math.max(0, 100 - pct)}% 0 0 0)`
      : `inset(0 ${Math.max(0, 100 - pct)}% 0 0)`;

  const contentNode = loading ? (
    <span className="inline-flex items-center gap-1.5">
      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
      <span>{loadingLabel}</span>
    </span>
  ) : completed ? (
    <span className="inline-flex items-center gap-1.5">
      <Check className="size-3.5" aria-hidden="true" />
      <span>{doneLabel}</span>
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5">{children}</span>
  );

  return (
    <motion.button
      type="button"
      disabled={disabled || loading}
      aria-label={ariaLabel}
      aria-busy={loading || undefined}
      animate={{
        scale:
          holding && !prefersReducedMotion ? pressScale : 1,
      }}
      transition={{ type: "spring", stiffness: 520, damping: 32 }}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={cancelHold}
      onPointerLeave={(e) => {
        if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          cancelHold();
        }
      }}
      onBlur={cancelHold}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      className={cn(holdButtonVariants({ size, tone }), className)}
      style={
        holding
          ? {
              boxShadow: `0 0 0 1px color-mix(in srgb, ${effectiveFill} 55%, transparent)`,
            }
          : undefined
      }
    >
      {/* Liquid fill bar with subtle wave leading edge */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
        style={{
          clipPath,
        }}
      >
        <span
          className="absolute inset-0"
          style={{ backgroundColor: effectiveFill }}
        />
        {!prefersReducedMotion && holding && waveSize > 0 && pct > 1 && pct < 99 ? (
          fillDirection === "right" ? (
            <svg
              viewBox="0 0 12 40"
              preserveAspectRatio="none"
              className="absolute inset-y-0 h-full"
              style={{
                left: `calc(${pct}% - ${waveSize}px)`,
                width: `${waveSize * 2}px`,
                color: effectiveFill,
              }}
            >
              <path
                d="M0 0 C6 8, 2 16, 6 22 C10 28, 3 34, 0 40 L0 0 Z"
                fill="currentColor"
                opacity="0.7"
              />
            </svg>
          ) : (
            <svg
              viewBox="0 0 120 12"
              preserveAspectRatio="none"
              className="absolute inset-x-0 w-full"
              style={{
                bottom: `calc(${pct}% - ${waveSize}px)`,
                height: `${waveSize * 2}px`,
                color: effectiveFill,
              }}
            >
              <path
                d="M0 12 Q30 0 60 6 T120 4 L120 12 Z"
                fill="currentColor"
                opacity="0.7"
              />
            </svg>
          )
        ) : null}
      </span>

      {/* Base label layer */}
      <span className="relative z-10 inline-flex items-center justify-center gap-1.5">
        {contentNode}
      </span>

      {/* High-contrast inverted label layer clipped cleanly to the liquid fill */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-20 inline-flex items-center justify-center gap-1.5 text-white"
        style={{ clipPath }}
      >
        {contentNode}
      </span>
    </motion.button>
  );
}
