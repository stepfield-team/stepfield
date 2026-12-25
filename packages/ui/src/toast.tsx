"use client";

import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { cn } from "./cn";

export type SwipeToastCloseReason =
  | "timeout"
  | "swipe"
  | "action"
  | "close"
  | "escape"
  | "programmatic";
export type SwipeToastFuse = "bottom" | "top" | "none";
export type SwipeToastPhase = "open" | "closing" | "gone";
export type SwipeToastAnchor = "top" | "bottom";

export interface SwipeToastProps {
  title?: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  actionLabel?: ReactNode;
  onAction?: () => void;
  open?: boolean;
  onClose?: (reason: SwipeToastCloseReason) => void;
  background?: string;
  color?: string;
  fuseColor?: string;
  width?: number;
  radius?: number;
  slideMs?: number;
  settleBounce?: number;
  swipeDistance?: number;
  duration?: number;
  fuse?: SwipeToastFuse;
  anchor?: SwipeToastAnchor;
  pauseOnHover?: boolean;
  closeButton?: boolean;
  inline?: boolean;
  dismissible?: boolean;
  role?: "status" | "alert";
  className?: string;
}

type Sample = [number, number];

interface Drag {
  id: number;
  startX: number;
  startY: number;
  axis: "x" | "y" | null;
  grab: number | null;
  moved: boolean;
  hist: Sample[];
}

interface Latest {
  onClose?: (reason: SwipeToastCloseReason) => void;
  onAction?: () => void;
  slideMs: number;
  inline: boolean;
}

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
const FLICK = 0.11;
const DEAD_ZONE = 3;
const RESIST_PX = 24;
const COLLAPSE_MS = 200;
const EXIT = 0.7;
const BURN: Keyframe[] = [{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }];

const rubberband = (over: number, dim: number, c = 0.55) =>
  (over * dim * c) / (dim + c * Math.abs(over));

const velocityOf = (hist: Sample[]) => {
  if (hist.length < 2) return 0;
  const first = hist[0]!;
  const last = hist[hist.length - 1]!;
  return performance.now() - last[0] > 100
    ? 0
    : (last[1] - first[1]) / Math.max(1, last[0] - first[0]);
};

