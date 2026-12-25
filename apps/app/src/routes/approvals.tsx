import { Button, toast } from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import Check from "reicon-react/icons/Check";
import Search from "reicon-react/icons/Search";
import X from "reicon-react/icons/X";
import { CardListSkeleton } from "~/components/section-skeletons";
import {
  EmptyState,
  StatusPill,
  formatRelative,
} from "~/components/ui";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";

export const Route = createFileRoute("/approvals")({
  component: ApprovalsPage,
});

type ApprovalFilter = "all" | "pending" | "executed" | "rejected";

export function ApprovalsPage() {
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<ApprovalFilter>("all");

  const approvals = useQuery({
    queryKey: ["approvals", orgId],
    queryFn: () => api.listApprovals(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const decide = useMutation({
    mutationFn: (args: { id: string; decision: "approve" | "reject" }) =>
      api.decideApproval(args.id, { decision: args.decision }, orgId),
    onSuccess: (res) => {
      const title =
        res.approval.status === "rejected" ? "Proposal rejected" : "Approval executed";
      const description = res.execution
        ? res.execution.summary
        : `Approval marked ${res.approval.status}.`;
      toast.success(title, { description });
      void queryClient.invalidateQueries({ queryKey: ["approvals"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
      void queryClient.invalidateQueries({ queryKey: ["audit"] });
    },
    onError: (err) => {
      toast.error("Could not process approval", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const allItems = approvals.data?.items ?? [];
  const q = searchQuery.trim().toLowerCase();
  const searchMatched = useMemo(() => {
    if (!q) return allItems;
    return allItems.filter(
      (a) =>
        a.action.toLowerCase().includes(q) ||
        a.targetSummary.toLowerCase().includes(q) ||
        a.requestedByActorType.toLowerCase().includes(q),
    );
  }, [allItems, q]);

  const counts = useMemo(
    () => ({
      all: searchMatched.length,
      pending: searchMatched.filter((a) => a.status === "pending").length,
      executed: searchMatched.filter((a) => a.status === "executed").length,
      rejected: searchMatched.filter((a) => a.status === "rejected").length,
    }),
    [searchMatched],
  );

  const visibleItems = useMemo(() => {
    if (statusFilter === "all") return searchMatched;
    return searchMatched.filter((a) => a.status === statusFilter);
  }, [searchMatched, statusFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
          Approval Queue
        </h1>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-64">
          <Search
            size={14}
            weight="Outline"
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search approvals"
            aria-label="Search approvals"
            className="h-8 w-full rounded-lg border border-sf-line bg-sf-control pr-3 pl-8 text-xs text-foreground placeholder:text-muted-foreground/80 transition-colors focus:border-sf-line-strong focus:bg-sf-panel focus:outline-none"
          />
        </div>

        <div
          role="group"
          aria-label="Filter approvals by status"
          className="flex flex-wrap items-center gap-1.5"
        >
          {(
            [
              { id: "all" as const, label: "All", count: counts.all },
              { id: "pending" as const, label: "Pending", count: counts.pending },
              { id: "executed" as const, label: "Executed", count: counts.executed },
              { id: "rejected" as const, label: "Rejected", count: counts.rejected },
            ] as const
          ).map((pill) => {
            const active = statusFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(pill.id)}
                className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? "bg-foreground text-background"
                    : "border border-sf-line bg-transparent text-muted-foreground hover:border-sf-line-strong hover:text-foreground"
                }`}
              >
                <span>{pill.label}</span>
                <span
                  className={`font-mono tabular-nums ${
                    active ? "text-background/75" : "text-muted-foreground/80"
                  }`}
                >
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <p className="max-w-[78ch] text-[13px]/relaxed text-muted-foreground">
        Human-in-the-loop gate for every mutating action proposed by AI coding agents or
        teammates.
      </p>

      {approvals.isLoading ? (
        <CardListSkeleton rows={4} withPayload />
      ) : visibleItems.length === 0 ? (
        <EmptyState
          title="Queue is empty"
          description={
            allItems.length === 0
              ? "When Claude Code, Codex, Cursor, or a teammate proposes a rollback or env change, it pauses here for named human sign-off."
              : "Try clearing your search or status filter."
          }
        />
      ) : (
        <div className="divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
          {visibleItems.map((item) => (
            <div key={item.id} className="space-y-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill status={item.status} />
                    <span className="font-mono text-xs text-accent-ink">{item.action}</span>
                    <span className="text-xs text-muted-foreground">
                      by {item.requestedByActorType} · {formatRelative(item.createdAt)}
                    </span>
                  </div>
                  <h2 className="mt-1.5 text-[13px] font-medium text-foreground">
                    {item.targetSummary}
                  </h2>
                </div>

                {item.status === "pending" ? (
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={decide.isPending}
                      onClick={() => decide.mutate({ id: item.id, decision: "reject" })}
                    >
                      <X size={14} aria-hidden />
                      Reject
                    </Button>
                    <Button
                      variant="accent"
                      size="xs"
                      disabled={decide.isPending}
                      onClick={() => decide.mutate({ id: item.id, decision: "approve" })}
                    >
                      <Check size={14} aria-hidden />
                      Approve & execute
                    </Button>
                  </div>
                ) : null}
              </div>

              <pre className="overflow-x-auto rounded-lg border border-sf-line bg-sf-inset p-3 font-mono text-xs text-muted-foreground">
                {JSON.stringify(item.payload, null, 2)}
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
