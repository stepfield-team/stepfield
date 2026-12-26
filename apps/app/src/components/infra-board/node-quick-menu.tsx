import type {
  BoardEdge,
  BoardNode,
  DetectedRepoAppItem,
  ProviderId,
} from "@stepfield/contracts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@stepfield/ui";
import {
  Cable,
  Check,
  Copy,
  ExternalLink,
  FolderTree,
  Plus,
  ScrollText,
  Settings2,
  SlidersHorizontal,
  Unlink,
} from "lucide-react";
import {
  FrameworkMark,
  formatServiceKindLabel,
} from "~/components/framework-marks";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";

export type InspectorInitialTab = "deployments" | "logs" | "details";

const PROVIDER_NAMES: Partial<Record<ProviderId, string>> = {
  github: "GitHub",
  vercel: "Vercel",
  render: "Render",
  railway: "Railway",
  fly: "Fly.io",
  netlify: "Netlify",
  coolify: "Coolify",
  neon: "Neon",
  supabase: "Supabase",
  upstash: "Upstash",
  cloudflare_dns: "Cloudflare DNS",
  sentry: "Sentry",
  better_stack: "Better Stack",
  posthog: "PostHog",
  google_analytics: "Google Analytics",
  resend: "Resend",
  inngest: "Inngest",
  trigger_dev: "Trigger.dev",
};

function isComputeKind(kind: BoardNode["kind"]): boolean {
  return (
    kind === "frontend" ||
    kind === "fullstack" ||
    kind === "api" ||
    kind === "worker" ||
    kind === "queue"
  );
}

function getLinkableNeighbors(
  node: BoardNode,
  allNodes: BoardNode[],
  edges: BoardEdge[],
): BoardNode[] {
  const existingPairs = new Set<string>();
  for (const e of edges) {
    existingPairs.add(`${e.source}:${e.target}`);
    existingPairs.add(`${e.target}:${e.source}`);
  }
  return allNodes.filter((other) => {
    if (other.id === node.id) return false;
    if (existingPairs.has(`${node.id}:${other.id}`)) return false;
    return true;
  });
}

function statusDotClass(node: BoardNode): string {
  if (node.latestDeploymentStatus === "error" || node.status === "down") {
    return "bg-status-alert";
  }
  if (
    node.latestDeploymentStatus === "building" ||
    node.latestDeploymentStatus === "queued" ||
    node.status === "degraded"
  ) {
    return "bg-status-warn";
  }
  return "bg-status-ok";
}

