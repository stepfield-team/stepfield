import type {
  BoardNode,
  CoreDeployProvider,
  DeployProviderCapability,
  ProviderId,
} from "@stepfield/contracts";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Layers, Link2, Plug, Rocket, ShieldAlert } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { ConnectProviderDialog } from "~/components/connect-provider-dialog";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { api } from "~/lib/api";

type ProviderOption = {
  provider: CoreDeployProvider;
  label: string;
  kind: BoardNode["kind"];
  role: string;
  defaultRegion: string;
  category: "Compute" | "Data & Cache" | "DNS";
};

const CORE_OPTIONS: readonly ProviderOption[] = [
  {
    provider: "vercel",
    label: "Vercel",
    kind: "frontend",
    role: "Frontend / Next.js app",
    defaultRegion: "global-edge",
    category: "Compute",
  },
  {
    provider: "render",
    label: "Render",
    kind: "api",
    role: "Backend API or worker",
    defaultRegion: "oregon",
    category: "Compute",
  },
  {
    provider: "railway",
    label: "Railway",
    kind: "api",
    role: "Backend service",
    defaultRegion: "us-west1",
    category: "Compute",
  },
  {
    provider: "neon",
    label: "Neon",
    kind: "database",
    role: "Serverless Postgres",
    defaultRegion: "aws-us-east-2",
    category: "Data & Cache",
  },
  {
    provider: "supabase",
    label: "Supabase",
    kind: "database",
    role: "Postgres & Auth",
    defaultRegion: "us-east-1",
    category: "Data & Cache",
  },
  {
    provider: "upstash",
    label: "Upstash",
    kind: "cache",
    role: "Serverless Redis",
    defaultRegion: "us-east-1",
    category: "Data & Cache",
  },
  {
    provider: "cloudflare_dns",
    label: "Cloudflare DNS",
    kind: "dns",
    role: "Custom domain DNS record",
    defaultRegion: "global-dns",
    category: "DNS",
  },
];

