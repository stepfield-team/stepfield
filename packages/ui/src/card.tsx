import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "./cn";

export const cardVariants = cva("border text-foreground", {
  variants: {
    variant: {
      default: "rounded-xl border-border bg-card",
      modal:
        "rounded-2xl border-[var(--sf-line-strong,rgba(255,255,255,0.1))] bg-[var(--sf-popover,#141413)] shadow-[0_28px_72px_-20px_rgba(0,0,0,0.45)]",
      subtle: "rounded-xl border-[var(--sf-line,rgba(255,255,255,0.08))] bg-[var(--sf-inset,var(--muted))]",
    },
    padding: {
      none: "p-0",
      compact: "p-4",
      default: "p-5",
    },
  },
  defaultVariants: {
    variant: "default",
    padding: "default",
  },
});

export interface CardProps
  extends ComponentProps<"div">,
    VariantProps<typeof cardVariants> {}

export function Card({ className, variant, padding, ...props }: CardProps) {
  return (
    <div className={cn(cardVariants({ variant, padding }), className)} {...props} />
  );
}

export function CardHeader({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-1", className)} {...props} />;
}

export function CardTitle({ className, ...props }: ComponentProps<"h2">) {
  return (
    <h2
      className={cn(
        "text-[17px]/6 font-medium tracking-[-0.02em] text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function CardDescription({ className, ...props }: ComponentProps<"p">) {
  return (
    <p
      className={cn("text-xs/relaxed text-muted-foreground", className)}
      {...props}
    />
  );
}

export function CardContent({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("mt-4", className)} {...props} />;
}

export function CardFooter({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("mt-4 flex items-center justify-end gap-2", className)}
      {...props}
    />
  );
}
