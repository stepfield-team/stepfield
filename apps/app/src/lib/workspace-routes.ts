export const CONSOLE_SECTION_SLUGS = [
  "chats",
  "projects",
  "board",
  "deployments",
  "incidents",
  "logs",
  "spend",
  "connections",
  "mcp",
  "audit",
  "billing",
  "settings",
] as const;

export type ConsoleSectionSlug = "" | (typeof CONSOLE_SECTION_SLUGS)[number];

export const ORG_SECTION_SET = new Set<string>([
  "connections",
  "mcp",
  "spend",
  "audit",
  "billing",
  "settings",
]);

export const RESERVED_SLUGS = new Set<string>([
  ...CONSOLE_SECTION_SLUGS,
  "sign-in",
  "sign-up",
  "workspace-setup",
  "two-factor",
  "reset-password",
  "verify-email",
  "invite",
  "oauth",
  "api",
  "health",
  "admin",
  "new",
  "assets",
  "static",
  "favicon",
  "icon",
  "robots",
  "sitemap",
]);

export const WORKSPACE_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;

export function toWorkspaceSlug(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug.toLowerCase());
}

/**
 * Parses a console URL into `{ slug, section, projectSlug, projectTab }`:
 *   "/"                                          -> { slug: null, section: "", projectSlug: null, projectTab: null }
 *   "/deployments"                               -> { slug: null, section: "deployments", projectSlug: null, projectTab: null }
 *   "/acme-prod"                                 -> { slug: "acme-prod", section: "", projectSlug: null, projectTab: null }
 *   "/acme-prod/projects"                        -> { slug: "acme-prod", section: "projects", projectSlug: null, projectTab: null }
 *   "/acme-prod/projects/storefront"             -> { slug: "acme-prod", section: "projects", projectSlug: "storefront", projectTab: null }
 *   "/acme-prod/projects/storefront/board"       -> { slug: "acme-prod", section: "projects", projectSlug: "storefront", projectTab: "board" }
 */
export function parseConsolePath(pathname: string): {
  slug: string | null;
  section: ConsoleSectionSlug;
  projectSlug: string | null;
  projectTab: string | null;
} {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 0) {
    return { slug: null, section: "", projectSlug: null, projectTab: null };
  }

  const first = parts[0] ?? "";
  if ((CONSOLE_SECTION_SLUGS as readonly string[]).includes(first)) {
    const projectSlug = first === "projects" && parts[1] ? parts[1] : null;
    const projectTab = first === "projects" && parts[2] ? parts[2] : null;
    return { slug: null, section: first as ConsoleSectionSlug, projectSlug, projectTab };
  }

  const second = parts[1] ?? "";
  const section = (CONSOLE_SECTION_SLUGS as readonly string[]).includes(second)
    ? (second as ConsoleSectionSlug)
    : "";
  const projectSlug = section === "projects" && parts[2] ? parts[2] : null;
  const projectTab = section === "projects" && parts[3] ? parts[3] : null;

  return { slug: first, section, projectSlug, projectTab };
}

export function buildWorkspacePath(slug: string, section = ""): string {
  const cleanSection = section.replace(/^\/+|\/+$/g, "");
  return cleanSection ? `/${slug}/${cleanSection}` : `/${slug}`;
}

export function buildProjectPath(
  orgSlug: string,
  projectSlug: string,
  tab?: string | null,
): string {
  const cleanTab = tab?.replace(/^\/+|\/+$/g, "") ?? "";
  if (!cleanTab || cleanTab === "overview") {
    return buildWorkspacePath(orgSlug, `projects/${projectSlug}`);
  }
  return buildWorkspacePath(orgSlug, `projects/${projectSlug}/${cleanTab}`);
}
