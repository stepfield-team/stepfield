import { useNavigate } from "@tanstack/react-router";
import type { AnchorHTMLAttributes, MouseEvent } from "react";

/**
 * Internal console link that performs a client-side TanStack Router navigation
 * so switching sections keeps the authenticated AppShell mounted and never
 * triggers a full document reload or the startup workspace loading screen.
 * Preserves modifier-click (Cmd/Ctrl/Shift/Alt), middle-click, and `_blank`.
 */
export function WorkspaceLink({
  href,
  onClick,
  target,
  replace,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { replace?: boolean }) {
  const navigate = useNavigate();

  function handleClick(e: MouseEvent<HTMLAnchorElement>) {
    onClick?.(e);
    if (
      e.defaultPrevented ||
      !href ||
      !href.startsWith("/") ||
      target === "_blank" ||
      e.button !== 0 ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey
    ) {
      return;
    }
    e.preventDefault();
    void navigate({ href, replace });
  }

  return <a href={href} target={target} onClick={handleClick} {...rest} />;
}