export function SwipeToast({
  title = "Notification",
  description = "",
  icon,
  actionLabel = "",
  onAction,
  open = true,
  onClose,
  background = "var(--sf-popover, #1c1c1e)",
  color = "var(--foreground, #f6f5f2)",
  fuseColor = "var(--accent, #ff7d42)",
  width = 364,
  radius = 12,
  slideMs = 360,
  settleBounce = 0.2,
  swipeDistance = 40,
  duration = 4500,
  fuse = "bottom",
  anchor = "bottom",
  pauseOnHover = true,
  closeButton = true,
  inline = false,
  dismissible = true,
  role = "status",
  className = "",
}: SwipeToastProps) {
  const reduce = useReducedMotion();
  const [phase, setPhase] = useState<SwipeToastPhase>("open");
  const [instant, setInstant] = useState(false);
  const [mounted, setMounted] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const fuseRef = useRef<HTMLElement>(null);
  const anim = useRef<Animation | null>(null);
  const drag = useRef<Drag | null>(null);
  const flags = useRef({
    hover: false,
    interacting: false,
    focus: false,
    hidden: false,
  });
  const lastInput = useRef<"pointer" | "keyboard">("pointer");
  const pendingClose = useRef<SwipeToastCloseReason | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const reason = useRef<SwipeToastCloseReason>("timeout");
  const leaving = useRef(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const latest = useRef<Latest>({ onClose, onAction, slideMs, inline });
  latest.current = { onClose, onAction, slideMs, inline };

  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const fade = useMotionValue(1);
  const transform = useTransform([x, y], ([vx, vy]: number[]) =>
    `translate3d(${vx}px, ${vy}px, 0)`,
  );

  const syncFuse = () => {
    const a = anim.current;
    if (!a) return;
    const f = flags.current;
    if (f.hover || f.interacting || f.focus || f.hidden) a.pause();
    else if (a.playState === "paused") a.play();
  };

  const finish = (why: SwipeToastCloseReason) => {
    setPhase("gone");
    leaving.current = false;
    if (latest.current.inline) {
      closeTimer.current = setTimeout(
        () => latest.current.onClose?.(why),
        COLLAPSE_MS,
      );
    } else {
      latest.current.onClose?.(why);
    }
  };

  const close = (why: SwipeToastCloseReason) => {
    if (phaseRef.current !== "open" || leaving.current) return;
    if (drag.current) {
      pendingClose.current = why;
      return;
    }
    anim.current?.pause();
    reason.current = why;
    const now =
      why === "escape" ||
      ((why === "action" || why === "close") && lastInput.current === "keyboard");
    setInstant(now);
    setPhase("closing");
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(
      () => finish(why),
      now ? 0 : latest.current.slideMs * EXIT + 60,
    );
  };

  const rescue = () => {
    clearTimeout(closeTimer.current);
    setInstant(false);
    x.set(0);
    y.set(0);
    fade.set(1);
    setPhase("open");
  };

  useEffect(() => {
    if (!open) close("programmatic");
    else if (phaseRef.current !== "open") rescue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    if (phase !== "open" || duration <= 0 || !fuseRef.current) return undefined;
    anim.current?.cancel();
    const a = fuseRef.current.animate(BURN, {
      duration,
      easing: "linear",
      fill: "forwards",
    });
    a.onfinish = () => close("timeout");
    anim.current = a;
    syncFuse();
    return () => {
      a.onfinish = null;
      a.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, duration]);

  useEffect(() => {
    if (!pauseOnHover) {
      flags.current.hover = false;
      syncFuse();
    }
  }, [pauseOnHover]);

  useEffect(() => {
    const onVisibility = () => {
      flags.current.hidden = document.hidden;
      syncFuse();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      clearTimeout(closeTimer.current);
      anim.current?.cancel();
    };
  }, []);

  const swipeOut = (axis: "x" | "y", delta: number, v: number) => {
    anim.current?.pause();
    leaving.current = true;
    pendingClose.current = null;
    if (!reduce && cardRef.current) {
      if (axis === "x") {
        animate(x, delta + cardRef.current.offsetWidth, {
          type: "spring",
          duration: 0.28,
          bounce: 0,
          velocity: v * 1000,
        });
      } else {
        const targetY =
          anchor === "top"
            ? delta - cardRef.current.offsetHeight
            : delta + cardRef.current.offsetHeight;
        animate(y, targetY, {
          type: "spring",
          duration: 0.28,
          bounce: 0,
          velocity: v * 1000,
        });
      }
    }
    animate(fade, 0, { duration: 0.2, ease: EASE_OUT }).then(() =>
      finish("swipe"),
    );
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    lastInput.current = "pointer";
    if (
      e.button !== 0 ||
      !dismissible ||
      drag.current ||
      leaving.current ||
      (e.target as HTMLElement).closest("button")
    ) {
      return;
    }
    if (phaseRef.current === "closing") rescue();
    try {
      cardRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer events without capture support
    }
    x.stop();
    y.stop();
    drag.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      axis: null,
      grab: null,
      moved: false,
      hist: [[performance.now(), 0]],
    };
    flags.current.interacting = true;
    syncFuse();
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dxRaw = e.clientX - d.startX;
    const dyRaw = e.clientY - d.startY;
    if (d.axis === null) {
      if (Math.abs(dxRaw) < DEAD_ZONE && Math.abs(dyRaw) < DEAD_ZONE) return;
      // Top-right toasts allow both horizontal (right) and vertical (up) swipe gestures.
      d.axis =
        anchor === "top" && Math.abs(dxRaw) > Math.abs(dyRaw) ? "x" : "y";
      d.grab =
        d.axis === "x" ? e.clientX - x.get() : e.clientY - y.get();
      d.hist = [[performance.now(), d.axis === "x" ? x.get() : y.get()]];
      if (cardRef.current) cardRef.current.dataset.swiping = "";
    }

    if (d.axis === "x") {
      const raw = e.clientX - (d.grab ?? d.startX);
      const next = raw >= 0 ? raw : rubberband(raw, RESIST_PX);
      x.set(next);
      d.moved = true;
      d.hist.push([performance.now(), next]);
    } else {
      const raw = e.clientY - (d.grab ?? d.startY);
      const next =
        anchor === "top"
          ? raw <= 0
            ? raw
            : rubberband(raw, RESIST_PX)
          : raw >= 0
            ? raw
            : rubberband(raw, RESIST_PX);
      y.set(next);
      d.moved = true;
      d.hist.push([performance.now(), next]);
    }
    if (d.hist.length > 4) d.hist.shift();
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (cardRef.current) delete cardRef.current.dataset.swiping;
    try {
      cardRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture already released
    }
    flags.current.interacting = false;

    const axis = d.axis ?? "y";
    const delta = axis === "x" ? x.get() : y.get();
    const v = velocityOf(d.hist);

    const shouldDismiss =
      e.type === "pointerup" &&
      (axis === "x"
        ? delta > 0 && (v > FLICK || (delta >= swipeDistance && v >= 0))
        : anchor === "top"
          ? delta < 0 && (v < -FLICK || (delta <= -swipeDistance && v <= 0))
          : delta > 0 && (v > FLICK || (delta >= swipeDistance && v >= 0)));

    if (shouldDismiss) {
      swipeOut(axis, delta, v);
      return;
    }

    if (d.moved) {
      const targetVal = axis === "x" ? x : y;
      animate(
        targetVal,
        0,
        reduce
          ? { duration: 0.2, ease: EASE_OUT }
          : {
              type: "spring",
              duration: 0.5,
              bounce: settleBounce,
              velocity: v * 1000,
            },
      );
    }
    const queued = pendingClose.current;
    pendingClose.current = null;
    if (queued) close(queued);
    else syncFuse();
  };

  const enterTranslateClasses =
    anchor === "top"
      ? "starting:-translate-y-full group-data-[mounted=false]:-translate-y-full group-data-[phase=closing]:-translate-y-full group-data-[phase=gone]:-translate-y-full"
      : "starting:translate-y-full group-data-[mounted=false]:translate-y-full group-data-[phase=closing]:translate-y-full group-data-[phase=gone]:translate-y-full";

  return (
    <div
      className={cn(
        "group grid w-[min(var(--st-w),100%)] text-[13px] leading-normal grid-rows-[1fr] text-(--st-ink)",
        "data-[inline=false]:fixed data-[inline=false]:right-5 data-[inline=false]:z-110 data-[inline=false]:w-[min(var(--st-w),calc(100vw-2rem))]",
        anchor === "top"
          ? "data-[inline=false]:top-[calc(20px+env(safe-area-inset-top,0px))]"
          : "data-[inline=false]:bottom-[calc(20px+env(safe-area-inset-bottom,0px))]",
        "data-[inline=true]:[transition:grid-template-rows_var(--st-slide)_cubic-bezier(0.23,1,0.32,1)]",
        "data-[inline=true]:starting:grid-rows-[0fr] data-[inline=true]:data-[mounted=false]:grid-rows-[0fr]",
        "data-[inline=true]:data-[phase=closing]:grid-rows-[0fr] data-[inline=true]:data-[phase=gone]:grid-rows-[0fr]",
        "data-[inline=true]:data-[phase=closing]:[transition-duration:calc(var(--st-slide)*0.7)]",
        "data-[inline=true]:data-[phase=gone]:duration-200",
        className,
      )}
      data-phase={phase}
      data-inline={inline ? "true" : "false"}
      data-fuse={duration > 0 ? fuse : "none"}
      data-dismissible={dismissible ? "true" : "false"}
      data-instant={instant ? "" : undefined}
      data-mounted={mounted ? "true" : "false"}
      style={
        {
          "--st-bg": background,
          "--st-ink": color,
          "--st-fuse": fuseColor,
          "--st-w": `${width}px`,
          "--st-radius": `${radius}px`,
          "--st-slide": `${slideMs}ms`,
          "--st-gap": "10px",
        } as CSSProperties
      }
    >
      <div className="min-h-0">
        <div
          className={cn(
            "translate-y-0 opacity-100 group-data-[inline=true]:mt-(--st-gap)",
            "[transition:transform_var(--st-slide)_cubic-bezier(0.23,1,0.32,1),opacity_calc(var(--st-slide)*0.6)_ease]",
            "starting:opacity-0 group-data-[mounted=false]:opacity-0",
            "group-data-[phase=closing]:opacity-0 group-data-[phase=closing]:[transition:transform_calc(var(--st-slide)*0.7)_cubic-bezier(0.23,1,0.32,1),opacity_calc(var(--st-slide)*0.5)_ease]",
            "group-data-[phase=gone]:invisible group-data-[phase=gone]:opacity-0",
            "group-data-[instant]:duration-0!",
            "motion-reduce:transform-none! motion-reduce:transition-opacity! motion-reduce:duration-200!",
            enterTranslateClasses,
          )}
        >
          <motion.div
            ref={cardRef}
            className="pointer-events-auto relative flex cursor-grab touch-none items-center gap-2.5 overflow-hidden rounded-(--st-radius) bg-(--st-bg) p-3 outline-none select-none shadow-[inset_0_0_0_1px_var(--sf-line-strong,rgba(255,255,255,0.14)),inset_0_1px_0_rgba(255,255,255,0.06),0_1px_2px_rgba(0,0,0,0.08),0_10px_28px_-8px_rgba(0,0,0,0.28)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent data-swiping:cursor-grabbing group-data-[dismissible=false]:cursor-default group-data-[dismissible=false]:touch-auto"
            role={role}
            aria-live={role === "alert" ? "assertive" : "polite"}
            aria-atomic="true"
            tabIndex={0}
            style={{ transform, opacity: fade }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onLostPointerCapture={onPointerUp}
            onPointerEnter={(e) => {
              if (pauseOnHover && e.pointerType === "mouse") {
                flags.current.hover = true;
                syncFuse();
              }
            }}
            onPointerLeave={(e) => {
              if (e.pointerType === "mouse") {
                flags.current.hover = false;
                syncFuse();
              }
            }}
            onFocus={() => {
              flags.current.focus = true;
              syncFuse();
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                flags.current.focus = false;
                syncFuse();
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                lastInput.current = "keyboard";
              }
              if (e.key === "Escape" && dismissible) {
                e.stopPropagation();
                close("escape");
              }
            }}
          >
            {icon ? (
              <span
                className="inline-grid size-9 shrink-0 place-items-center rounded-[max(4px,calc(var(--st-radius)-4px))] bg-[color-mix(in_srgb,var(--st-fuse)_12%,transparent)] text-[color-mix(in_srgb,var(--st-fuse)_72%,var(--st-ink))] [&_svg]:size-4.5"
                aria-hidden="true"
              >
                {icon}
              </span>
            ) : null}

            <span className="flex min-w-0 flex-auto flex-col gap-0.5 wrap-anywhere">
              <span className="text-[13px]/snug font-semibold tracking-[-0.012em]">
                {title}
              </span>
              {description ? (
                <span className="text-xs/relaxed font-normal text-[color-mix(in_srgb,var(--st-ink)_68%,transparent)]">
                  {description}
                </span>
              ) : null}
            </span>

            {actionLabel ? (
              <button
                type="button"
                className="h-7.5 shrink-0 cursor-pointer touch-manipulation rounded-lg border-0 bg-(--st-ink) px-3 text-xs font-medium text-(--st-bg) outline-none transition-[transform,opacity] duration-150 ease-out hover:opacity-88 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-94 motion-reduce:active:scale-100"
                onClick={() => {
                  latest.current.onAction?.();
                  close("action");
                }}
              >
                {actionLabel}
              </button>
            ) : null}

            {closeButton ? (
              <button
                type="button"
                className="relative grid size-7.5 shrink-0 cursor-pointer touch-manipulation place-items-center rounded-lg border-0 bg-transparent text-[color-mix(in_srgb,var(--st-ink)_62%,transparent)] outline-none transition-[transform,background-color,color] duration-150 ease-out before:absolute before:-inset-1 before:content-[''] hover:bg-[color-mix(in_srgb,var(--st-ink)_8%,transparent)] hover:text-(--st-ink) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-94 motion-reduce:active:scale-100"
                aria-label="Dismiss notification"
                onClick={() => close("close")}
              >
                <X className="size-3.5" strokeWidth={2.2} aria-hidden="true" />
              </button>
            ) : null}

            <i
              ref={fuseRef}
              className="pointer-events-none absolute right-0 bottom-0 left-0 h-0.5 origin-left [background:linear-gradient(90deg,transparent_0%,color-mix(in_srgb,var(--st-fuse)_18%,transparent)_9%,color-mix(in_srgb,var(--st-fuse)_50%,transparent)_18%,color-mix(in_srgb,var(--st-fuse)_84%,transparent)_28%,var(--st-fuse)_38%,var(--st-fuse)_62%,color-mix(in_srgb,var(--st-fuse)_84%,transparent)_72%,color-mix(in_srgb,var(--st-fuse)_50%,transparent)_82%,color-mix(in_srgb,var(--st-fuse)_18%,transparent)_91%,transparent_100%)] group-data-[fuse=none]:opacity-0 group-data-[fuse=top]:top-0 group-data-[fuse=top]:bottom-auto"
              aria-hidden="true"
            />
          </motion.div>
        </div>
      </div>
    </div>
  );
}

export type ToastVariant = "default" | "success" | "warning" | "error";

export interface ToastActionConfig {
  label: string;
  onClick: () => void;
}

export interface ToastInput {
  id?: string;
  title: string;
  description?: string;
  variant?: ToastVariant;
  duration?: number;
  fuse?: SwipeToastFuse;
  action?: ToastActionConfig;
}

export interface ToastRecord extends ToastInput {
  id: string;
  variant: ToastVariant;
  duration: number;
  fuse: SwipeToastFuse;
  open: boolean;
}

const MAX_VISIBLE_TOASTS = 5;
const DEFAULT_DURATION_MS = 4500;
const ERROR_DURATION_MS = 7000;

let seq = 0;
let toastsState: ToastRecord[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): ToastRecord[] {
  return toastsState;
}

function getServerSnapshot(): ToastRecord[] {
  return [];
}

function dismissToast(id?: string) {
  if (!id) {
    toastsState = toastsState.map((t) => ({ ...t, open: false }));
    emit();
    return;
  }
  toastsState = toastsState.map((t) =>
    t.id === id ? { ...t, open: false } : t,
  );
  emit();
}

function removeToast(id: string) {
  const next = toastsState.filter((t) => t.id !== id);
  if (next.length !== toastsState.length) {
    toastsState = next;
    emit();
  }
}

function addToast(input: ToastInput): string {
  const variant: ToastVariant = input.variant ?? "default";
  const duration =
    input.duration ??
    (variant === "error" ? ERROR_DURATION_MS : DEFAULT_DURATION_MS);
  const fuse: SwipeToastFuse = input.fuse ?? "bottom";

  // Deduplicate identical open toasts to prevent stacked spam on rapid retries.
  const existing = toastsState.find(
    (t) =>
      t.open &&
      ((input.id && t.id === input.id) ||
        (!input.id &&
          t.variant === variant &&
          t.title === input.title &&
          (t.description ?? "") === (input.description ?? ""))),
  );
  const id = input.id ?? existing?.id ?? `sf-toast-${++seq}`;

  const record: ToastRecord = {
    ...input,
    id,
    variant,
    duration,
    fuse,
    open: true,
  };

  const withoutDup = toastsState.filter((t) => t.id !== id);
  toastsState = [record, ...withoutDup].slice(0, MAX_VISIBLE_TOASTS);
  emit();
  return id;
}

type ToastShorthandOptions = Omit<ToastInput, "title" | "variant">;

export interface ToastApi {
  (input: ToastInput): string;
  success: (title: string, options?: ToastShorthandOptions) => string;
  error: (title: string, options?: ToastShorthandOptions) => string;
  warning: (title: string, options?: ToastShorthandOptions) => string;
  info: (title: string, options?: ToastShorthandOptions) => string;
  dismiss: (id?: string) => void;
}

export const toast: ToastApi = Object.assign(addToast, {
  success: (title: string, options?: ToastShorthandOptions) =>
    addToast({ ...options, title, variant: "success" }),
  error: (title: string, options?: ToastShorthandOptions) =>
    addToast({ ...options, title, variant: "error" }),
  warning: (title: string, options?: ToastShorthandOptions) =>
    addToast({ ...options, title, variant: "warning" }),
  info: (title: string, options?: ToastShorthandOptions) =>
    addToast({ ...options, title, variant: "default" }),
  dismiss: dismissToast,
});

function variantFuseColor(variant: ToastVariant): string {
  switch (variant) {
    case "success":
      return "var(--status-ok, #00bb7f)";
    case "warning":
      return "var(--status-warn, #f5b942)";
    case "error":
      return "var(--status-alert, #ff7d42)";
    default:
      return "var(--accent, #ff7d42)";
  }
}

function ToastGlyph({ variant }: { variant: ToastVariant }): ReactNode {
  switch (variant) {
    case "success":
      return <CheckCircle2 strokeWidth={1.9} aria-hidden="true" />;
    case "warning":
      return <AlertTriangle strokeWidth={1.9} aria-hidden="true" />;
    case "error":
      return <AlertCircle strokeWidth={1.9} aria-hidden="true" />;
    default:
      return <Info strokeWidth={1.9} aria-hidden="true" />;
  }
}

export function Toaster({
  label = "Notifications",
  className,
}: {
  label?: string;
  className?: string;
}) {
  const items = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  if (items.length === 0) return null;

  return (
    <section
      aria-label={label}
      className={cn(
        "pointer-events-none fixed top-4 right-4 z-110 flex max-h-[calc(100dvh-2rem)] w-[min(368px,calc(100vw-2rem))] flex-col sm:top-5 sm:right-5",
        className,
      )}
    >
      {items.map((item, idx) => (
        <SwipeToast
          key={item.id}
          inline
          anchor="top"
          open={item.open}
          title={item.title}
          description={item.description}
          icon={<ToastGlyph variant={item.variant} />}
          actionLabel={item.action?.label}
          onAction={item.action?.onClick}
          duration={item.duration}
          fuse={item.fuse}
          fuseColor={variantFuseColor(item.variant)}
          background="var(--sf-popover, #151514)"
          color="var(--foreground, #f6f5f2)"
          width={368}
          radius={12}
          slideMs={340}
          settleBounce={0.2}
          swipeDistance={40}
          pauseOnHover
          closeButton
          dismissible
          role={item.variant === "error" ? "alert" : "status"}
          className={idx === 0 ? "[--st-gap:0px]" : undefined}
          onClose={() => removeToast(item.id)}
        />
      ))}
    </section>
  );
}
