import { ChevronRight } from "lucide-react";
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "./cn";

export const DropdownMenu = DropdownMenuPrimitive.Root;
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger;
export const DropdownMenuGroup = DropdownMenuPrimitive.Group;
export const DropdownMenuPortal = DropdownMenuPrimitive.Portal;
export const DropdownMenuSub = DropdownMenuPrimitive.Sub;
export const DropdownMenuRadioGroup = DropdownMenuPrimitive.RadioGroup;

export function DropdownMenuContent({
  className,
  sideOffset = 6,
  collisionPadding = 12,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          "sf-popover-content pointer-events-auto z-100 min-w-56 overflow-hidden rounded-2xl border border-[var(--sf-line-strong,rgba(255,255,255,0.1))] bg-[var(--sf-popover,#151514)] p-1.5 text-foreground shadow-[0_24px_60px_-14px_rgba(0,0,0,0.45)] outline-none",
          className,
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  );
}

export function DropdownMenuSubContent({
  className,
  sideOffset = 6,
  collisionPadding = 12,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.SubContent
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          "sf-popover-content pointer-events-auto z-100 min-w-48 overflow-hidden rounded-xl border border-[var(--sf-line-strong,rgba(255,255,255,0.1))] bg-[var(--sf-popover,#151514)] p-1.5 text-foreground shadow-[0_24px_60px_-14px_rgba(0,0,0,0.45)] outline-none",
          className,
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  );
}

export function DropdownMenuItem({
  className,
  variant = "default",
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  variant?: "default" | "danger";
}) {
  return (
    <DropdownMenuPrimitive.Item
      className={cn(
        "relative flex h-8.5 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium outline-none select-none transition-colors duration-100 data-disabled:pointer-events-none data-disabled:opacity-45",
        variant === "danger"
          ? "text-status-alert data-highlighted:bg-status-alert/14 data-highlighted:text-status-alert"
          : "text-foreground/90 data-highlighted:bg-[var(--sf-hover,rgba(255,255,255,0.08))] data-highlighted:text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuSubTrigger({
  className,
  children,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.SubTrigger>) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      className={cn(
        "relative flex h-8.5 w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-foreground/90 outline-none select-none transition-colors duration-100 data-highlighted:bg-[var(--sf-hover,rgba(255,255,255,0.08))] data-highlighted:text-foreground data-[state=open]:bg-[var(--sf-hover,rgba(255,255,255,0.08))]",
        className,
      )}
      {...props}
    >
      <span className="inline-flex min-w-0 items-center gap-2.5">{children}</span>
      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    </DropdownMenuPrimitive.SubTrigger>
  );
}

export function DropdownMenuLabel({
  className,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Label>) {
  return (
    <DropdownMenuPrimitive.Label
      className={cn(
        "px-2.5 py-1.5 text-xs font-medium text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuSeparator({
  className,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      className={cn(
        "-mx-1.5 my-1 h-px bg-[var(--sf-line,rgba(255,255,255,0.08))]",
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuShortcut({
  className,
  ...props
}: ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "ml-auto font-mono text-xs text-muted-foreground/80",
        className,
      )}
      {...props}
    />
  );
}
