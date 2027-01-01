import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "./cn";

export const badgeVariants = cva(
  "inline-flex shrink-0 items-center gap-1.5 border text-xs/none font-medium whitespace-nowrap select-none transition-[background-color,border-color,color,box-shadow] duration-150",
  {
    variants: {
      variant: {
        neutral:
          "border-[var(--sf-line-strong,rgba(255,255,255,0.14))] bg-[var(--sf-elevated,#1d1d1b)] text-foreground/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_1px_2px_rgba(0,0,0,0.14)]",
        outline:
          "border-[var(--sf-line-strong,rgba(255,255,255,0.16))] bg-transparent text-muted-foreground shadow-[0_1px_2px_rgba(0,0,0,0.06)]",
        ok: "border-status-ok/35 bg-status-ok/12 text-status-ok shadow-[inset_0_1px_0_color-mix(in_srgb,var(--status-ok)_18%,transparent),0_1px_2px_rgba(0,0,0,0.14)]",
        warn: "border-status-warn/35 bg-status-warn/12 text-status-warn shadow-[inset_0_1px_0_color-mix(in_srgb,var(--status-warn)_20%,transparent),0_1px_2px_rgba(0,0,0,0.14)]",
        alert:
          "border-status-alert/40 bg-status-alert/12 text-status-alert shadow-[inset_0_1px_0_color-mix(in_srgb,var(--status-alert)_20%,transparent),0_1px_2px_rgba(0,0,0,0.16)]",
        accent:
          "border-accent/40 bg-accent/14 text-accent-ink shadow-[inset_0_1px_0_color-mix(in_srgb,var(--accent)_22%,transparent),0_1px_2px_rgba(0,0,0,0.14)]",
      },
      size: {
        sm: "h-5.5 px-2",
        md: "h-6 px-2.5",
      },
      radius: {
        md: "rounded-md",
        pill: "rounded-full",
      },
    },
    defaultVariants: {
      variant: "neutral",
      size: "md",
      radius: "md",
    },
  },
);

export interface BadgeProps
  extends ComponentProps<"span">,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, size, radius, ...props }: BadgeProps) {
  return (
    <span
      className={cn(badgeVariants({ variant, size, radius }), className)}
      {...props}
    />
  );
}
