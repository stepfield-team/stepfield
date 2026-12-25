import type { BoardEdge, BoardNode } from "@stepfield/contracts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@stepfield/ui";
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  SlidersHorizontal,
  Tag,
  Unlink,
} from "lucide-react";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";

type EdgeKind = BoardEdge["edgeKind"];

const EDGE_KIND_OPTIONS: ReadonlyArray<{ id: EdgeKind; label: string; hint: string }> = [
  { id: "connects", label: "Connects", hint: "Runtime service link" },
  { id: "deploys", label: "Deploys", hint: "Source to deploy target" },
  { id: "dns_route", label: "DNS Route", hint: "Domain routing path" },
  { id: "observes", label: "Observes", hint: "Telemetry / monitoring" },
];

export function EdgeQuickMenu({
  edge,
  sourceNode,
  targetNode,
  position,
  labelVisible,
  onOpenChange,
  onChangeKind,
  onReverse,
  onToggleLabel,
  onInspectNode,
  onBreakEdge,
}: {
  edge: BoardEdge | null;
  sourceNode: BoardNode | null;
  targetNode: BoardNode | null;
  position: { x: number; y: number } | null;
  labelVisible: boolean;
  onOpenChange: (open: boolean) => void;
  onChangeKind: (edge: BoardEdge, nextKind: EdgeKind) => void;
  onReverse: (edge: BoardEdge) => void;
  onToggleLabel: (edgeId: string) => void;
  onInspectNode: (nodeId: string) => void;
  onBreakEdge: (edge: BoardEdge) => void;
}) {
  const open = Boolean(edge && position);
  if (!edge || !position) return null;

  const isImplicit = edge.id.startsWith("implicit-");
  const currentKindLabel =
    EDGE_KIND_OPTIONS.find((opt) => opt.id === edge.edgeKind)?.label ?? edge.edgeKind;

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
        <div className="mb-1 rounded-xl bg-sf-inset/75 px-2.5 py-2">
          <div className="flex items-center gap-1.5 text-[13px]/tight font-semibold text-foreground">
            {sourceNode ? (
              <BrandMark
                id={sourceNode.provider as BrandMarkId}
                className="size-3.5 shrink-0 text-foreground"
              />
            ) : null}
            <span className="truncate">{sourceNode?.label ?? "Source"}</span>
            <ArrowRight className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            {targetNode ? (
              <BrandMark
                id={targetNode.provider as BrandMarkId}
                className="size-3.5 shrink-0 text-foreground"
              />
            ) : null}
            <span className="truncate">{targetNode?.label ?? "Target"}</span>
          </div>
          <p className="mt-1 truncate font-mono text-xs/tight text-muted-foreground">
            {currentKindLabel}
            {isImplicit ? " · auto-linked from repo" : " · custom link"}
          </p>
        </div>

        {!isImplicit ? (
          <>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Tag className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span>Relationship type</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-52">
                {EDGE_KIND_OPTIONS.map((opt) => {
                  const active = edge.edgeKind === opt.id;
                  return (
                    <DropdownMenuItem
                      key={opt.id}
                      onSelect={() => onChangeKind(edge, opt.id)}
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[13px] font-medium">{opt.label}</span>
                        <span className="truncate text-xs text-muted-foreground">{opt.hint}</span>
                      </span>
                      {active ? (
                        <Check className="size-3.5 shrink-0 text-accent" aria-hidden />
                      ) : null}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuSubContent>
            </DropdownMenuSub>

            <DropdownMenuItem onSelect={() => onReverse(edge)}>
              <ArrowLeftRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span>Reverse direction</span>
            </DropdownMenuItem>
          </>
        ) : null}

        <DropdownMenuItem onSelect={() => onToggleLabel(edge.id)}>
          {labelVisible ? (
            <EyeOff className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          ) : (
            <Eye className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span>{labelVisible ? "Hide label on line" : "Show label on line"}</span>
        </DropdownMenuItem>

        {sourceNode || targetNode ? <DropdownMenuSeparator /> : null}

        {sourceNode ? (
          <DropdownMenuItem onSelect={() => onInspectNode(sourceNode.id)}>
            <SlidersHorizontal className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate">Inspect {sourceNode.label}</span>
          </DropdownMenuItem>
        ) : null}

        {targetNode ? (
          <DropdownMenuItem onSelect={() => onInspectNode(targetNode.id)}>
            <SlidersHorizontal className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate">Inspect {targetNode.label}</span>
          </DropdownMenuItem>
        ) : null}

        <DropdownMenuSeparator />

        <DropdownMenuItem
          disabled={isImplicit}
          onSelect={() => onBreakEdge(edge)}
          className="text-status-alert focus:text-status-alert"
        >
          <Unlink className="size-3.5 shrink-0" aria-hidden />
          <span>{isImplicit ? "Auto repo link (fixed)" : "Break connection"}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
