import { cva, type VariantProps } from "class-variance-authority";
import { Check, ChevronDown } from "lucide-react";
import { Select as SelectPrimitive } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "./cn";

export const Select = SelectPrimitive.Root;
export const SelectGroup = SelectPrimitive.Group;
export const SelectValue = SelectPrimitive.Value;

const selectTriggerVariants = cva(
  "flex w-full cursor-pointer items-center justify-between gap-2 font-medium text-foreground transition-colors duration-150 focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 data-placeholder:text-muted-foreground/75 [&[data-state=open]>svg:last-child]:rotate-180",
  {
    variants: {
      variant: {
        default:
          "border border-[var(--sf-line-strong,rgba(255,255,255,0.14))] bg-[var(--sf-control,rgba(0,0,0,0.25))] hover:border-[var(--sf-line-strong,rgba(255,255,255,0.22))] hover:bg-[var(--sf-hover,rgba(255,255,255,0.05))]",
        ghost:
          "border border-transparent bg-transparent hover:border-transparent hover:bg-[var(--sf-hover,rgba(255,255,255,0.055))] data-[state=open]:bg-[var(--sf-hover,rgba(255,255,255,0.055))]",
      },
      size: {
        xs: "h-7 rounded-lg px-2.5 text-xs/none",
        sm: "h-8 rounded-xl px-2.5 text-xs/none",
        md: "h-9 rounded-xl px-3 text-[13px]/none",
      },
      pill: {
        true: "rounded-full",
        false: "",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "md",
      pill: false,
    },
  },
);

export interface SelectTriggerProps
  extends ComponentProps<typeof SelectPrimitive.Trigger>,
    VariantProps<typeof selectTriggerVariants> {}

export function SelectTrigger({
  className,
  variant,
  size,
  pill,
  children,
  ...props
}: SelectTriggerProps) {
  return (
    <SelectPrimitive.Trigger
      className={cn(selectTriggerVariants({ variant, size, pill }), className)}
      {...props}
    >
      <span className="truncate text-left">{children}</span>
      <SelectPrimitive.Icon asChild>
        <ChevronDown
          className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-200"
          strokeWidth={1.75}
          aria-hidden="true"
        />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export interface SelectContentProps
  extends ComponentProps<typeof SelectPrimitive.Content> {
  footer?: ReactNode;
}

export function SelectContent({
  className,
  children,
  position = "popper",
  sideOffset = 6,
  footer,
  ...props
}: SelectContentProps) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        position={position}
        sideOffset={sideOffset}
        className={cn(
          "z-100 max-h-64 min-w-(--radix-select-trigger-width) overflow-hidden rounded-xl border border-[var(--sf-line-strong,rgba(255,255,255,0.12))] bg-[var(--sf-popover,#161614)] p-1 text-foreground shadow-[0_20px_50px_-14px_rgba(0,0,0,0.3)]",
          className,
        )}
        {...props}
      >
        <SelectPrimitive.Viewport className="w-full">
          {children}
        </SelectPrimitive.Viewport>
        {footer ? (
          <div className="mt-1 border-t border-[var(--sf-line,rgba(255,255,255,0.08))] pt-1">{footer}</div>
        ) : null}
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

export interface SelectItemProps
  extends ComponentProps<typeof SelectPrimitive.Item> {
  description?: string;
  monoDescription?: boolean;
}

export function SelectItem({
  className,
  children,
  description,
  monoDescription = false,
  ...props
}: SelectItemProps) {
  return (
    <SelectPrimitive.Item
      className={cn(
        "relative flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg py-1.5 pr-8 pl-2.5 text-[13px] outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-[var(--sf-hover,rgba(255,255,255,0.08))] data-highlighted:text-foreground",
        className,
      )}
      {...props}
    >
      <div className="min-w-0">
        <SelectPrimitive.ItemText>
          <span className="block truncate font-medium text-foreground">
            {children}
          </span>
        </SelectPrimitive.ItemText>
        {description ? (
          <span
            className={cn(
              "mt-0.5 block truncate text-xs text-muted-foreground",
              monoDescription && "font-mono",
            )}
          >
            {description}
          </span>
        ) : null}
      </div>
      <span className="pointer-events-none absolute right-2 flex size-4 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <Check
            className="size-3.5 text-accent"
            strokeWidth={2.2}
            aria-hidden="true"
          />
        </SelectPrimitive.ItemIndicator>
      </span>
    </SelectPrimitive.Item>
  );
}

export function SelectSeparator({
  className,
  ...props
}: ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      className={cn("my-1 h-px bg-[var(--sf-line,rgba(255,255,255,0.08))]", className)}
      {...props}
    />
  );
}

export function SelectLabel({
  className,
  ...props
}: ComponentProps<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      className={cn("px-2.5 py-1 text-xs font-medium text-muted-foreground", className)}
      {...props}
    />
  );
}
