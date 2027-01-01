import { memo } from "react";
import type { BoardNode } from "@stepfield/contracts";
import {
  Handle,
  Position,
  useConnection,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import {
  Activity,
  AlertTriangle,
  GitBranch,
  Globe,
  HardDrive,
  Layers,
  Loader2,
  Server,
  Shield,
} from "lucide-react";
import {
  FrameworkMark,
  formatServiceKindLabel,
  resolveFrameworkIconKey,
} from "~/components/framework-marks";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";

export type InfraFlowNodeData = {
  node: BoardNode;
  selected: boolean;
};

export type InfraFlowNode = Node<InfraFlowNodeData, "infraService">;

function getStatusVisual(node: BoardNode): {
  label: string;
  dotClass: string;
  textClass: string;
  pillClass: string;
  spinning?: boolean;
} {
  const code = node.statusCode ?? null;
  if (node.status === "down") {
    const label =
      code === "quota_exceeded"
        ? "Quota limit"
        : code === "budget_exceeded"
          ? "Budget cap"
          : code === "paused" || code === "soft_blocked"
            ? "Paused"
            : code === "suspended"
              ? "Suspended"
              : code === "disabled"
                ? "Disabled"
                : code === "crashed"
                  ? "Crashed"
                  : code === "stopped"
                    ? "Stopped"
                    : code === "verification_failed"
                      ? "Unverified"
                      : node.latestDeploymentStatus === "error"
                        ? "Deploy failed"
                        : "Offline";
    return {
      label,
      dotClass: "bg-status-alert",
      textClass: "text-status-alert",
      pillClass: "border-status-alert/25 bg-status-alert/10",
    };
  }
  if (node.latestDeploymentStatus === "error") {
    return {
      label: "Deploy failed",
      dotClass: "bg-status-alert",
      textClass: "text-status-alert",
      pillClass: "border-status-alert/25 bg-status-alert/10",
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
      pillClass: "border-status-warn/25 bg-status-warn/10",
      spinning: true,
    };
  }
  if (node.status === "degraded") {
    const label =
      code === "near_limit"
        ? "Near limit"
        : code === "paused"
          ? "Paused"
          : "Degraded";
    return {
      label,
      dotClass: "bg-status-warn",
      textClass: "text-status-warn",
      pillClass: "border-status-warn/25 bg-status-warn/10",
    };
  }
  if (node.status === "unknown") {
    return {
      label: "Synced",
      dotClass: "bg-muted-foreground",
      textClass: "text-muted-foreground",
      pillClass: "border-sf-line bg-sf-inset/75",
    };
  }
  return {
    label: "Online",
    dotClass: "bg-status-ok",
    textClass: "text-foreground/85",
    pillClass: "border-sf-line bg-sf-inset/75",
  };
}

function FooterIcon({ kind }: { kind: BoardNode["kind"] }) {
  switch (kind) {
    case "repo":
      return <GitBranch className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />;
    case "fullstack":
    case "db_proxy":
      return <Layers className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />;
    case "proxy":
      return <Shield className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />;
    case "dns":
    case "frontend":
      return <Globe className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />;
    case "database":
    case "cache":
      return <HardDrive className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />;
    case "observability":
      return <Activity className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />;
    default:
      return <Server className="size-3.5 shrink-0 text-muted-foreground/80" aria-hidden />;
  }
}

const SLOT_BASE_CLASS =
  "!z-20 !size-2.5 !rounded-full !border-[1.5px] !border-foreground/50 !bg-sf-panel shadow-xs transition-[opacity,transform,border-color,background-color] duration-150 before:absolute before:-inset-2.5 before:content-[''] hover:!scale-135 hover:!border-accent hover:!bg-accent";

export const InfraServiceNode = memo(function InfraServiceNode({
  data,
  selected,
}: NodeProps<InfraFlowNode>) {
  const { node } = data;
  const visual = getStatusVisual(node);
  const isSelected = selected || data.selected;
  const isConnecting = useConnection((c) => c.inProgress);

  const footerText = node.attachedLabel ?? node.accountLabel ?? node.provider;
  const hasFrameworkIcon = Boolean(resolveFrameworkIconKey(node.framework));
  const kindLabel = formatServiceKindLabel(node.kind);
  const isCompute =
    node.kind === "frontend" ||
    node.kind === "fullstack" ||
    node.kind === "proxy" ||
    node.kind === "api" ||
    node.kind === "worker";
  const repoShort = node.repoFullName
    ? node.repoFullName.includes("/")
      ? node.repoFullName.split("/")[1] ?? node.repoFullName
      : node.repoFullName
    : null;
  const showRepoBadge = Boolean(isCompute && node.repoFullName);

  const slotVisibility = isConnecting
    ? "opacity-100 scale-115 !border-accent/85"
    : isSelected
      ? "opacity-100 scale-100 !border-accent/75"
      : "opacity-0 scale-75 group-hover:opacity-100 group-hover:scale-100 group-hover:!border-foreground/70";

  return (
    <div className="group relative w-64 overflow-visible [contain:layout_style]">
      {/* Clipped service card surface */}
      <div
        className={`sf-node-card relative w-full overflow-hidden rounded-xl border bg-sf-panel text-left transition-[border-color,background-color,box-shadow] duration-150 ${
          isSelected
            ? "border-accent/85 shadow-[0_14px_30px_-14px_rgba(0,0,0,0.58),0_0_0_1px_color-mix(in_srgb,var(--accent)_28%,transparent)]"
            : "border-sf-line-strong/85 shadow-[0_10px_22px_-16px_rgba(0,0,0,0.45)] hover:border-foreground/28"
        }`}
      >
        {/* Subtle top rim highlight (warm ember when selected, crisp faint edge idle) */}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-4 top-0 h-px transition-opacity duration-200 ${
            isSelected
              ? "bg-linear-to-r from-transparent via-accent/70 to-transparent opacity-100"
              : "bg-linear-to-r from-transparent via-foreground/15 to-transparent opacity-60"
          }`}
        />

        <div className="px-3.5 pt-3.5 pb-3">
          <div className="flex items-start gap-2.5">
            <span
              className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border transition-colors duration-150 ${
                isSelected
                  ? "border-accent/35 bg-accent/10 text-foreground"
                  : "border-sf-line bg-sf-inset/80 text-foreground"
              }`}
            >
              <BrandMark
                id={node.provider as BrandMarkId}
                className="size-4 shrink-0"
              />
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[13.5px]/snug font-semibold tracking-[-0.015em] text-foreground">
                  {node.label}
                </span>
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs/none font-medium ${visual.pillClass} ${visual.textClass}`}
                >
                  {visual.spinning ? (
                    <Loader2 className="size-2.5 shrink-0 animate-spin" aria-hidden />
                  ) : (
                    <span className={`size-1.5 shrink-0 rounded-full ${visual.dotClass}`} />
                  )}
                  <span>{visual.label}</span>
                </span>
              </div>

              <div className="mt-1 flex items-center justify-between gap-2">
                <span
                  title={
                    node.frameworkLabel
                      ? `${node.frameworkLabel} · ${kindLabel}`
                      : kindLabel
                  }
                  className="inline-flex min-w-0 items-center gap-1.5 truncate font-mono text-xs text-muted-foreground"
                >
                  {hasFrameworkIcon ? (
                    <FrameworkMark
                      framework={node.framework}
                      className="size-3 shrink-0 text-foreground/80"
                    />
                  ) : null}
                  <span className="truncate">{kindLabel}</span>
                </span>

                {node.latestCommitSha ? (
                  <span className="shrink-0 font-mono text-xs text-muted-foreground/85">
                    {node.latestCommitSha}
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          {showRepoBadge ? (
            <div
              title={
                node.rootDirectory && node.rootDirectory !== "."
                  ? `${node.repoFullName} (${node.rootDirectory})`
                  : (node.repoFullName ?? undefined)
              }
              className="mt-2.5 flex items-center gap-1.5 truncate rounded-md border border-sf-line bg-sf-inset/60 px-2 py-1 text-xs text-muted-foreground"
            >
              <BrandMark id="github" className="size-3 shrink-0 text-foreground/75" />
              <span className="truncate font-mono text-foreground/85">{repoShort}</span>
              {node.rootDirectory && node.rootDirectory !== "." ? (
                <>
                  <span className="shrink-0 text-muted-foreground/60" aria-hidden>
                    /
                  </span>
                  <span className="truncate font-mono text-muted-foreground">
                    {node.rootDirectory}
                  </span>
                </>
              ) : null}
            </div>
          ) : null}

          {node.statusReason && (node.status === "down" || node.status === "degraded") ? (
            <div
              title={node.statusReason}
              className={`mt-2 flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs ${
                node.status === "down"
                  ? "border-status-alert/30 bg-status-alert/10 text-status-alert"
                  : "border-status-warn/30 bg-status-warn/10 text-status-warn"
              }`}
            >
              <AlertTriangle className="size-3 shrink-0" aria-hidden />
              <span className="truncate">{node.statusReason}</span>
            </div>
          ) : null}
        </div>

        {footerText ? (
          <div className="flex items-center justify-between gap-2 border-t border-sf-line bg-sf-inset/55 px-3.5 py-2 text-xs text-muted-foreground">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <FooterIcon kind={node.kind} />
              <span className="truncate font-mono">{footerText}</span>
            </span>
            {node.region ? (
              <span className="shrink-0 font-mono text-xs text-muted-foreground/80">
                {node.region}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Side-agnostic magnetic handles rendered above card surface so dots are 100% whole */}
      <Handle
        id="left"
        type="source"
        position={Position.Left}
        className={`${SLOT_BASE_CLASS} ${slotVisibility}`}
      />
      <Handle
        id="right"
        type="source"
        position={Position.Right}
        className={`${SLOT_BASE_CLASS} ${slotVisibility}`}
      />
      <Handle
        id="top"
        type="source"
        position={Position.Top}
        className={`${SLOT_BASE_CLASS} ${slotVisibility}`}
      />
      <Handle
        id="bottom"
        type="source"
        position={Position.Bottom}
        className={`${SLOT_BASE_CLASS} ${slotVisibility}`}
      />
    </div>
  );
});
