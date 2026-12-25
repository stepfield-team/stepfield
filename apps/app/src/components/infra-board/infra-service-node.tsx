import type { BoardNode } from "@stepfield/contracts";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { GitBranch, Globe, HardDrive, KeyRound, Loader2 } from "lucide-react";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";

export type InfraFlowNodeData = {
  node: BoardNode;
  selected: boolean;
  onSelect: (id: string) => void;
};

export type InfraFlowNode = Node<InfraFlowNodeData, "infraService">;

function getStatusVisual(node: BoardNode): {
  label: string;
  dotClass: string;
  textClass: string;
  spinning?: boolean;
} {
  if (node.provisionState === "provisioning") {
    return {
      label: "Provisioning…",
      dotClass: "bg-accent",
      textClass: "text-accent-ink",
      spinning: true,
    };
  }
  if (node.provisionState === "draft") {
    return {
      label: "Draft · Ready to deploy",
      dotClass: "bg-status-warn",
      textClass: "text-status-warn",
    };
  }
  if (node.provisionState === "failed" || node.status === "down") {
    return {
      label: node.provisionState === "failed" ? "Deploy failed" : "Offline",
      dotClass: "bg-status-alert",
      textClass: "text-status-alert",
    };
  }
  if (
    node.latestDeploymentStatus === "building" ||
    node.latestDeploymentStatus === "queued"
  ) {
    return {
      label: "Building…",
      dotClass: "bg-status-warn",
      textClass: "text-status-warn",
      spinning: true,
    };
  }
  if (node.status === "degraded") {
    return {
      label: "Degraded",
      dotClass: "bg-status-warn",
      textClass: "text-status-warn",
    };
  }
  return {
    label: "Online",
    dotClass: "bg-status-ok",
    textClass: "text-status-ok",
  };
}

function FooterIcon({ kind }: { kind: BoardNode["kind"] }) {
  switch (kind) {
    case "repo":
      return <GitBranch className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />;
    case "dns":
    case "frontend":
      return <Globe className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />;
    case "database":
    case "cache":
      return <HardDrive className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />;
    default:
      return <KeyRound className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />;
  }
}

export function InfraServiceNode({ data, selected }: NodeProps<InfraFlowNode>) {
  const { node } = data;
  const visual = getStatusVisual(node);
  const isDraft = node.provisionState === "draft";
  const isSelected = selected || data.selected;
  const footerText =
    node.attachedLabel ??
    (node.envVarCount > 0
      ? `${node.envVarCount} env var${node.envVarCount === 1 ? "" : "s"}`
      : node.accountLabel ?? node.provider);

  return (
    <div
      className={`group relative w-64 overflow-hidden rounded-xl border bg-sf-panel text-left transition-[border-color,box-shadow,background-color] duration-150 ${
        isSelected
          ? "border-accent/80 shadow-[0_0_0_1px_color-mix(in_srgb,var(--accent)_35%,transparent),0_14px_30px_-14px_rgba(0,0,0,0.55)]"
          : isDraft
            ? "border-dashed border-sf-line-strong hover:border-foreground/40"
            : "border-sf-line-strong/85 hover:border-foreground/30"
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!size-2 !border !border-sf-line-strong !bg-sf-elevated opacity-0 transition-opacity group-hover:opacity-100"
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!size-2 !border !border-sf-line-strong !bg-sf-elevated opacity-0 transition-opacity group-hover:opacity-100"
      />

      {/* Primary card body (matches Railway's crisp top section) */}
      <div className="px-4 pt-3.5 pb-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandMark
              id={node.provider as BrandMarkId}
              className="size-4.5 shrink-0 text-foreground"
            />
            <span className="truncate text-[14px] font-semibold tracking-[-0.015em] text-foreground">
              {node.label}
            </span>
          </div>
          {isDraft ? (
            <span className="shrink-0 rounded-full bg-status-warn/14 px-2 py-0.5 text-xs font-medium text-status-warn">
              Draft
            </span>
          ) : node.latestCommitSha ? (
            <span className="shrink-0 font-mono text-xs text-muted-foreground">
              {node.latestCommitSha}
            </span>
          ) : null}
        </div>

        <div className="mt-3 flex items-center justify-between gap-2">
          <span className={`inline-flex items-center gap-2 text-xs font-medium ${visual.textClass}`}>
            {visual.spinning ? (
              <Loader2 className="size-3 animate-spin shrink-0" aria-hidden />
            ) : (
              <span className={`size-2 shrink-0 rounded-full ${visual.dotClass}`} />
            )}
            <span>{visual.label}</span>
          </span>
          <span className="truncate font-mono text-xs text-muted-foreground/80">
            {node.kind}
          </span>
        </div>
      </div>

      {/* Attached resource / domain / branch footer strip (matches redis-volume / postgres-volume) */}
      {footerText ? (
        <div className="flex items-center justify-between gap-2 border-t border-sf-line bg-sf-inset/55 px-4 py-2 text-xs text-muted-foreground">
          <span className="inline-flex min-w-0 items-center gap-2">
            <FooterIcon kind={node.kind} />
            <span className="truncate font-mono">{footerText}</span>
          </span>
          {node.envVarCount > 0 ? (
            <span className="shrink-0 font-mono text-xs text-muted-foreground/80">
              {node.envVarCount} env
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
