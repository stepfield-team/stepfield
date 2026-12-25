import type { BoardEdge, BoardNode, ProviderId } from "@stepfield/contracts";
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
  Copy,
  ExternalLink,
  KeyRound,
  Plus,
  Rocket,
  ScrollText,
  Settings2,
  SlidersHorizontal,
  Trash2,
  Unlink,
} from "lucide-react";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";

export type InspectorInitialTab = "deployments" | "variables" | "logs" | "settings";

const PROVIDER_NAMES: Partial<Record<ProviderId, string>> = {
  github: "GitHub",
  vercel: "Vercel",
  render: "Render",
  railway: "Railway",
  fly: "Fly.io",
  netlify: "Netlify",
  neon: "Neon",
  supabase: "Supabase",
  upstash: "Upstash",
  cloudflare_dns: "Cloudflare DNS",
};

const DEPLOYABLE_PROVIDERS = new Set<string>([
  "vercel",
  "render",
  "railway",
  "neon",
  "supabase",
  "upstash",
  "cloudflare_dns",
]);

function isComputeKind(kind: BoardNode["kind"]): boolean {
  return (
    kind === "frontend" ||
    kind === "api" ||
    kind === "worker" ||
    kind === "queue"
  );
}

function getWireCandidates(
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
    if (other.kind === "repo" || other.kind === "observability") return false;
    if (existingPairs.has(`${node.id}:${other.id}`)) return false;

    if (node.kind === "database" || node.kind === "cache") {
      return isComputeKind(other.kind);
    }
    if (isComputeKind(node.kind)) {
      if (other.kind === "database" || other.kind === "cache" || other.kind === "dns") {
        return true;
      }
      if (node.kind === "frontend" && other.kind === "api") return true;
      if (node.kind === "api" && other.kind === "frontend") return true;
    }
    if (node.kind === "dns") {
      return other.kind === "frontend" || other.kind === "api";
    }
    return false;
  });
}

function statusDotClass(node: BoardNode): string {
  if (node.provisionState === "draft") return "bg-status-warn";
  if (
    node.provisionState === "failed" ||
    node.latestDeploymentStatus === "error" ||
    node.status === "down"
  ) {
    return "bg-status-alert";
  }
  if (
    node.provisionState === "provisioning" ||
    node.latestDeploymentStatus === "building" ||
    node.latestDeploymentStatus === "queued"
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
  canDestroyRemote,
  onOpenChange,
  onInspect,
  onDeploy,
  onCopyUrl,
  onConnect,
  onOpenAddService,
  onUnlink,
  onRequestDelete,
}: {
  node: BoardNode | null;
  position: { x: number; y: number } | null;
  allNodes: BoardNode[];
  edges: BoardEdge[];
  canDestroyRemote: boolean;
  onOpenChange: (open: boolean) => void;
  onInspect: (node: BoardNode, tab: InspectorInitialTab) => void;
  onDeploy: (node: BoardNode) => void;
  onCopyUrl: (url: string, label: string) => void;
  onConnect: (sourceId: string, targetId: string) => void;
  onOpenAddService: () => void;
  onUnlink: (node: BoardNode) => void;
  onRequestDelete: (node: BoardNode) => void;
}) {
  const open = Boolean(node && position);
  if (!node || !position) return null;

  const providerLabel = PROVIDER_NAMES[node.provider] ?? node.provider;
  const isDraft = node.provisionState === "draft";
  const isFailed =
    node.provisionState === "failed" ||
    node.latestDeploymentStatus === "error" ||
    node.status === "down";
  const compute = isComputeKind(node.kind);
  const canDeploy =
    node.kind !== "repo" &&
    node.kind !== "observability" &&
    DEPLOYABLE_PROVIDERS.has(node.provider);
  const wireCandidates = getWireCandidates(node, allNodes, edges);

  const deployActionLabel =
    node.kind === "dns"
      ? isDraft
        ? "Create DNS record"
        : "Sync DNS record"
      : node.kind === "database" || node.kind === "cache"
        ? isDraft
          ? `Provision on ${providerLabel}`
          : isFailed
            ? "Retry provision"
            : "Sync resource"
        : isDraft
          ? `Deploy to ${providerLabel}`
          : isFailed
            ? "Retry deploy"
            : "Redeploy";

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      {/* Virtual cursor-anchored trigger for accurate viewport collision handling */}
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden="true"
          className="pointer-events-none fixed size-1"
          style={{ left: position.x, top: position.y }}
        />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" side="right" sideOffset={8} className="w-64">
        {/* Compact Node Identity Header */}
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
                {providerLabel} · {node.kind}
              </p>
            </div>
          </div>
          <span
            className={`size-2 shrink-0 rounded-full ${statusDotClass(node)}`}
            aria-hidden="true"
          />
        </div>

        {/* Type-specific primary actions */}
        {canDeploy ? (
          <DropdownMenuItem onSelect={() => onDeploy(node)}>
            <Rocket className="size-3.5 shrink-0 text-accent" aria-hidden />
            <span>{deployActionLabel}</span>
          </DropdownMenuItem>
        ) : null}

        {node.kind === "repo" ? (
          <DropdownMenuItem onSelect={onOpenAddService}>
            <Plus className="size-3.5 shrink-0 text-accent" aria-hidden />
            <span>Deploy a service from repo</span>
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
              <span>
                {node.kind === "dns" ? "Copy hostname URL" : "Copy URL"}
              </span>
            </DropdownMenuItem>
          </>
        ) : null}

        <DropdownMenuSeparator />

        {/* Fast inspector jumps tailored by node type */}
        {compute ? (
          <>
            <DropdownMenuItem onSelect={() => onInspect(node, "logs")}>
              <ScrollText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span>Stream live logs</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onInspect(node, "variables")}>
              <KeyRound className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span>Variables &amp; secrets</span>
              {node.envVarCount > 0 ? (
                <DropdownMenuShortcut>{node.envVarCount}</DropdownMenuShortcut>
              ) : null}
            </DropdownMenuItem>
          </>
        ) : null}

        <DropdownMenuItem onSelect={() => onInspect(node, "deployments")}>
          <SlidersHorizontal className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span>
            {compute ? "Inspect deploys" : "Inspect resource"}
          </span>
        </DropdownMenuItem>

        <DropdownMenuItem onSelect={() => onInspect(node, "settings")}>
          <Settings2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span>Service settings</span>
        </DropdownMenuItem>

        {/* Smart Auto-Wire Submenu */}
        {wireCandidates.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Cable className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span>
                  {node.kind === "database" || node.kind === "cache"
                    ? "Auto-wire to service"
                    : "Connect service"}
                </span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-56">
                {wireCandidates.map((partner) => (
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

        {/* Unlink & Permanent Provider Deletion */}
        {node.kind !== "repo" ? (
          <>
            <DropdownMenuSeparator />
            {!isDraft ? (
              <DropdownMenuItem onSelect={() => onUnlink(node)}>
                <Unlink className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span>Unlink from board</span>
              </DropdownMenuItem>
            ) : null}

            {isDraft || canDestroyRemote ? (
              <DropdownMenuItem
                variant="danger"
                onSelect={() => onRequestDelete(node)}
              >
                <Trash2 className="size-3.5 shrink-0" aria-hidden />
                <span>
                  {isDraft ? "Delete draft…" : `Delete from ${providerLabel}…`}
                </span>
              </DropdownMenuItem>
            ) : null}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
