import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "./cn";

export const inputVariants = cva(
  "w-full border border-[var(--sf-line-strong,rgba(255,255,255,0.12))] bg-[var(--sf-inset,rgba(0,0,0,0.25))] text-foreground placeholder:text-muted-foreground/70 transition-colors duration-150 hover:border-[var(--sf-line-strong,rgba(255,255,255,0.2))] focus:border-accent focus:bg-card focus:outline-none disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      size: {
        sm: "h-8 rounded-lg px-2.5 text-xs",
        md: "h-9 rounded-lg px-3 text-[13px]",
        lg: "h-10 rounded-lg px-3.5 text-sm",
      },
      pill: {
        true: "rounded-full px-4",
        false: "",
      },
    },
    defaultVariants: {
      size: "md",
      pill: false,
    },
  },
);

export interface InputProps
  extends Omit<ComponentProps<"input">, "size">,
    VariantProps<typeof inputVariants> {}

export function Input({
  className,
  size,
  pill,
  type,
  autoComplete,
  ...props
}: InputProps) {
  const isCredentialType = type === "password" || type === "email";
  const resolvedAutoComplete =
    autoComplete ?? (isCredentialType ? undefined : "off");
  const ignoreManagers = resolvedAutoComplete === "off";

  return (
    <input
      type={type}
      autoComplete={resolvedAutoComplete}
      {...(ignoreManagers
        ? {
            "data-lpignore": "true",
            "data-1p-ignore": "true",
            "data-bwignore": "true",
            "data-form-type": "other",
          }
        : {})}
      className={cn(inputVariants({ size, pill }), className)}
      {...props}
    />
  );
}

export const inputGroupVariants = cva(
  "flex w-full items-center gap-2 border border-[var(--sf-line-strong,rgba(255,255,255,0.12))] bg-[var(--sf-inset,rgba(0,0,0,0.25))] text-foreground transition-colors duration-150 hover:border-[var(--sf-line-strong,rgba(255,255,255,0.2))] focus-within:border-accent focus-within:bg-card",
  {
    variants: {
      size: {
        sm: "h-8 rounded-lg px-2.5 text-xs",
        md: "h-9 rounded-lg px-3 text-[13px]",
        lg: "h-10 rounded-lg px-3.5 text-sm",
      },
    },
    defaultVariants: {
      size: "md",
    },
  },
);

export interface InputGroupProps
  extends VariantProps<typeof inputGroupVariants> {
  leading?: ReactNode;
  trailing?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** Single-bordered container combining an icon/prefix, bare input, and trailing indicator. */
export function InputGroup({
  size,
  leading,
  trailing,
  className,
  children,
}: InputGroupProps) {
  return (
    <div className={cn(inputGroupVariants({ size }), className)}>
      {leading ? (
        <span className="flex shrink-0 items-center text-muted-foreground">
          {leading}
        </span>
      ) : null}
      {children}
      {trailing ? (
        <span className="flex shrink-0 items-center">{trailing}</span>
      ) : null}
    </div>
  );
}
