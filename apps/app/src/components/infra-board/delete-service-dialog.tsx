import type { BoardEdge, BoardNode, ProviderId } from "@stepfield/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  HoldButton,
} from "@stepfield/ui";
import { AlertTriangle, Trash2, Unlink } from "lucide-react";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";

const PROVIDER_LABELS: Partial<Record<ProviderId, string>> = {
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

function resourceNoun(node: BoardNode): string {
  switch (node.kind) {
    case "database":
      return "database";
    case "cache":
      return "cache";
    case "dns":
      return "DNS record";
    case "frontend":
      return node.provider === "vercel" ? "project & deployments" : "web app";
    case "worker":
      return "worker service";
    default:
      return "service & deployments";
  }
}

export function DeleteServiceDialog({
  node,
  edges,
  allNodes,
  open,
  onOpenChange,
  pending,
  canDestroyRemote,
  onConfirmDestroy,
  onFallbackUnlink,
}: {
  node: BoardNode | null;
  edges: BoardEdge[];
  allNodes: BoardNode[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  canDestroyRemote: boolean;
  onConfirmDestroy: (node: BoardNode) => void;
  onFallbackUnlink?: (node: BoardNode) => void;
}) {
  if (!node) return null;

  const isDraft = node.provisionState === "draft";
  const providerLabel = PROVIDER_LABELS[node.provider] ?? node.provider;
  const noun = resourceNoun(node);

  const connectedNames = edges
    .filter((e) => e.source === node.id || e.target === node.id)
    .map((e) => {
      const otherId = e.source === node.id ? e.target : e.source;
      return allNodes.find((n) => n.id === otherId)?.label;
    })
    .filter((name): name is string => Boolean(name));

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-status-alert/35 bg-status-alert/12 text-status-alert">
              <AlertTriangle className="size-3.5" aria-hidden />
            </span>
            <span>
              {isDraft ? `Delete draft "${node.label}"` : `Delete from ${providerLabel}`}
            </span>
          </DialogTitle>
          <DialogDescription className="pt-1">
            {isDraft
              ? "This removes the staged draft node, its saved env vars, and its board wires permanently."
              : `This permanently deletes the live ${noun} inside your ${providerLabel} account and removes it from Stepfield.`}
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 space-y-3">
          {/* Target resource identity card */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-sf-line bg-sf-inset px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <BrandMark
                id={node.provider as BrandMarkId}
                className="size-4.5 shrink-0 text-foreground"
              />
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold text-foreground">
                  {node.label}
                </p>
                <p className="truncate font-mono text-xs text-muted-foreground">
                  {node.accountLabel ? `${providerLabel} · ${node.accountLabel}` : providerLabel}
                  {node.region ? ` · ${node.region}` : ""}
                </p>
              </div>
            </div>
            <span className="shrink-0 rounded-full border border-status-alert/30 bg-status-alert/10 px-2 py-0.5 font-mono text-xs text-status-alert">
              {isDraft ? "draft" : node.kind}
            </span>
          </div>

          {!isDraft ? (
            <div className="rounded-xl border border-status-alert/25 bg-status-alert/6 px-3.5 py-2.5 text-xs/relaxed text-foreground/90">
              <p className="font-medium text-status-alert">
                Irreversible provider deletion
              </p>
              <p className="mt-0.5 text-muted-foreground">
                {node.kind === "database" || node.kind === "cache"
                  ? `All stored data, volumes, and connection credentials on ${providerLabel} will be permanently destroyed.`
                  : `Active deployments, domains, and runtime containers for "${node.label}" on ${providerLabel} will be terminated immediately.`}
              </p>
            </div>
          ) : null}

          {connectedNames.length > 0 ? (
            <p className="text-xs/relaxed text-muted-foreground">
              Connected nodes that will lose this link:{" "}
              <span className="font-mono text-foreground">
                {connectedNames.join(", ")}
              </span>
              .
            </p>
          ) : null}

          {!isDraft && !canDestroyRemote ? (
            <p className="rounded-lg border border-status-warn/30 bg-status-warn/10 px-3 py-2 text-xs text-foreground">
              Remote deletion is not available for {providerLabel} yet. Use{" "}
              <span className="font-medium">Unlink from board</span> below to detach it safely.
            </p>
          ) : null}
        </div>

        <DialogFooter className="mt-5 flex-wrap justify-between gap-2 border-t border-sf-line pt-4">
          <div>
            {!isDraft && onFallbackUnlink ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() => onFallbackUnlink(node)}
              >
                <Unlink className="size-3.5" aria-hidden />
                Unlink only
              </Button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>

            {isDraft || canDestroyRemote ? (
              <HoldButton
                size="sm"
                tone="danger"
                holdTime={isDraft ? 1000 : 1600}
                loading={pending}
                loadingLabel={isDraft ? "Deleting…" : `Deleting on ${providerLabel}…`}
                doneLabel="Deleted"
                onComplete={() => onConfirmDestroy(node)}
              >
                <Trash2 className="size-3.5" aria-hidden />
                <span>
                  {isDraft ? "Hold to delete draft" : `Hold to delete`}
                </span>
              </HoldButton>
            ) : null}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
