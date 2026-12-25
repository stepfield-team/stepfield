import type { BoardNode, Deployment } from "@stepfield/contracts";
import {
  Badge,
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ExternalLink,
  KeyRound,
  Plus,
  Rocket,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { StatusPill, formatRelative } from "~/components/ui";
import { api } from "~/lib/api";

type DrawerTab = "deployments" | "variables" | "logs" | "settings";

export function ServiceInspectorDrawer({
  orgId,
  projectId,
  node,
  allNodes,
  projectDeployments,
  onClose,
  onNotice,
}: {
  orgId: string;
  projectId: string;
  node: BoardNode;
  allNodes: BoardNode[];
  projectDeployments: Deployment[];
  onClose: () => void;
  onNotice: (notice: { kind: "ok" | "error"; text: string }) => void;
}) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<DrawerTab>("deployments");
  const [envKey, setEnvKey] = useState("");
  const [envSourceType, setEnvSourceType] = useState<"literal" | "service_output">("literal");
  const [envValue, setEnvValue] = useState("");
  const [refServiceId, setRefServiceId] = useState("");
  const [refOutputKey, setRefOutputKey] = useState("DATABASE_URL");

  const envQuery = useQuery({
    queryKey: ["service-env", orgId, projectId, node.id],
    queryFn: () => api.listServiceEnvVars(projectId, node.id, orgId),
    enabled: Boolean(orgId && projectId && node.id && tab === "variables"),
  });

  const logsQuery = useQuery({
    queryKey: ["logs", orgId, projectId],
    queryFn: () => api.listLogs(orgId, projectId),
    enabled: Boolean(orgId && projectId && tab === "logs"),
  });

  const serviceDeps = projectDeployments.filter((d) => d.serviceId === node.id);
  const serviceLogs = (logsQuery.data?.items ?? []).filter(
    (l) =>
      l.provider === node.provider ||
      l.serviceName.toLowerCase().includes(node.label.toLowerCase()),
  );

  const deployServiceMutation = useMutation({
    mutationFn: () => api.deploySingleService(projectId, node.id, orgId),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
      void queryClient.invalidateQueries({ queryKey: ["deployments", orgId] });
      onNotice({ kind: res.ok ? "ok" : "error", text: res.summary });
    },
    onError: (err) => {
      onNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not deploy service.",
      });
    },
  });

  const removeMutation = useMutation({
    mutationFn: () => api.removeBoardService(projectId, node.id, orgId),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
      void queryClient.invalidateQueries({ queryKey: ["services", orgId] });
      onNotice({
        kind: "ok",
        text: res.deleted
          ? `Removed draft "${node.label}" from the Infra Board.`
          : `Unlinked "${node.label}" from this project (your cloud service remains untouched).`,
      });
      onClose();
    },
  });

  const upsertEnvMutation = useMutation({
    mutationFn: () =>
      api.upsertServiceEnvVar(
        projectId,
        node.id,
        {
          key: envKey.trim().toUpperCase(),
          sourceType: envSourceType,
          value: envSourceType === "literal" ? envValue : undefined,
          sourceServiceId: envSourceType === "service_output" ? refServiceId || null : null,
          sourceOutputKey: envSourceType === "service_output" ? refOutputKey.trim() : null,
          isSecret: true,
        },
        orgId,
      ),
    onSuccess: () => {
      setEnvKey("");
      setEnvValue("");
      void queryClient.invalidateQueries({ queryKey: ["service-env", orgId, projectId, node.id] });
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
      onNotice({ kind: "ok", text: "Saved encrypted env var binding." });
    },
    onError: (err) => {
      onNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not save env var.",
      });
    },
  });

  const deleteEnvMutation = useMutation({
    mutationFn: (key: string) => api.deleteServiceEnvVar(projectId, node.id, key, orgId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["service-env", orgId, projectId, node.id] });
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
    },
  });

  const proposeRollback = useMutation({
    mutationFn: (dep: Deployment) =>
      api.createApproval(
        {
          projectId,
          action: "deployment:rollback",
          targetSummary: `Rollback ${node.label} (${dep.provider}) to ${dep.externalDeploymentId}`,
          payload: {
            provider: dep.provider,
            projectId: String(dep.metadata.projectName ?? node.label),
            serviceId: node.id,
            targetDeploymentId: dep.externalDeploymentId,
          },
          expiresInMinutes: 60,
        },
        orgId,
      ),
    onSuccess: (created) => {
      onNotice({
        kind: "ok",
        text: `Queued rollback ${created.id.slice(0, 8)} for sign-off in Approvals.`,
      });
    },
  });

  function onAddEnv(e: FormEvent) {
    e.preventDefault();
    if (!envKey.trim()) return;
    upsertEnvMutation.mutate();
  }

  const otherNodes = allNodes.filter((n) => n.id !== node.id && n.kind !== "repo");
  const canDeployThis =
    node.kind !== "repo" &&
    node.kind !== "observability" &&
    ["vercel", "render", "railway", "neon", "supabase", "upstash", "cloudflare_dns"].includes(
      node.provider,
    );

  return (
    <aside
      aria-label={`Inspect ${node.label}`}
      className="flex h-full w-full flex-col border-l border-sf-line bg-sf-panel sm:w-96"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-sf-line px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <BrandMark
              id={node.provider as BrandMarkId}
              className="size-4.5 shrink-0 text-foreground"
            />
            <h2 className="truncate text-[15px] font-semibold tracking-[-0.015em] text-foreground">
              {node.label}
            </h2>
          </div>
          <p className="mt-1 truncate text-xs text-muted-foreground">
            {node.accountLabel ? `Runs in ${node.accountLabel}` : node.provider} · {node.kind}
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>

      {/* Primary actions strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sf-line bg-sf-inset/50 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <StatusPill
            status={node.provisionState === "draft" ? "pending" : node.status}
            label={
              node.provisionState === "draft"
                ? "Draft"
                : node.provisionState === "provisioning"
                  ? "Provisioning"
                  : undefined
            }
          />
          {node.url ? (
            <a
              href={node.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              Open
              <ExternalLink className="size-3" aria-hidden />
            </a>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          {canDeployThis ? (
            <Button
              variant="accent"
              size="xs"
              disabled={deployServiceMutation.isPending}
              onClick={() => deployServiceMutation.mutate()}
            >
              <Rocket className="size-3" aria-hidden />
              {deployServiceMutation.isPending
                ? "Deploying…"
                : node.provisionState === "draft"
                  ? "Deploy"
                  : "Redeploy"}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Drawer tabs */}
      <div
        role="tablist"
        aria-label="Service inspector sections"
        className="grid grid-cols-4 border-b border-sf-line px-2 pt-1"
      >
        {(
          [
            { id: "deployments" as const, label: "Deploys" },
            { id: "variables" as const, label: "Variables" },
            { id: "logs" as const, label: "Logs" },
            { id: "settings" as const, label: "Settings" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`cursor-pointer border-b-2 py-2 text-xs font-medium transition-colors ${
              tab === t.id
                ? "border-accent text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Scrollable body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === "deployments" ? (
          serviceDeps.length === 0 ? (
            <p className="rounded-xl border border-dashed border-sf-line p-4 text-center text-xs text-muted-foreground">
              {node.provisionState === "draft"
                ? "Click Deploy above (or Deploy stack) to provision this resource in your account."
                : "No deployments tracked for this service yet."}
            </p>
          ) : (
            <ul className="space-y-2">
              {serviceDeps.slice(0, 12).map((dep) => (
                <li
                  key={dep.id}
                  className="rounded-xl border border-sf-line bg-sf-inset/60 p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <StatusPill status={dep.status} />
                    <span className="font-mono text-muted-foreground tabular-nums">
                      {formatRelative(dep.startedAt)}
                    </span>
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-foreground">
                    {dep.commitMessage ?? dep.externalDeploymentId}
                  </p>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <Badge variant="neutral" size="sm">
                      {dep.origin === "stepfield" ? "Stepfield" : "GitHub repo"}
                    </Badge>
                    {dep.status === "ready" &&
                    (dep.provider === "vercel" ||
                      dep.provider === "render" ||
                      dep.provider === "railway") ? (
                      <Button
                        variant="secondary"
                        size="xs"
                        disabled={proposeRollback.isPending}
                        onClick={() => proposeRollback.mutate(dep)}
                      >
                        <Undo2 className="size-3" aria-hidden />
                        Rollback
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )
        ) : tab === "variables" ? (
          <div className="space-y-4">
            <form onSubmit={onAddEnv} className="space-y-2.5 rounded-xl border border-sf-line bg-sf-inset/60 p-3">
              <p className="text-xs font-medium text-foreground">
                Add variable or wire from another node
              </p>
              <Input
                size="sm"
                value={envKey}
                onChange={(e) => setEnvKey(e.target.value.toUpperCase())}
                placeholder="DATABASE_URL"
                className="font-mono text-xs"
              />
              <Select
                value={envSourceType}
                onValueChange={(v) => setEnvSourceType(v as "literal" | "service_output")}
              >
                <SelectTrigger size="sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="literal">Encrypted literal secret</SelectItem>
                  <SelectItem value="service_output">Reference another canvas service</SelectItem>
                </SelectContent>
              </Select>

              {envSourceType === "literal" ? (
                <Input
                  size="sm"
                  type="password"
                  value={envValue}
                  onChange={(e) => setEnvValue(e.target.value)}
                  placeholder="Encrypted in AES-256-GCM vault"
                  className="font-mono text-xs"
                />
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <Select value={refServiceId} onValueChange={setRefServiceId}>
                    <SelectTrigger size="sm">
                      <SelectValue placeholder="Source node" />
                    </SelectTrigger>
                    <SelectContent>
                      {otherNodes.map((n) => (
                        <SelectItem key={n.id} value={n.id}>
                          {n.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={refOutputKey} onValueChange={setRefOutputKey}>
                    <SelectTrigger size="sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="DATABASE_URL">DATABASE_URL</SelectItem>
                      <SelectItem value="REDIS_URL">REDIS_URL</SelectItem>
                      <SelectItem value="PUBLIC_URL">PUBLIC_URL</SelectItem>
                      <SelectItem value="SUPABASE_URL">SUPABASE_URL</SelectItem>
                      <SelectItem value="SUPABASE_ANON_KEY">SUPABASE_ANON_KEY</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}

              <Button
                type="submit"
                variant="secondary"
                size="xs"
                disabled={!envKey.trim() || upsertEnvMutation.isPending}
                className="w-full"
              >
                <Plus className="size-3" aria-hidden />
                {upsertEnvMutation.isPending ? "Saving…" : "Save variable"}
              </Button>
            </form>

            <div className="divide-y divide-sf-line rounded-xl border border-sf-line bg-sf-inset/40">
              {(envQuery.data?.items ?? []).length === 0 ? (
                <p className="p-4 text-center text-xs text-muted-foreground">
                  No explicit env vars saved yet. Connected canvas edges also auto-wire
                  DATABASE_URL, REDIS_URL, and NEXT_PUBLIC_API_URL on deploy.
                </p>
              ) : (
                (envQuery.data?.items ?? []).map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono font-medium text-foreground">{ev.key}</p>
                      <p className="truncate font-mono text-muted-foreground">
                        {ev.sourceType === "service_output"
                          ? `← ${ev.preview}`
                          : ev.preview ?? "••••••••"}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={`Delete ${ev.key}`}
                      onClick={() => deleteEnvMutation.mutate(ev.key)}
                      className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-sf-hover hover:text-status-alert"
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : tab === "logs" ? (
          logsQuery.isLoading ? (
            <p className="text-xs text-muted-foreground">Loading redacted logs…</p>
          ) : serviceLogs.length === 0 ? (
            <p className="rounded-xl border border-dashed border-sf-line p-4 text-center text-xs text-muted-foreground">
              No live runtime or build logs streamed for this service yet.
            </p>
          ) : (
            <div className="space-y-1.5 rounded-xl border border-sf-line bg-sf-inset p-3 font-mono text-xs">
              {serviceLogs.slice(0, 30).map((log) => (
                <p key={log.id} className="break-words text-foreground/90">
                  <span className="text-muted-foreground">
                    {log.timestamp.slice(11, 19)}{" "}
                  </span>
                  <span
                    className={
                      log.level === "error"
                        ? "text-status-alert"
                        : log.level === "warn"
                          ? "text-status-warn"
                          : ""
                    }
                  >
                    {log.message}
                  </span>
                </p>
              ))}
            </div>
          )
        ) : (
          <div className="space-y-4 text-xs">
            <dl className="space-y-2 rounded-xl border border-sf-line bg-sf-inset/60 p-3">
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Provider</dt>
                <dd className="font-mono text-foreground">{node.provider}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Ownership</dt>
                <dd className="text-foreground">Your cloud account (zero lock-in)</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Region</dt>
                <dd className="font-mono text-foreground">{node.region ?? "auto"}</dd>
              </div>
              {node.attachedLabel ? (
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Attached</dt>
                  <dd className="truncate font-mono text-foreground">{node.attachedLabel}</dd>
                </div>
              ) : null}
            </dl>

            <div className="rounded-xl border border-status-alert/25 bg-sf-inset/40 p-3">
              <Label className="text-accent-ink">
                {node.provisionState === "draft" ? "Delete draft node" : "Unlink from project"}
              </Label>
              <p className="mt-1 text-muted-foreground">
                {node.provisionState === "draft"
                  ? "Removes this staged node from the canvas before provisioning."
                  : "Detaches this service from the project board without deleting or stopping it inside your cloud provider."}
              </p>
              <Button
                variant="danger"
                size="xs"
                className="mt-3"
                disabled={removeMutation.isPending}
                onClick={() => removeMutation.mutate()}
              >
                <Trash2 className="size-3.5" aria-hidden />
                {node.provisionState === "draft" ? "Delete draft" : "Unlink service"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
