"use client";

import confetti, {
  type CreateTypes as ConfettiInstance,
  type GlobalOptions as ConfettiGlobalOptions,
  type Options as ConfettiOptions,
} from "canvas-confetti";
import {
  createContext,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  type ComponentPropsWithoutRef,
  type ComponentPropsWithRef,
  type ReactNode,
} from "react";
import { Button } from "./button";

/**
 * Stepfield palette for upgrade celebrations (obsidian / ember / bronze / emerald — zero neon/purple).
 */
export const STEPFIELD_CONFETTI_COLORS = [
  "#ff7d42",
  "#f6f5f2",
  "#e5a84b",
  "#22c55e",
  "#a4a29c",
];

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Imperative MagicUI side-cannons + subtle center burst celebration helper.
 * Respects `prefers-reduced-motion` and returns a cleanup callback cancelling pending frames.
 */
export function fireUpgradeCelebration(options?: {
  durationMs?: number;
  colors?: string[];
}): () => void {
  if (typeof window === "undefined" || prefersReducedMotion()) {
    return () => {};
  }

  const duration = options?.durationMs ?? 1600;
  const colors = options?.colors ?? STEPFIELD_CONFETTI_COLORS;
  const endAt = Date.now() + duration;
  let cancelled = false;
  let rafId = 0;

  void confetti({
    particleCount: 55,
    spread: 72,
    startVelocity: 38,
    origin: { x: 0.5, y: 0.55 },
    colors,
    zIndex: 9999,
    disableForReducedMotion: true,
  });

  const frame = () => {
    if (cancelled || Date.now() > endAt) return;
    void confetti({
      particleCount: 3,
      angle: 60,
      spread: 52,
      startVelocity: 52,
      origin: { x: 0, y: 0.62 },
      colors,
      zIndex: 9999,
      disableForReducedMotion: true,
    });
    void confetti({
      particleCount: 3,
      angle: 120,
      spread: 52,
      startVelocity: 52,
      origin: { x: 1, y: 0.62 },
      colors,
      zIndex: 9999,
      disableForReducedMotion: true,
    });
    rafId = window.requestAnimationFrame(frame);
  };

  rafId = window.requestAnimationFrame(frame);

  return () => {
    cancelled = true;
    if (rafId) window.cancelAnimationFrame(rafId);
  };
}

export type ConfettiRef = {
  /** Imperatively triggers a confetti burst on the canvas. */
  fire: (options?: ConfettiOptions) => Promise<void> | void;
};

type ConfettiProps = ComponentPropsWithRef<"canvas"> & {
  options?: ConfettiOptions;
  globalOptions?: ConfettiGlobalOptions;
  manualstart?: boolean;
  children?: ReactNode;
};

const ConfettiContext = createContext<ConfettiRef | null>(null);

/**
 * Adapted from MagicUI Confetti (`https://magicui.design/r/confetti.json`)
 * with Stepfield SSR safety and reduced-motion support.
 */
export const Confetti = forwardRef<ConfettiRef, ConfettiProps>((props, ref) => {
  const {
    options,
    globalOptions = { resize: true, useWorker: true },
    manualstart = false,
    children,
    className,
    ...rest
  } = props;

  const canvasNodeRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<ConfettiInstance | null>(null);
  const optionsRef = useRef(options);
  const globalOptionsRef = useRef(globalOptions);

  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  useEffect(() => {
    globalOptionsRef.current = globalOptions;
  }, [globalOptions]);

  useEffect(() => {
    if (typeof window === "undefined" || prefersReducedMotion()) return;
    if (canvasNodeRef.current && !instanceRef.current) {
      instanceRef.current = confetti.create(canvasNodeRef.current, {
        resize: true,
        useWorker: true,
        ...globalOptionsRef.current,
      });
    }
    return () => {
      instanceRef.current?.reset();
      instanceRef.current = null;
    };
  }, []);

  const fire = useCallback(async (opts: ConfettiOptions = {}) => {
    if (typeof window === "undefined" || prefersReducedMotion()) return;
    try {
      await instanceRef.current?.({
        colors: STEPFIELD_CONFETTI_COLORS,
        ...optionsRef.current,
        ...opts,
      });
    } catch {
      // Non-fatal cosmetic failure
    }
  }, []);

  const api = useMemo<ConfettiRef>(() => ({ fire }), [fire]);
  useImperativeHandle(ref, () => api, [api]);

  useEffect(() => {
    if (!manualstart) {
      void fire();
    }
  }, [manualstart, fire]);

  return (
    <ConfettiContext.Provider value={api}>
      <canvas ref={canvasNodeRef} className={className} {...rest} />
      {children}
    </ConfettiContext.Provider>
  );
});

Confetti.displayName = "Confetti";

export interface ConfettiButtonProps extends ComponentPropsWithoutRef<typeof Button> {
  options?: ConfettiOptions & ConfettiGlobalOptions & { canvas?: HTMLCanvasElement };
}

export const ConfettiButton = forwardRef<HTMLButtonElement, ConfettiButtonProps>(
  ({ options, children, onClick, ...props }, ref) => {
    const handleClick: ConfettiButtonProps["onClick"] = async (event) => {
      onClick?.(event);
      if (event.defaultPrevented || typeof window === "undefined" || prefersReducedMotion()) {
        return;
      }
      try {
        const target = event.currentTarget;
        const rect = target.getBoundingClientRect();
        const origin = {
          x: (rect.left + rect.width / 2) / window.innerWidth,
          y: (rect.top + rect.height / 2) / window.innerHeight,
        };
        await confetti({
          zIndex: 9999,
          colors: STEPFIELD_CONFETTI_COLORS,
          disableForReducedMotion: true,
          ...options,
          origin,
        });
      } catch {
        // Non-fatal cosmetic failure
      }
    };

    return (
      <Button ref={ref} type="button" onClick={handleClick} {...props}>
        {children}
      </Button>
    );
  },
);

ConfettiButton.displayName = "ConfettiButton";