export function AddServiceDialog({
  open,
  onOpenChange,
  orgId,
  orgSlug,
  projectId,
  projectSlug,
  defaultBranch,
  existingNodes,
  capabilities,
  onActionNotice,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string;
  orgSlug: string;
  projectId: string;
  projectSlug: string;
  defaultBranch: string;
  existingNodes: BoardNode[];
  capabilities: DeployProviderCapability[];
  onActionNotice: (notice: { kind: "ok" | "error"; text: string }) => void;
}) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"deploy" | "blueprint" | "link">("deploy");
  const [selectedProvider, setSelectedProvider] = useState<CoreDeployProvider>("vercel");
  const [serviceName, setServiceName] = useState(`${projectSlug}-web`);
  const [kind, setKind] = useState<BoardNode["kind"]>("frontend");
  const [region, setRegion] = useState("global-edge");
  const [rootDirectory, setRootDirectory] = useState("");
  const [buildCommand, setBuildCommand] = useState("");
  const [startCommand, setStartCommand] = useState("");
  const [customDomain, setCustomDomain] = useState("");
  const [wireIds, setWireIds] = useState<string[]>([]);
  const [upgradeProvider, setUpgradeProvider] = useState<{
    provider: ProviderId;
    replaceConnectionId?: string;
  } | null>(null);

  // Blueprint preset state
  const [preset, setPreset] = useState<
    "fullstack_nextjs_api" | "nextjs_postgres" | "api_postgres_redis"
  >("fullstack_nextjs_api");
  const [bpBackend, setBpBackend] = useState<"render" | "railway">("render");
  const [bpDb, setBpDb] = useState<"neon" | "supabase">("neon");
  const [bpRedis, setBpRedis] = useState(true);

  const linkableQuery = useQuery({
    queryKey: ["linkable-resources", orgId, projectId],
    queryFn: () => api.listLinkableResources(projectId, orgId),
    enabled: open && tab === "link" && Boolean(orgId && projectId),
  });

  const capByProvider = useMemo(
    () => new Map(capabilities.map((c) => [c.provider, c])),
    [capabilities],
  );

  const activeCap = capByProvider.get(selectedProvider);
  const wireableNodes = existingNodes.filter(
    (n) =>
      n.kind === "database" ||
      n.kind === "cache" ||
      n.kind === "api" ||
      n.kind === "frontend",
  );

  function pickProvider(opt: ProviderOption) {
    setSelectedProvider(opt.provider);
    setKind(opt.kind);
    setRegion(opt.defaultRegion);
    const suffix =
      opt.kind === "database"
        ? "db"
        : opt.kind === "cache"
          ? "redis"
          : opt.kind === "dns"
            ? "dns"
            : opt.kind === "frontend"
              ? "web"
              : "api";
    setServiceName(`${projectSlug}-${suffix}`);
  }

  function invalidateBoard() {
    void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
    void queryClient.invalidateQueries({ queryKey: ["deploy-plan", orgId, projectId] });
    void queryClient.invalidateQueries({ queryKey: ["services", orgId] });
    void queryClient.invalidateQueries({ queryKey: ["deployments", orgId] });
    void queryClient.invalidateQueries({ queryKey: ["analytics", orgId] });
  }

  const addDraftMutation = useMutation({
    mutationFn: (deployImmediately: boolean) =>
      api.addDraftBoardService(
        projectId,
        {
          provider: selectedProvider,
          name: serviceName.trim() || `${projectSlug}-${kind}`,
          kind,
          region: region.trim() || null,
          config: {
            branch: defaultBranch || "main",
            ...(rootDirectory.trim() ? { rootDirectory: rootDirectory.trim() } : {}),
            ...(buildCommand.trim() ? { buildCommand: buildCommand.trim() } : {}),
            ...(startCommand.trim() ? { startCommand: startCommand.trim() } : {}),
            ...(customDomain.trim() ? { customDomain: customDomain.trim(), recordType: "CNAME" } : {}),
          },
          wireFromServiceIds: wireIds,
          deployImmediately,
        },
        orgId,
      ),
    onSuccess: (res, deployImmediately) => {
      invalidateBoard();
      onOpenChange(false);
      if (deployImmediately && res.deployResult) {
        onActionNotice({
          kind: res.deployResult.ok ? "ok" : "error",
          text: res.deployResult.summary,
        });
      } else {
        onActionNotice({
          kind: "ok",
          text: `Added "${res.service.name}" to your Infra Board. Click Deploy stack when ready.`,
        });
      }
    },
    onError: (err) => {
      onActionNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not add service.",
      });
    },
  });

  const applyBlueprintMutation = useMutation({
    mutationFn: () =>
      api.applyBoardBlueprint(
        projectId,
        {
          preset,
          frontendProvider: "vercel",
          backendProvider: bpBackend,
          databaseProvider: bpDb,
          includeRedis: bpRedis,
          includeDns: false,
        },
        orgId,
      ),
    onSuccess: () => {
      invalidateBoard();
      onOpenChange(false);
      onActionNotice({
        kind: "ok",
        text: "Staged full-stack blueprint onto your Infra Board with auto-wired env edges. Review & click Deploy stack.",
      });
    },
    onError: (err) => {
      onActionNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not apply stack blueprint.",
      });
    },
  });

  const linkExistingMutation = useMutation({
    mutationFn: (serviceId: string) => api.assignServiceProject(serviceId, projectId, orgId),
    onSuccess: (svc) => {
      invalidateBoard();
      void queryClient.invalidateQueries({ queryKey: ["linkable-resources", orgId, projectId] });
      onActionNotice({
        kind: "ok",
        text: `Linked ${svc.name} (${svc.provider}) onto this project's Infra Board and Analytics.`,
      });
    },
  });

  function handleSubmit(e: FormEvent, deployImmediately: boolean) {
    e.preventDefault();
    addDraftMutation.mutate(deployImmediately);
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Add to Infra Board</DialogTitle>
            <DialogDescription>
              Deploy new resources directly into your connected cloud accounts, stage a
              full-stack blueprint, or link existing services with zero migration.
            </DialogDescription>
          </DialogHeader>

          {/* 3-tab selector */}
          <div
            role="tablist"
            aria-label="Add service mode"
            className="mt-3 grid grid-cols-3 rounded-xl border border-sf-line bg-sf-inset p-0.5"
          >
            {(
              [
                { id: "deploy" as const, label: "Deploy service", icon: Rocket },
                { id: "blueprint" as const, label: "Stack blueprint", icon: Layers },
                { id: "link" as const, label: "Link existing", icon: Link2 },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(t.id)}
                  className={`inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] text-xs font-medium transition-colors ${
                    active
                      ? "bg-sf-elevated text-foreground ring-1 ring-sf-line"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Icon className="size-3.5" aria-hidden />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          {tab === "deploy" ? (
            <form onSubmit={(e) => handleSubmit(e, false)} className="mt-4 space-y-3.5">
              {/* Core 7-provider grid */}
              <div>
                <Label className="mb-1.5">Connected cloud provider</Label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {CORE_OPTIONS.map((opt) => {
                    const cap = capByProvider.get(opt.provider);
                    const selected = selectedProvider === opt.provider;
                    const ready = Boolean(cap?.connected && cap.hasDeployProfile);
                    return (
                      <button
                        key={opt.provider}
                        type="button"
                        onClick={() => pickProvider(opt)}
                        className={`flex cursor-pointer flex-col items-start rounded-xl border p-2.5 text-left transition-colors ${
                          selected
                            ? "border-accent bg-sf-elevated"
                            : "border-sf-line bg-sf-control hover:border-sf-line-strong"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-1">
                          <BrandMark
                            id={opt.provider as BrandMarkId}
                            className="size-4 text-foreground"
                          />
                          <span
                            className={`size-1.5 rounded-full ${
                              ready
                                ? "bg-status-ok"
                                : cap?.connected
                                  ? "bg-status-warn"
                                  : "bg-muted-foreground/40"
                            }`}
                          />
                        </div>
                        <span className="mt-2 text-xs font-medium text-foreground">
                          {opt.label}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {opt.role}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Connection status banner for selected provider */}
              {activeCap && !activeCap.connected ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-warn/30 bg-status-warn/10 px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-2 text-foreground">
                    <Plug className="size-3.5 text-status-warn" aria-hidden />
                    Connect your {selectedProvider} account to deploy into it.
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => setUpgradeProvider({ provider: selectedProvider })}
                  >
                    Connect now
                  </Button>
                </div>
              ) : activeCap && !activeCap.hasDeployProfile ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-warn/30 bg-status-warn/10 px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-2 text-foreground">
                    <ShieldAlert className="size-3.5 text-status-warn" aria-hidden />
                    {activeCap.displayName} is in Monitor mode. Upgrade to Deploy scopes to provision.
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() =>
                      setUpgradeProvider({
                        provider: selectedProvider,
                        replaceConnectionId: activeCap.connectionId ?? undefined,
                      })
                    }
                  >
                    Upgrade scopes
                  </Button>
                </div>
              ) : activeCap ? (
                <p className="flex items-center gap-1.5 text-xs text-status-ok">
                  <Check className="size-3.5" aria-hidden />
                  Deploys directly into your {activeCap.displayName} account.
                </p>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="svc-name" className="mb-1.5">
                    Service name
                  </Label>
                  <Input
                    id="svc-name"
                    required
                    value={serviceName}
                    onChange={(e) => setServiceName(e.target.value)}
                    placeholder="storefront-api"
                  />
                </div>
                <div>
                  <Label htmlFor="svc-region" className="mb-1.5">
                    Region
                  </Label>
                  <Input
                    id="svc-region"
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    placeholder="us-east-1"
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              {selectedProvider === "cloudflare_dns" ? (
                <div>
                  <Label htmlFor="svc-domain" className="mb-1.5">
                    Custom domain hostname
                  </Label>
                  <Input
                    id="svc-domain"
                    value={customDomain}
                    onChange={(e) => setCustomDomain(e.target.value)}
                    placeholder="app.yourdomain.com"
                    className="font-mono text-xs"
                  />
                </div>
              ) : kind === "frontend" || kind === "api" || kind === "worker" ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="svc-root" className="mb-1.5">
                      Root directory (optional)
                    </Label>
                    <Input
                      id="svc-root"
                      value={rootDirectory}
                      onChange={(e) => setRootDirectory(e.target.value)}
                      placeholder="apps/web"
                      className="font-mono text-xs"
                    />
                  </div>
                  <div>
                    <Label htmlFor="svc-build" className="mb-1.5">
                      Build command (optional)
                    </Label>
                    <Input
                      id="svc-build"
                      value={buildCommand}
                      onChange={(e) => setBuildCommand(e.target.value)}
                      placeholder="pnpm build"
                      className="font-mono text-xs"
                    />
                  </div>
                  {selectedProvider === "render" ? (
                    <div className="sm:col-span-2">
                      <Label htmlFor="svc-start" className="mb-1.5">
                        Start command (optional)
                      </Label>
                      <Input
                        id="svc-start"
                        value={startCommand}
                        onChange={(e) => setStartCommand(e.target.value)}
                        placeholder="pnpm start"
                        className="font-mono text-xs"
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}

              {wireableNodes.length > 0 && kind !== "database" && kind !== "cache" ? (
                <div>
                  <Label className="mb-1.5">Auto-wire env outputs from canvas nodes</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {wireableNodes.map((n) => {
                      const checked = wireIds.includes(n.id);
                      return (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() =>
                            setWireIds((prev) =>
                              prev.includes(n.id)
                                ? prev.filter((id) => id !== n.id)
                                : [...prev, n.id],
                            )
                          }
                          className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors ${
                            checked
                              ? "border-accent bg-accent-soft text-accent-ink"
                              : "border-sf-line bg-sf-control text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <BrandMark id={n.provider as BrandMarkId} className="size-3" />
                          <span>{n.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <DialogFooter>
                <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="secondary"
                  size="sm"
                  disabled={addDraftMutation.isPending}
                >
                  Stage on board
                </Button>
                <Button
                  type="button"
                  variant="accent"
                  size="sm"
                  disabled={
                    addDraftMutation.isPending ||
                    !activeCap?.connected ||
                    !activeCap?.hasDeployProfile
                  }
                  onClick={(e) => handleSubmit(e, true)}
                >
                  <Rocket className="size-3.5" aria-hidden />
                  {addDraftMutation.isPending ? "Deploying…" : "Add & Deploy"}
                </Button>
              </DialogFooter>
            </form>
          ) : tab === "blueprint" ? (
            <div className="mt-4 space-y-4">
              <div className="grid gap-2">
                {(
                  [
                    {
                      id: "fullstack_nextjs_api" as const,
                      title: "Full-Stack Web + API + Postgres (+ Redis)",
                      desc: "Vercel frontend + Render/Railway backend + Neon/Supabase Postgres + optional Upstash Redis, wired in dependency order.",
                    },
                    {
                      id: "nextjs_postgres" as const,
                      title: "Next.js + Serverless Postgres",
                      desc: "Vercel app wired directly to Neon or Supabase Postgres.",
                    },
                    {
                      id: "api_postgres_redis" as const,
                      title: "Backend API + Postgres + Redis",
                      desc: "Render or Railway API connected to Neon/Supabase and Upstash Redis.",
                    },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setPreset(item.id)}
                    className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                      preset === item.id
                        ? "border-accent bg-sf-elevated"
                        : "border-sf-line bg-sf-control hover:border-sf-line-strong"
                    }`}
                  >
                    <p className="text-[13px] font-medium text-foreground">{item.title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{item.desc}</p>
                  </button>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {preset !== "nextjs_postgres" ? (
                  <div>
                    <Label className="mb-1.5">Backend provider</Label>
                    <Select
                      value={bpBackend}
                      onValueChange={(v) => setBpBackend(v as "render" | "railway")}
                    >
                      <SelectTrigger size="sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="render">Render</SelectItem>
                        <SelectItem value="railway">Railway</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}
                <div>
                  <Label className="mb-1.5">Postgres provider</Label>
                  <Select
                    value={bpDb}
                    onValueChange={(v) => setBpDb(v as "neon" | "supabase")}
                  >
                    <SelectTrigger size="sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="neon">Neon Postgres</SelectItem>
                      <SelectItem value="supabase">Supabase Postgres</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {preset !== "api_postgres_redis" ? (
                <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                  <input
                    type="checkbox"
                    checked={bpRedis}
                    onChange={(e) => setBpRedis(e.target.checked)}
                    className="size-3.5 accent-accent"
                  />
                  Include Upstash Redis cache &amp; wire REDIS_URL automatically
                </label>
              ) : null}

              <DialogFooter>
                <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <Button
                  variant="accent"
                  size="sm"
                  disabled={applyBlueprintMutation.isPending}
                  onClick={() => applyBlueprintMutation.mutate()}
                >
                  <Layers className="size-3.5" aria-hidden />
                  {applyBlueprintMutation.isPending ? "Staging…" : "Stage stack on board"}
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              <p className="text-xs text-muted-foreground">
                Attach existing hosts, databases, Sentry projects, Better Stack monitors,
                PostHog / GA4 properties, or Resend domains from your connected accounts.
              </p>

              <div className="max-h-72 divide-y divide-sf-line overflow-y-auto rounded-xl border border-sf-line bg-sf-inset">
                {linkableQuery.isLoading ? (
                  <p className="p-4 text-center text-xs text-muted-foreground">
                    Loading connected resources…
                  </p>
                ) : (linkableQuery.data?.items ?? []).length === 0 ? (
                  <p className="p-5 text-center text-xs text-muted-foreground">
                    No unlinked resources found. Connect a provider under Connections and
                    click Sync first.
                  </p>
                ) : (
                  (linkableQuery.data?.items ?? []).map((svc) => (
                    <div
                      key={svc.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <BrandMark
                          id={svc.provider as BrandMarkId}
                          className="size-4 shrink-0 text-foreground"
                        />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-foreground">
                            {svc.name}
                          </p>
                          <p className="truncate font-mono text-xs text-muted-foreground">
                            {svc.provider} · {svc.kind}
                          </p>
                        </div>
                      </div>
                      <Button
                        variant="secondary"
                        size="xs"
                        disabled={linkExistingMutation.isPending}
                        onClick={() => linkExistingMutation.mutate(svc.id)}
                      >
                        <Link2 className="size-3" aria-hidden />
                        Link
                      </Button>
                    </div>
                  ))
                )}
              </div>

              <DialogFooter>
                <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
                  Done
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ConnectProviderDialog
        open={upgradeProvider !== null}
        onOpenChange={(next) => {
          if (!next) setUpgradeProvider(null);
        }}
        providerId={upgradeProvider?.provider ?? null}
        orgId={orgId}
        orgSlug={orgSlug}
        initialProfile="deploy"
        replaceConnectionId={upgradeProvider?.replaceConnectionId}
        returnTo="projects"
        showSuccessScreen={false}
        onConnected={() => {
          setUpgradeProvider(null);
          invalidateBoard();
        }}
        onOAuthComplete={() => {
          setUpgradeProvider(null);
          invalidateBoard();
        }}
      />
    </>
  );
}