export function NodeQuickMenu({
  node,
  position,
  allNodes,
  edges,
  detectedApps = [],
  onOpenChange,
  onInspect,
  onCopyUrl,
  onConnect,
  onChangeMapping,
  onOpenMapServices,
  onUnlink,
}: {
  node: BoardNode | null;
  position: { x: number; y: number } | null;
  allNodes: BoardNode[];
  edges: BoardEdge[];
  detectedApps?: DetectedRepoAppItem[];
  onOpenChange: (open: boolean) => void;
  onInspect: (node: BoardNode, tab: InspectorInitialTab) => void;
  onCopyUrl: (url: string, label: string) => void;
  onConnect: (sourceId: string, targetId: string) => void;
  onChangeMapping?: (node: BoardNode, appId: string | null) => void;
  onOpenMapServices: () => void;
  onUnlink: (node: BoardNode) => void;
}) {
  const open = Boolean(node && position);
  if (!node || !position) return null;

  const providerLabel = PROVIDER_NAMES[node.provider] ?? node.provider;
  const compute = isComputeKind(node.kind);
  const linkCandidates = getLinkableNeighbors(node, allNodes, edges);
  const currentMappedApp =
    detectedApps.find(
      (a) => a.mappedServiceId === node.id || (node.mappedAppId && a.id === node.mappedAppId),
    ) ?? null;

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden="true"
          className="pointer-events-none fixed size-1"
          style={{ left: position.x, top: position.y }}
        />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" side="right" sideOffset={8} className="w-64">
        <div className="mb-1 flex items-center justify-between gap-2.5 rounded-xl bg-sf-inset/75 px-2.5 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <BrandMark
              id={node.provider as BrandMarkId}
              className="size-4 shrink-0 text-foreground"
            />
            <div className="min-w-0">
              <p className="truncate text-[13px]/tight font-semibold text-foreground">
                {node.label}
              </p>
              <p className="mt-0.5 truncate font-mono text-xs/tight text-muted-foreground">
                {providerLabel} ·{" "}
                {node.frameworkLabel
                  ? `${node.frameworkLabel} (${formatServiceKindLabel(node.kind)})`
                  : formatServiceKindLabel(node.kind)}
              </p>
            </div>
          </div>
          <span
            className={`size-2 shrink-0 rounded-full ${statusDotClass(node)}`}
            aria-hidden="true"
          />
        </div>

        {node.kind === "repo" ? (
          <DropdownMenuItem onSelect={onOpenMapServices}>
            <Plus className="size-3.5 shrink-0 text-accent" aria-hidden />
            <span>Map live services</span>
          </DropdownMenuItem>
        ) : null}

        {node.url ? (
          <>
            <DropdownMenuItem
              onSelect={() => {
                window.open(node.url!, "_blank", "noopener,noreferrer");
              }}
            >
              <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span>
                {node.kind === "repo"
                  ? "Open on GitHub"
                  : node.kind === "database" || node.kind === "cache"
                    ? `Open in ${providerLabel}`
                    : node.kind === "dns"
                      ? "Open hostname"
                      : "Open live URL"}
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onCopyUrl(node.url!, node.label)}>
              <Copy className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span>{node.kind === "dns" ? "Copy hostname URL" : "Copy URL"}</span>
            </DropdownMenuItem>
          </>
        ) : null}

        <DropdownMenuSeparator />

        <DropdownMenuItem onSelect={() => onInspect(node, "logs")}>
          <ScrollText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span>Stream live logs</span>
        </DropdownMenuItem>

        <DropdownMenuItem onSelect={() => onInspect(node, "deployments")}>
          <SlidersHorizontal className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span>{compute ? "Inspect deploys" : "Inspect activity"}</span>
        </DropdownMenuItem>

        <DropdownMenuItem onSelect={() => onInspect(node, "details")}>
          <Settings2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span>Service details</span>
        </DropdownMenuItem>

        {compute && detectedApps.length > 0 && onChangeMapping ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <FolderTree className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="truncate">Project tree</span>
                <span className="ml-auto max-w-22 truncate font-mono text-xs text-muted-foreground">
                  {currentMappedApp
                    ? currentMappedApp.rootDirectory === "."
                      ? "root"
                      : currentMappedApp.rootDirectory
                    : "Unmapped"}
                </span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-64">
                {detectedApps.map((app) => {
                  const isCurrent = currentMappedApp?.id === app.id;
                  const pathLabel =
                    app.rootDirectory === "." ? `${app.name} (root)` : app.rootDirectory;
                  return (
                    <DropdownMenuItem
                      key={app.id}
                      onSelect={() => onChangeMapping(node, app.id)}
                    >
                      <FrameworkMark framework={app.framework} className="size-3.5 shrink-0" />
                      <span className="min-w-0 flex-1 truncate font-mono text-xs">
                        {pathLabel}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {formatServiceKindLabel(app.kind)}
                      </span>
                      {isCurrent ? (
                        <Check className="size-3.5 shrink-0 text-accent" aria-hidden />
                      ) : null}
                    </DropdownMenuItem>
                  );
                })}
                {currentMappedApp ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => onChangeMapping(node, null)}>
                      <Unlink className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span>Clear tree mapping</span>
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        ) : null}

        {linkCandidates.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Cable className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span>Connect on map</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-56">
                {linkCandidates.map((partner) => (
                  <DropdownMenuItem
                    key={partner.id}
                    onSelect={() => onConnect(node.id, partner.id)}
                  >
                    <BrandMark
                      id={partner.provider as BrandMarkId}
                      className="size-3.5 shrink-0"
                    />
                    <span className="truncate">{partner.label}</span>
                    <DropdownMenuShortcut>{partner.kind}</DropdownMenuShortcut>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        ) : null}

        {node.kind !== "repo" ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onUnlink(node)}>
              <Unlink className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span>Unlink from board</span>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
