import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "./cn";

export const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 font-medium whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.985] disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        primary: "bg-foreground text-background hover:opacity-90",
        accent: "bg-accent text-accent-foreground hover:bg-accent-hover",
        secondary:
          "border border-[var(--sf-line-strong,rgba(255,255,255,0.14))] bg-[var(--sf-control,rgba(255,255,255,0.05))] text-foreground hover:bg-[var(--sf-hover,rgba(255,255,255,0.09))]",
        outline:
          "border border-border bg-transparent text-foreground hover:bg-[var(--sf-hover,rgba(255,255,255,0.05))]",
        ghost:
          "bg-transparent text-muted-foreground hover:bg-[var(--sf-hover,rgba(255,255,255,0.06))] hover:text-foreground",
        danger:
          "border border-status-alert/35 bg-accent-soft text-accent-ink hover:bg-status-alert/20",
      },
      size: {
        xs: "h-7 rounded-lg px-2.5 text-xs/none",
        sm: "h-8 rounded-xl px-3 text-xs/none",
        md: "h-9 rounded-xl px-3.5 text-[13px]/none",
        lg: "h-10 rounded-xl px-4 text-sm/none",
        icon: "size-8 rounded-xl p-0",
        "icon-xs": "size-7 rounded-lg p-0",
        "icon-sm": "size-8 rounded-xl p-0",
      },
      pill: {
        true: "rounded-full",
        false: "",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
      pill: false,
    },
  },
);

export interface ButtonProps
  extends ComponentProps<"button">,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export function Button({
  className,
  variant,
  size,
  pill,
  asChild = false,
  type = "button",
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      type={asChild ? undefined : type}
      className={cn(buttonVariants({ variant, size, pill }), className)}
      {...props}
    />
  );
}

/**
 * Joined toolbar button group — pairs compact icon-only controls cleanly alongside
 * primary labeled actions with unified hairline borders.
 */
export function ButtonGroup({
  className,
  pill = false,
  ...props
}: ComponentProps<"div"> & { pill?: boolean }) {
  return (
    <div
      role="group"
      className={cn(
        "inline-flex items-center [&>*:not(:first-child)]:-ml-px [&>*:not(:first-child):not(:last-child)]:rounded-none",
        pill
          ? "[&>*:first-child]:rounded-r-none [&>*:first-child]:rounded-l-full [&>*:last-child]:rounded-l-none [&>*:last-child]:rounded-r-full"
          : "[&>*:first-child]:rounded-r-none [&>*:last-child]:rounded-l-none",
        className,
      )}
      {...props}
    />
  );
}
