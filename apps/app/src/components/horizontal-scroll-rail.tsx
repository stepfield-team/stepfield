import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

function prefersReducedMotion(): boolean {
  if (typeof document === "undefined" || typeof window === "undefined") return false;
  return (
    document.documentElement.dataset.reduceMotion === "true" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Seamless horizontal scroll rail using a CSS alpha mask (zero edge-gap seams
 * in light or dark mode) and bare floating directional chevron icons that
 * appear only when more content is scrollable in that direction.
 */
export function HorizontalScrollRail({
  children,
  className = "",
  railClassName = "",
  wrapOnDesktop = false,
  prevLabel = "Scroll left",
  nextLabel = "Scroll right",
  ariaLabel,
  role,
}: {
  children: ReactNode;
  className?: string;
  railClassName?: string;
  wrapOnDesktop?: boolean;
  prevLabel?: string;
  nextLabel?: string;
  ariaLabel?: string;
  role?: string;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = railRef.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useEffect(() => {
    const el = railRef.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const child of el.children) ro.observe(child);
    el.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure, { passive: true });
    measure();
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [measure]);

  function scrollByDirection(direction: -1 | 1) {
    const el = railRef.current;
    if (!el) return;
    const step = Math.max(120, Math.round(el.clientWidth * 0.72));
    el.scrollBy({
      left: direction * step,
      behavior: prefersReducedMotion() ? "instant" : "smooth",
    });
  }

  const maskImage =
    edges.left && edges.right
      ? "linear-gradient(to right, transparent 0px, black 34px, black calc(100% - 34px), transparent 100%)"
      : edges.left
        ? "linear-gradient(to right, transparent 0px, black 34px, black 100%)"
        : edges.right
          ? "linear-gradient(to right, black 0px, black calc(100% - 34px), transparent 100%)"
          : undefined;

  const responsiveHide = wrapOnDesktop ? "sm:hidden" : "";
  const iconBtnClass =
    "pointer-events-auto flex h-full w-7 cursor-pointer items-center justify-center bg-transparent text-foreground/65 transition-all duration-150 ease-sf hover:text-foreground active:scale-90 focus-visible:rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none";

  return (
    <div className={`relative min-w-0 ${className}`}>
      <div
        ref={railRef}
        role={role}
        aria-label={ariaLabel}
        style={
          maskImage
            ? {
                maskImage,
                WebkitMaskImage: maskImage,
              }
            : undefined
        }
        className={`sf-prompt-rail flex w-full min-w-0 items-center overflow-x-auto overscroll-x-contain ${railClassName}`}
      >
        {children}
      </div>

      {/* Bare left scroll chevron */}
      <div
        aria-hidden={!edges.left}
        className={`pointer-events-none absolute inset-y-0 left-0 flex items-center transition-opacity duration-150 ease-sf motion-reduce:transition-none ${responsiveHide} ${
          edges.left ? "opacity-100" : "opacity-0"
        }`}
      >
        <button
          type="button"
          tabIndex={edges.left ? 0 : -1}
          aria-label={prevLabel}
          onClick={() => scrollByDirection(-1)}
          className={`${iconBtnClass} ${
            edges.left ? "translate-x-0" : "pointer-events-none -translate-x-1"
          }`}
        >
          <ChevronLeft className="size-4" strokeWidth={2} aria-hidden />
        </button>
      </div>

      {/* Bare right scroll chevron */}
      <div
        aria-hidden={!edges.right}
        className={`pointer-events-none absolute inset-y-0 right-0 flex items-center transition-opacity duration-150 ease-sf motion-reduce:transition-none ${responsiveHide} ${
          edges.right ? "opacity-100" : "opacity-0"
        }`}
      >
        <button
          type="button"
          tabIndex={edges.right ? 0 : -1}
          aria-label={nextLabel}
          onClick={() => scrollByDirection(1)}
          className={`${iconBtnClass} ${
            edges.right ? "translate-x-0" : "pointer-events-none translate-x-1"
          }`}
        >
          <ChevronRight className="size-4" strokeWidth={2} aria-hidden />
        </button>
      </div>
    </div>
  );
}
