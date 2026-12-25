import type {
  BoardNode,
  DeployProviderCapability,
  DetectedRepoAppItem,
  ProjectRepository,
  ProviderId,
} from "@stepfield/contracts";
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
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Container,
  Database,
  GitBranch,
  Globe,
  Layers,
  Link2,
  Plug,
  Rocket,
  Search,
  Server,
  ShieldAlert,
  Waypoints,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { ConnectProviderDialog } from "~/components/connect-provider-dialog";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { api } from "~/lib/api";
import {
  buildAddPaletteResults,
  type AddCategoryId,
  type BlueprintTemplateSpec,
  type PaletteSearchResult,
  type ServiceTemplateSpec,
} from "./add-palette-search";
import { EnvVarsEditor, type DraftEnvVarRow } from "./env-vars-editor";
import { RepoAppPicker } from "./repo-app-picker";

const CATEGORY_LABELS: Record<AddCategoryId, string> = {
  web_app: "Web App",
  api_worker: "API or Worker",
  database: "Database & Cache",
  starter: "Stack Starter",
  existing: "Link Existing",
};

const PROVIDER_NAMES: Partial<Record<ProviderId, string>> = {
  github: "GitHub",
  vercel: "Vercel",
  render: "Render",
  railway: "Railway",
  neon: "Neon",
  supabase: "Supabase",
  upstash: "Upstash",
  cloudflare_dns: "Cloudflare DNS",
  sentry: "Sentry",
  posthog: "PostHog",
  better_stack: "Better Stack",
  resend: "Resend",
};

function CategoryIcon({
  categoryId,
  className = "size-4 shrink-0",
}: {
  categoryId: AddCategoryId;
  className?: string;
}) {
  switch (categoryId) {
    case "web_app":
      return <Globe className={className} aria-hidden />;
    case "api_worker":
      return <Server className={className} aria-hidden />;
    case "database":
      return <Database className={className} aria-hidden />;
    case "starter":
      return <Layers className={className} aria-hidden />;
    case "existing":
      return <Link2 className={className} aria-hidden />;
  }
}

function ServiceItemIcon({
  spec,
  className = "size-4 shrink-0",
}: {
  spec: ServiceTemplateSpec;
  className?: string;
}) {
  if (spec.mode === "docker") {
    return <Container className={className} aria-hidden />;
  }
  if (spec.mode === "dns") {
    return <Waypoints className={className} aria-hidden />;
  }
  return <BrandMark id={spec.provider as BrandMarkId} className={className} />;
}

/**
 * Stacked circular provider marks matching Stepfield's landing-page navbar
 * Integrations treatment (`-space-x-1.5` overlapping badges), themed cleanly
 * for both Dark and Light console surfaces.
 */
function ProviderIconStack({
  providers,
  capByProvider,
  selected,
}: {
  providers: readonly ProviderId[];
  capByProvider: Map<ProviderId, DeployProviderCapability>;
  selected: boolean;
}) {
  if (providers.length === 0) return null;
  const visible = providers.slice(0, 4);
  const label = visible.map((p) => PROVIDER_NAMES[p] ?? p).join(", ");

  return (
    <span
      title={`Available on ${label}`}
      aria-label={`Available on ${label}`}
      className="flex shrink-0 items-center -space-x-1.5"
    >
      {visible.map((providerId, idx) => {
        const cap = capByProvider.get(providerId);
        const isConnected = Boolean(cap?.connected);
        return (
          <span
            key={providerId}
            className={`relative size-6 items-center justify-center rounded-full border transition-colors ${
              idx >= 2 ? "hidden min-[380px]:flex" : "flex"
            } ${
              selected
                ? "border-sf-line-strong bg-sf-panel ring-1 ring-sf-elevated"
                : "border-sf-line bg-sf-control ring-1 ring-sf-popover"
            } ${
              isConnected || selected
                ? "text-foreground"
                : "text-muted-foreground/85"
            }`}
          >
            <BrandMark id={providerId as BrandMarkId} className="size-3" />
          </span>
        );
      })}
    </span>
  );
}

function sanitizeServiceSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function AddServiceDialog({
  open,
  onOpenChange,
  orgId,
  orgSlug,
  projectId,
  projectSlug,
  repoFullName,
  defaultBranch,
  repositories = [],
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
  repoFullName?: string | null;
  defaultBranch: string;
  repositories?: ProjectRepository[];
  existingNodes: BoardNode[];
  capabilities: DeployProviderCapability[];
  onActionNotice: (notice: { kind: "ok" | "error"; text: string }) => void;
}) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const [query, setQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<AddCategoryId | null>(null);
  const [detectStepCategory, setDetectStepCategory] = useState<
    "web_app" | "api_worker" | null
  >(null);
  const [selectedDetectedApp, setSelectedDetectedApp] =
    useState<DetectedRepoAppItem | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [configuringService, setConfiguringService] =
    useState<ServiceTemplateSpec | null>(null);
  const [configuringBlueprint, setConfiguringBlueprint] =
    useState<BlueprintTemplateSpec | null>(null);

  const [serviceName, setServiceName] = useState(`${projectSlug}-web`);
  const [selectedRepo, setSelectedRepo] = useState(repoFullName ?? "");
  const [selectedBranch, setSelectedBranch] = useState(defaultBranch || "main");
  const [region, setRegion] = useState("global-edge");
  const [framework, setFramework] = useState("");
  const [rootDirectory, setRootDirectory] = useState("");
  const [installCommand, setInstallCommand] = useState("");
  const [buildCommand, setBuildCommand] = useState("");
  const [startCommand, setStartCommand] = useState("");
  const [outputDirectory, setOutputDirectory] = useState("");
  const [showBuildSettings, setShowBuildSettings] = useState(false);
  const [envRows, setEnvRows] = useState<DraftEnvVarRow[]>([]);
  const [dockerImage, setDockerImage] = useState("");
  const [customDomain, setCustomDomain] = useState("");
  const [wireIds, setWireIds] = useState<string[]>([]);

  const [bpBackend, setBpBackend] = useState<"render" | "railway">("render");
  const [bpDb, setBpDb] = useState<"neon" | "supabase" | "railway" | "render">("neon");
  const [bpCache, setBpCache] = useState<"upstash" | "railway" | "render">("upstash");
  const [bpRedis, setBpRedis] = useState(true);

  const [upgradeProvider, setUpgradeProvider] = useState<{
    provider: ProviderId;
    replaceConnectionId?: string;
  } | null>(null);

  const effectiveRepos = useMemo<ProjectRepository[]>(() => {
    if (repositories.length > 0) return repositories;
    if (repoFullName) {
      return [{ repoFullName, defaultBranch: defaultBranch || "main" }];
    }
    return [];
  }, [repositories, repoFullName, defaultBranch]);

  const linkableQuery = useQuery({
    queryKey: ["linkable-resources", orgId, projectId],
    queryFn: () => api.listLinkableResources(projectId, orgId),
    enabled: open && Boolean(orgId && projectId),
  });

  // Warm repo & monorepo app detection as soon as the + Add modal opens
  const detectedAppsQuery = useQuery({
    queryKey: ["project-detected-apps", orgId, projectId],
    queryFn: () => api.getProjectDetectedApps(projectId, orgId),
    enabled: open && Boolean(orgId && projectId && effectiveRepos.length > 0),
    staleTime: 60_000,
    retry: false,
  });

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveCategory(null);
    setDetectStepCategory(null);
    setSelectedDetectedApp(null);
    setActiveIndex(0);
    setConfiguringService(null);
    setConfiguringBlueprint(null);
    setWireIds([]);
    setEnvRows([]);
    setDockerImage("");
    setCustomDomain("");
    setFramework("");
    setRootDirectory("");
    setInstallCommand("");
    setBuildCommand("");
    setStartCommand("");
    setOutputDirectory("");
    setShowBuildSettings(false);
    setSelectedRepo(effectiveRepos[0]?.repoFullName ?? repoFullName ?? "");
    setSelectedBranch(effectiveRepos[0]?.defaultBranch ?? defaultBranch ?? "main");
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open, effectiveRepos, repoFullName, defaultBranch]);

  useEffect(() => {
    if (!open || configuringService || configuringBlueprint || detectStepCategory) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open, activeCategory, configuringService, configuringBlueprint, detectStepCategory]);

  useEffect(() => {
    if (!open || upgradeProvider !== null) return;
    const onGlobalKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (configuringService) {
        setConfiguringService(null);
      } else if (configuringBlueprint) {
        setConfiguringBlueprint(null);
      } else if (detectStepCategory) {
        setDetectStepCategory(null);
        setActiveIndex(0);
      } else if (activeCategory) {
        if (
          selectedDetectedApp &&
          (activeCategory === "web_app" || activeCategory === "api_worker")
        ) {
          setDetectStepCategory(activeCategory);
          setActiveCategory(null);
          setQuery("");
          setActiveIndex(0);
        } else {
          setActiveCategory(null);
          setSelectedDetectedApp(null);
          setQuery("");
          setActiveIndex(0);
        }
      } else {
        onOpenChange(false);
      }
    };
    window.addEventListener("keydown", onGlobalKey);
    return () => window.removeEventListener("keydown", onGlobalKey);
  }, [
    open,
    upgradeProvider,
    configuringService,
    configuringBlueprint,
    detectStepCategory,
    activeCategory,
    selectedDetectedApp,
    onOpenChange,
  ]);

  const capByProvider = useMemo(
    () => new Map(capabilities.map((c) => [c.provider, c])),
    [capabilities],
  );

  const linkableResources = useMemo(
    () =>
      (linkableQuery.data?.items ?? []).map((item) => ({
        id: item.id,
        name: item.name,
        provider: item.provider,
        kind: item.kind,
      })),
    [linkableQuery.data],
  );

  const results = useMemo(() => {
    const base = buildAddPaletteResults({
      query,
      activeCategory,
      capByProvider,
      linkableResources,
    });
    // When a detected app was picked, boost its recommended providers to the top
    if (
      selectedDetectedApp &&
      (activeCategory === "web_app" || activeCategory === "api_worker")
    ) {
      const rec = selectedDetectedApp.recommendedProviders;
      return [...base].sort((a, b) => {
        if (a.kind !== "service" || b.kind !== "service") return 0;
        const aRec = rec.indexOf(a.spec.provider as "vercel" | "render" | "railway");
        const bRec = rec.indexOf(b.spec.provider as "vercel" | "render" | "railway");
        const aRank = aRec === -1 ? 99 : aRec;
        const bRank = bRec === -1 ? 99 : bRec;
        if (aRank !== bRank) return aRank - bRank;
        return b.score - a.score;
      });
    }
    return base;
  }, [query, activeCategory, capByProvider, linkableResources, selectedDetectedApp]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, activeCategory]);

  useEffect(() => {
    const active = results[activeIndex];
    if (!active) return;
    itemRefs.current.get(active.key)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, results]);

  const wireableNodes = useMemo(
    () =>
      existingNodes.filter(
        (n) =>
          n.kind === "database" ||
          n.kind === "cache" ||
          n.kind === "api" ||
          n.kind === "frontend",
      ),
    [existingNodes],
  );

  const currentEnvHints = useMemo(() => {
    const hints = new Set<string>();
    if (selectedDetectedApp) {
      for (const k of selectedDetectedApp.envHints) hints.add(k);
    }
    const repoMeta = detectedAppsQuery.data?.repositories.find(
      (r) => r.repoFullName.toLowerCase() === selectedRepo.toLowerCase(),
    );
    for (const k of repoMeta?.rootEnvHints ?? []) hints.add(k);
    return Array.from(hints);
  }, [selectedDetectedApp, detectedAppsQuery.data, selectedRepo]);

  function invalidateBoard() {
    void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
    void queryClient.invalidateQueries({ queryKey: ["deploy-plan", orgId, projectId] });
    void queryClient.invalidateQueries({ queryKey: ["services", orgId] });
    void queryClient.invalidateQueries({ queryKey: ["deployments", orgId] });
    void queryClient.invalidateQueries({ queryKey: ["analytics", orgId] });
  }

  const addDraftMutation = useMutation({
    mutationFn: (deployImmediately: boolean) => {
      if (!configuringService) {
        throw new Error("No service selected.");
      }
      const cleanEnvVars = envRows
        .map((r) => ({
          key: r.key.trim().toUpperCase(),
          value: r.value,
          isSecret: r.isSecret,
        }))
        .filter((r) => /^[A-Z_][A-Z0-9_]*$/.test(r.key));

      const resolvedFramework =
        framework.trim() || configuringService.defaultFramework || undefined;

      return api.addDraftBoardService(
        projectId,
        {
          provider: configuringService.provider,
          name:
            serviceName.trim() || `${projectSlug}-${configuringService.defaultSuffix}`,
          kind: selectedDetectedApp?.kind ?? configuringService.kind,
          region: region.trim() || null,
          config: {
            ...(configuringService.mode === "repo" && selectedRepo.trim()
              ? { repoFullName: selectedRepo.trim() }
              : {}),
            branch: selectedBranch.trim() || defaultBranch || "main",
            ...(resolvedFramework ? { framework: resolvedFramework } : {}),
            ...(rootDirectory.trim() ? { rootDirectory: rootDirectory.trim() } : {}),
            ...(installCommand.trim()
              ? { installCommand: installCommand.trim() }
              : {}),
            ...(buildCommand.trim() ? { buildCommand: buildCommand.trim() } : {}),
            ...(startCommand.trim() ? { startCommand: startCommand.trim() } : {}),
            ...(outputDirectory.trim()
              ? { outputDirectory: outputDirectory.trim() }
              : {}),
            ...(dockerImage.trim() ? { dockerImage: dockerImage.trim() } : {}),
            ...(customDomain.trim()
              ? { customDomain: customDomain.trim(), recordType: "CNAME" as const }
              : {}),
          },
          envVars: cleanEnvVars,
          wireFromServiceIds: wireIds,
          deployImmediately,
        },
        orgId,
      );
    },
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
    mutationFn: () => {
      if (!configuringBlueprint) {
        throw new Error("No starter selected.");
      }
      return api.applyBoardBlueprint(
        projectId,
        {
          preset: configuringBlueprint.id,
          frontendProvider: "vercel",
          backendProvider: bpBackend,
          databaseProvider: bpDb,
          cacheProvider: bpCache,
          includeRedis: bpRedis,
          includeDns: false,
        },
        orgId,
      );
    },
    onSuccess: () => {
      invalidateBoard();
      onOpenChange(false);
      onActionNotice({
        kind: "ok",
        text: "Staged stack starter onto your Infra Board with auto-wired env edges. Review & click Deploy stack.",
      });
    },
    onError: (err) => {
      onActionNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not apply stack starter.",
      });
    },
  });

  const linkExistingMutation = useMutation({
    mutationFn: (serviceId: string) =>
      api.assignServiceProject(serviceId, projectId, orgId),
    onSuccess: (svc) => {
      invalidateBoard();
      void queryClient.invalidateQueries({
        queryKey: ["linkable-resources", orgId, projectId],
      });
      onOpenChange(false);
      onActionNotice({
        kind: "ok",
        text: `Linked ${svc.name} (${svc.provider}) onto this project's Infra Board.`,
      });
    },
    onError: (err) => {
      onActionNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not link existing resource.",
      });
    },
  });

  function openServiceConfig(
    spec: ServiceTemplateSpec,
    detected: DetectedRepoAppItem | null = selectedDetectedApp,
  ) {
    setConfiguringService(spec);
    setConfiguringBlueprint(null);
    setRegion(spec.defaultRegion);
    setDockerImage("");
    setCustomDomain("");
    setWireIds([]);
    setEnvRows([]);

    if (spec.mode === "repo" && detected) {
      const appSuffix = sanitizeServiceSlug(detected.name) || spec.defaultSuffix;
      const defaultName =
        appSuffix === projectSlug ? projectSlug : `${projectSlug}-${appSuffix}`;
      setServiceName(defaultName);
      setSelectedRepo(detected.repoFullName);
      setSelectedBranch(detected.branch || defaultBranch || "main");
      setRootDirectory(detected.rootDirectory === "." ? "" : detected.rootDirectory);
      setFramework(
        spec.provider === "vercel"
          ? (detected.vercelFramework ?? detected.framework)
          : detected.framework,
      );
      setInstallCommand(detected.installCommand ?? "");
      setBuildCommand(detected.buildCommand ?? "");
      setStartCommand(detected.startCommand ?? "");
      setOutputDirectory(detected.outputDirectory ?? "");
      setShowBuildSettings(false);
    } else {
      setServiceName(`${projectSlug}-${spec.defaultSuffix}`);
      setSelectedRepo(effectiveRepos[0]?.repoFullName ?? repoFullName ?? "");
      setSelectedBranch(effectiveRepos[0]?.defaultBranch ?? defaultBranch ?? "main");
      setRootDirectory("");
      setFramework(spec.defaultFramework ?? "");
      setInstallCommand("");
      setBuildCommand("");
      setStartCommand("");
      setOutputDirectory("");
      setShowBuildSettings(spec.mode === "repo");
    }
  }

  function openBlueprintConfig(bp: BlueprintTemplateSpec) {
    setConfiguringBlueprint(bp);
    setConfiguringService(null);
    if (
      capByProvider.get("railway")?.connected &&
      !capByProvider.get("render")?.connected
    ) {
      setBpBackend("railway");
    } else {
      setBpBackend("render");
    }
    if (
      capByProvider.get("supabase")?.connected &&
      !capByProvider.get("neon")?.connected
    ) {
      setBpDb("supabase");
    } else if (
      capByProvider.get("railway")?.connected &&
      !capByProvider.get("neon")?.connected
    ) {
      setBpDb("railway");
    } else {
      setBpDb("neon");
    }
    if (
      capByProvider.get("railway")?.connected &&
      !capByProvider.get("upstash")?.connected
    ) {
      setBpCache("railway");
    } else if (
      capByProvider.get("render")?.connected &&
      !capByProvider.get("upstash")?.connected
    ) {
      setBpCache("render");
    } else {
      setBpCache("upstash");
    }
    setBpRedis(bp.id !== "nextjs_postgres");
  }

  function handleSelectRow(row: PaletteSearchResult) {
    if (row.kind === "category") {
      // Before choosing hosting for Web App or API/Worker, inspect attached repos first
      if (
        (row.categoryId === "web_app" || row.categoryId === "api_worker") &&
        effectiveRepos.length > 0
      ) {
        setDetectStepCategory(row.categoryId);
        setSelectedDetectedApp(null);
        setQuery("");
        setActiveIndex(0);
        return;
      }
      setActiveCategory(row.categoryId);
      setQuery("");
      setActiveIndex(0);
      return;
    }
    if (row.kind === "service") {
      openServiceConfig(row.spec);
      return;
    }
    if (row.kind === "blueprint") {
      openBlueprintConfig(row.blueprint);
      return;
    }
    if (row.kind === "existing") {
      linkExistingMutation.mutate(row.resource.id);
    }
  }

  function handleSelectDetectedApp(app: DetectedRepoAppItem) {
    setSelectedDetectedApp(app);
    const targetCategory: AddCategoryId =
      app.kind === "frontend" ? "web_app" : "api_worker";
    setDetectStepCategory(null);
    setActiveCategory(targetCategory);
    setQuery("");
    setActiveIndex(0);
  }

  function handlePaletteKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (configuringService || configuringBlueprint || detectStepCategory) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (results.length > 0) {
        setActiveIndex((prev) => (prev + 1) % results.length);
      }
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (results.length > 0) {
        setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
      }
      return;
    }
    if (e.key === "Enter") {
      const target = results[activeIndex];
      if (target) {
        e.preventDefault();
        handleSelectRow(target);
      }
      return;
    }
    if (e.key === "ArrowRight") {
      const target = results[activeIndex];
      if (target?.kind === "category" && query.length === 0) {
        e.preventDefault();
        handleSelectRow(target);
      }
      return;
    }
    if (
      (e.key === "Backspace" || e.key === "ArrowLeft") &&
      query.length === 0 &&
      activeCategory
    ) {
      e.preventDefault();
      if (
        selectedDetectedApp &&
        (activeCategory === "web_app" || activeCategory === "api_worker")
      ) {
        setDetectStepCategory(activeCategory);
        setActiveCategory(null);
      } else {
        setActiveCategory(null);
        setSelectedDetectedApp(null);
      }
      setActiveIndex(0);
    }
  }

  function handleServiceSubmit(e: FormEvent, deployImmediately: boolean) {
    e.preventDefault();
    if (configuringService?.mode === "docker" && !dockerImage.trim()) return;
    if (configuringService?.mode === "dns" && !customDomain.trim()) return;
    addDraftMutation.mutate(deployImmediately);
  }

  if (!open) {
    return (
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
    );
  }

  const activeCap = configuringService
    ? capByProvider.get(configuringService.provider)
    : undefined;
  const isSearchMode = query.trim().length > 0 && !activeCategory;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 px-3 pt-[8vh] backdrop-blur-xs sm:px-4"
        onClick={() => onOpenChange(false)}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add to Infra Board"
          onKeyDown={handlePaletteKeyDown}
          onClick={(e) => e.stopPropagation()}
          className={`sf-scene-in w-full overflow-hidden rounded-2xl border border-sf-line-strong bg-sf-popover shadow-[0_28px_72px_-20px_rgba(0,0,0,0.58)] ${
            detectStepCategory || configuringService ? "max-w-xl" : "max-w-lg"
          }`}
        >
          {detectStepCategory ? (
            /* Step 1.5: Auto-detected monorepo & multi-repo apps selector */
            <RepoAppPicker
              intent={detectStepCategory}
              data={detectedAppsQuery.data}
              isLoading={detectedAppsQuery.isLoading}
              isFetching={detectedAppsQuery.isFetching}
              onRefresh={() => void detectedAppsQuery.refetch()}
              onBack={() => {
                setDetectStepCategory(null);
                setActiveIndex(0);
              }}
              onClose={() => onOpenChange(false)}
              onSelectApp={handleSelectDetectedApp}
              onConfigureManually={() => {
                const cat = detectStepCategory;
                setSelectedDetectedApp(null);
                setDetectStepCategory(null);
                setActiveCategory(cat);
                setQuery("");
                setActiveIndex(0);
              }}
              capByProvider={capByProvider}
            />
          ) : configuringService ? (
            /* Step 2A: Configure Service + Build Presets + Encrypted .env Editor */
            <form
              autoComplete="off"
              onSubmit={(e) => handleServiceSubmit(e, false)}
              className="sf-step-forward max-h-[84dvh] overflow-y-auto p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setConfiguringService(null)}
                    aria-label="Back"
                    className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-sf-line bg-sf-control text-muted-foreground transition-colors hover:border-sf-line-strong hover:text-foreground"
                  >
                    <ArrowLeft className="size-3.5" aria-hidden />
                  </button>
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-sf-line bg-sf-elevated text-foreground">
                    <ServiceItemIcon spec={configuringService} className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                      {configuringService.title}
                    </h2>
                    <p className="truncate text-xs text-muted-foreground">
                      {selectedDetectedApp
                        ? `${selectedDetectedApp.rootDirectory === "." ? "./" : selectedDetectedApp.rootDirectory} · ${selectedDetectedApp.frameworkLabel}`
                        : configuringService.subtitle}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  aria-label="Close"
                  className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>

              {/* Single-provider readiness strip */}
              <div className="mt-4">
                {activeCap && !activeCap.connected ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-warn/30 bg-status-warn/10 px-3 py-2 text-xs">
                    <span className="inline-flex items-center gap-2 text-foreground">
                      <Plug className="size-3.5 text-status-warn" aria-hidden />
                      Connect{" "}
                      {PROVIDER_NAMES[configuringService.provider] ??
                        configuringService.provider}{" "}
                      to deploy
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      onClick={() =>
                        setUpgradeProvider({ provider: configuringService.provider })
                      }
                    >
                      Connect
                    </Button>
                  </div>
                ) : activeCap && !activeCap.hasDeployProfile ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-warn/30 bg-status-warn/10 px-3 py-2 text-xs">
                    <span className="inline-flex items-center gap-2 text-foreground">
                      <ShieldAlert className="size-3.5 text-status-warn" aria-hidden />
                      {activeCap.displayName} is in Monitor mode
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      onClick={() =>
                        setUpgradeProvider({
                          provider: configuringService.provider,
                          replaceConnectionId: activeCap.connectionId ?? undefined,
                        })
                      }
                    >
                      Upgrade to Deploy
                    </Button>
                  </div>
                ) : activeCap ? (
                  <div className="space-y-1.5">
                    <p className="flex items-center gap-1.5 text-xs text-status-ok">
                      <Check className="size-3.5" aria-hidden />
                      Deploys directly into {activeCap.displayName}
                    </p>
                    {(configuringService.provider === "railway" ||
                      configuringService.provider === "render") &&
                    existingNodes.some(
                      (n) => n.provider === configuringService.provider,
                    ) ? (
                      <p className="text-xs text-muted-foreground">
                        Shares the same{" "}
                        {PROVIDER_NAMES[configuringService.provider] ??
                          configuringService.provider}{" "}
                        project as{" "}
                        <span className="font-mono text-foreground">
                          {
                            existingNodes.find(
                              (n) => n.provider === configuringService.provider,
                            )?.label
                          }
                        </span>
                        .
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="mt-4 space-y-3.5">
                {/* Repository selector (supports multi-repo projects) */}
                {configuringService.mode === "repo" && effectiveRepos.length > 0 ? (
                  effectiveRepos.length > 1 ? (
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7.5rem]">
                      <div>
                        <Label htmlFor="palette-repo-select" className="mb-1.5">
                          Repository
                        </Label>
                        <Select
                          value={selectedRepo}
                          onValueChange={(val) => {
                            setSelectedRepo(val);
                            const matched = effectiveRepos.find(
                              (r) => r.repoFullName === val,
                            );
                            if (matched) setSelectedBranch(matched.defaultBranch);
                          }}
                        >
                          <SelectTrigger id="palette-repo-select" size="md">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {effectiveRepos.map((r) => (
                              <SelectItem key={r.repoFullName} value={r.repoFullName}>
                                {r.repoFullName}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label htmlFor="palette-branch-input" className="mb-1.5">
                          Branch
                        </Label>
                        <Input
                          id="palette-branch-input"
                          value={selectedBranch}
                          onChange={(e) => setSelectedBranch(e.target.value)}
                          placeholder="main"
                          className="font-mono text-xs"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-sf-line bg-sf-inset px-3 py-2 font-mono text-xs text-muted-foreground">
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <GitBranch
                          className="size-3.5 shrink-0 text-foreground"
                          aria-hidden
                        />
                        <span className="truncate text-foreground">{selectedRepo}</span>
                        <span className="shrink-0">· {selectedBranch || "main"}</span>
                      </span>
                      {selectedDetectedApp ? (
                        <Badge variant="neutral" size="sm">
                          {selectedDetectedApp.frameworkLabel}
                        </Badge>
                      ) : null}
                    </div>
                  )
                ) : null}

                <div
                  className={
                    configuringService.mode === "database" ||
                    configuringService.mode === "cache" ||
                    configuringService.provider === "render"
                      ? "grid gap-3 sm:grid-cols-2"
                      : ""
                  }
                >
                  <div>
                    <Label htmlFor="palette-svc-name" className="mb-1.5">
                      Service name
                    </Label>
                    <Input
                      id="palette-svc-name"
                      required
                      autoFocus
                      value={serviceName}
                      onChange={(e) => setServiceName(e.target.value)}
                      placeholder={`${projectSlug}-${configuringService.defaultSuffix}`}
                    />
                  </div>
                  {configuringService.mode === "database" ||
                  configuringService.mode === "cache" ||
                  configuringService.provider === "render" ? (
                    <div>
                      <Label htmlFor="palette-svc-region" className="mb-1.5">
                        Region
                      </Label>
                      <Input
                        id="palette-svc-region"
                        value={region}
                        onChange={(e) => setRegion(e.target.value)}
                        placeholder={configuringService.defaultRegion}
                        className="font-mono text-xs"
                      />
                    </div>
                  ) : null}
                </div>

                {configuringService.mode === "docker" ? (
                  <div>
                    <Label htmlFor="palette-docker-image" className="mb-1.5">
                      Container image
                    </Label>
                    <Input
                      id="palette-docker-image"
                      required
                      value={dockerImage}
                      onChange={(e) => setDockerImage(e.target.value)}
                      placeholder="ghcr.io/org/service:latest"
                      className="font-mono text-xs"
                    />
                  </div>
                ) : null}

                {configuringService.mode === "dns" ? (
                  <div>
                    <Label htmlFor="palette-dns-domain" className="mb-1.5">
                      Custom domain hostname
                    </Label>
                    <Input
                      id="palette-dns-domain"
                      required
                      value={customDomain}
                      onChange={(e) => setCustomDomain(e.target.value)}
                      placeholder="app.yourdomain.com"
                      className="font-mono text-xs"
                    />
                  </div>
                ) : null}

                {/* Build & output settings (auto-filled from detector, collapsible when detected) */}
                {configuringService.mode === "repo" ? (
                  <div className="overflow-hidden rounded-lg border border-sf-line-strong bg-sf-inset">
                    <button
                      type="button"
                      onClick={() => setShowBuildSettings((v) => !v)}
                      className="flex h-9 w-full cursor-pointer items-center justify-between gap-2 px-3 text-left text-[13px] transition-colors hover:bg-sf-hover"
                    >
                      <span className="inline-flex min-w-0 items-center gap-2 font-medium text-foreground">
                        <span className="shrink-0">Build &amp; output settings</span>
                        <span className="truncate font-mono text-xs font-normal text-muted-foreground">
                          {rootDirectory || "./"}
                          {buildCommand ? ` · ${buildCommand}` : ""}
                        </span>
                      </span>
                      <ChevronDown
                        className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${
                          showBuildSettings ? "rotate-180" : ""
                        }`}
                        aria-hidden
                      />
                    </button>

                    {showBuildSettings ? (
                      <div className="grid gap-3 border-t border-sf-line p-3 sm:grid-cols-2">
                        <div>
                          <Label htmlFor="palette-root-dir" className="mb-1.5">
                            Root directory
                          </Label>
                          <Input
                            id="palette-root-dir"
                            size="sm"
                            value={rootDirectory}
                            onChange={(e) => setRootDirectory(e.target.value)}
                            placeholder={
                              configuringService.kind === "frontend"
                                ? "apps/web"
                                : "apps/api"
                            }
                            className="font-mono text-xs"
                          />
                        </div>
                        <div>
                          <Label htmlFor="palette-framework" className="mb-1.5">
                            Framework preset
                          </Label>
                          <Input
                            id="palette-framework"
                            size="sm"
                            value={framework}
                            onChange={(e) => setFramework(e.target.value)}
                            placeholder="nextjs, nitro, hono…"
                            className="font-mono text-xs"
                          />
                        </div>
                        <div>
                          <Label htmlFor="palette-install-cmd" className="mb-1.5">
                            Install command
                          </Label>
                          <Input
                            id="palette-install-cmd"
                            size="sm"
                            value={installCommand}
                            onChange={(e) => setInstallCommand(e.target.value)}
                            placeholder="pnpm install"
                            className="font-mono text-xs"
                          />
                        </div>
                        <div>
                          <Label htmlFor="palette-build-cmd" className="mb-1.5">
                            Build command
                          </Label>
                          <Input
                            id="palette-build-cmd"
                            size="sm"
                            value={buildCommand}
                            onChange={(e) => setBuildCommand(e.target.value)}
                            placeholder="pnpm build"
                            className="font-mono text-xs"
                          />
                        </div>
                        <div>
                          <Label htmlFor="palette-output-dir" className="mb-1.5">
                            Output directory
                          </Label>
                          <Input
                            id="palette-output-dir"
                            size="sm"
                            value={outputDirectory}
                            onChange={(e) => setOutputDirectory(e.target.value)}
                            placeholder=".next, .output, dist"
                            className="font-mono text-xs"
                          />
                        </div>
                        <div>
                          <Label htmlFor="palette-start-cmd" className="mb-1.5">
                            Start command
                          </Label>
                          <Input
                            id="palette-start-cmd"
                            size="sm"
                            value={startCommand}
                            onChange={(e) => setStartCommand(e.target.value)}
                            placeholder="pnpm start"
                            className="font-mono text-xs"
                          />
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Environment variables + paste .env contents */}
                {configuringService.mode === "repo" ||
                configuringService.mode === "docker" ? (
                  <EnvVarsEditor
                    rows={envRows}
                    onChange={setEnvRows}
                    envHints={currentEnvHints}
                  />
                ) : null}

                {wireableNodes.length > 0 &&
                configuringService.kind !== "database" &&
                configuringService.kind !== "cache" ? (
                  <div>
                    <Label className="mb-1.5">Auto-wire env outputs from board</Label>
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
                            <BrandMark
                              id={n.provider as BrandMarkId}
                              className="size-3"
                            />
                            <span>{n.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-sf-line pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                >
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
                    !activeCap?.hasDeployProfile ||
                    (configuringService.mode === "docker" && !dockerImage.trim()) ||
                    (configuringService.mode === "dns" && !customDomain.trim())
                  }
                  onClick={(e) => handleServiceSubmit(e, true)}
                >
                  <Rocket className="size-3.5" aria-hidden />
                  {addDraftMutation.isPending ? "Deploying…" : "Add & Deploy"}
                </Button>
              </div>
            </form>
          ) : configuringBlueprint ? (
            /* Step 2B: Compact Stack Starter Form */
            <div className="sf-step-forward p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setConfiguringBlueprint(null)}
                    aria-label="Back to create menu"
                    className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-sf-line bg-sf-control text-muted-foreground transition-colors hover:border-sf-line-strong hover:text-foreground"
                  >
                    <ArrowLeft className="size-3.5" aria-hidden />
                  </button>
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-sf-line bg-sf-elevated text-foreground">
                    <Layers className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                      {configuringBlueprint.title}
                    </h2>
                    <p className="truncate text-xs text-muted-foreground">
                      {configuringBlueprint.subtitle}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  aria-label="Close"
                  className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>

              <div className="mt-4 space-y-3.5">
                <div className="grid gap-3 sm:grid-cols-2">
                  {configuringBlueprint.id !== "nextjs_postgres" ? (
                    <div>
                      <Label className="mb-1.5">Backend host</Label>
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
                    <Label className="mb-1.5">Postgres database</Label>
                    <Select
                      value={bpDb}
                      onValueChange={(v) =>
                        setBpDb(v as "neon" | "supabase" | "railway" | "render")
                      }
                    >
                      <SelectTrigger size="sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="neon">Neon Postgres</SelectItem>
                        <SelectItem value="supabase">Supabase Postgres</SelectItem>
                        <SelectItem value="railway">Railway Postgres</SelectItem>
                        <SelectItem value="render">Render Postgres</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {configuringBlueprint.id !== "api_postgres_redis" ? (
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                    <input
                      type="checkbox"
                      checked={bpRedis}
                      onChange={(e) => setBpRedis(e.target.checked)}
                      className="size-3.5 accent-accent"
                    />
                    Include Redis cache &amp; wire REDIS_URL automatically
                  </label>
                ) : null}

                {bpRedis || configuringBlueprint.id === "api_postgres_redis" ? (
                  <div>
                    <Label className="mb-1.5">Redis / Key-Value cache</Label>
                    <Select
                      value={bpCache}
                      onValueChange={(v) =>
                        setBpCache(v as "upstash" | "railway" | "render")
                      }
                    >
                      <SelectTrigger size="sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="upstash">Upstash Redis</SelectItem>
                        <SelectItem value="railway">Railway Redis</SelectItem>
                        <SelectItem value="render">Render Key Value</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}
              </div>

              <div className="mt-5 flex items-center justify-end gap-2 border-t border-sf-line pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="accent"
                  size="sm"
                  disabled={applyBlueprintMutation.isPending}
                  onClick={() => applyBlueprintMutation.mutate()}
                >
                  <Layers className="size-3.5" aria-hidden />
                  {applyBlueprintMutation.isPending
                    ? "Staging…"
                    : "Stage stack on board"}
                </Button>
              </div>
            </div>
          ) : (
            /* Step 1: Smart-Search Command Palette & Provider Picker */
            <div>
              {/* Top search bar with clean bottom separation */}
              <div className="border-b border-sf-line p-3">
                <div className="flex h-11 items-center gap-2 rounded-xl border border-sf-line-strong bg-sf-control px-3 transition-colors focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20">
                  {activeCategory ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          selectedDetectedApp &&
                          (activeCategory === "web_app" ||
                            activeCategory === "api_worker")
                        ) {
                          setDetectStepCategory(activeCategory);
                          setActiveCategory(null);
                        } else {
                          setActiveCategory(null);
                          setSelectedDetectedApp(null);
                        }
                        setQuery("");
                        setActiveIndex(0);
                      }}
                      className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-sf-line bg-sf-elevated px-2 text-xs font-medium text-foreground transition-colors hover:border-sf-line-strong"
                    >
                      <ArrowLeft className="size-3" aria-hidden />
                      <span>{CATEGORY_LABELS[activeCategory]}</span>
                    </button>
                  ) : (
                    <Search
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                  )}
                  <input
                    ref={inputRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={
                      selectedDetectedApp
                        ? `Choose host for ${selectedDetectedApp.rootDirectory === "." ? selectedDetectedApp.name : selectedDetectedApp.rootDirectory}…`
                        : activeCategory
                          ? `Filter ${CATEGORY_LABELS[activeCategory].toLowerCase()}…`
                          : "Search or pick what to add…"
                    }
                    aria-label="Search or pick what to add"
                    className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
                  />
                  {query ? (
                    <button
                      type="button"
                      onClick={() => {
                        setQuery("");
                        inputRef.current?.focus();
                      }}
                      aria-label="Clear search"
                      className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                    >
                      <X className="size-3.5" aria-hidden />
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Selected detected app context bar when choosing a hosting provider */}
              {selectedDetectedApp &&
              (activeCategory === "web_app" || activeCategory === "api_worker") ? (
                <div className="mx-3 mt-3 flex items-center justify-between gap-2 rounded-lg border border-sf-line bg-sf-inset px-3 py-2 text-xs">
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <GitBranch
                      className="size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <span className="truncate font-mono font-medium text-foreground">
                      {selectedDetectedApp.rootDirectory === "."
                        ? selectedDetectedApp.repoFullName
                        : selectedDetectedApp.rootDirectory}
                    </span>
                    <Badge variant="neutral" size="sm">
                      {selectedDetectedApp.frameworkLabel}
                    </Badge>
                    {selectedDetectedApp.suggestedRoute ? (
                      <span className="font-mono text-muted-foreground">
                        {selectedDetectedApp.suggestedRoute}
                      </span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setDetectStepCategory(activeCategory);
                      setActiveCategory(null);
                      setQuery("");
                    }}
                    className="shrink-0 cursor-pointer font-medium text-muted-foreground transition-colors hover:text-foreground"
                  >
                    Change
                  </button>
                </div>
              ) : (activeCategory === "web_app" || activeCategory === "api_worker") &&
                effectiveRepos.length > 0 ? (
                <div className="mx-3 mt-3 flex items-center justify-between gap-2 rounded-lg border border-sf-line bg-sf-inset px-3 py-2 font-mono text-xs text-muted-foreground">
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <GitBranch
                      className="size-3 shrink-0 text-foreground"
                      aria-hidden
                    />
                    <span className="truncate text-foreground">
                      {effectiveRepos.length === 1
                        ? effectiveRepos[0]!.repoFullName
                        : `${effectiveRepos.length} repositories attached`}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setDetectStepCategory(activeCategory);
                      setActiveCategory(null);
                    }}
                    className="shrink-0 cursor-pointer font-sans font-medium text-foreground transition-colors hover:underline"
                  >
                    Detect apps
                  </button>
                </div>
              ) : null}

              {/* Scrollable option list with generous top padding above the first option */}
              <div className="max-h-[min(30rem,62dvh)] overflow-y-auto px-2.5 pt-3 pb-2.5">
                {activeCategory === "existing" && linkableQuery.isLoading ? (
                  <div className="space-y-1.5 px-1 py-2">
                    <div className="h-12 animate-pulse rounded-xl bg-sf-chip" />
                    <div className="h-12 animate-pulse rounded-xl bg-sf-chip" />
                  </div>
                ) : results.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
                    <span className="flex size-9 items-center justify-center rounded-xl border border-sf-line bg-sf-elevated text-muted-foreground">
                      <Search className="size-4" aria-hidden />
                    </span>
                    <p className="mt-3 text-[13px] font-medium text-foreground">
                      {activeCategory === "existing"
                        ? "No unlinked services found"
                        : `No match for "${query}"`}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {activeCategory === "existing"
                        ? "Connect a provider under Connections and sync to link live services."
                        : "Try Web App, Postgres, Redis, Vercel, Railway, Docker, or Domain."}
                    </p>
                  </div>
                ) : (
                  <ul role="listbox" aria-label="Add options" className="space-y-1">
                    {results.map((row, idx) => {
                      const selected = idx === activeIndex;
                      const showParentHeader =
                        isSearchMode &&
                        "parentLabel" in row &&
                        Boolean(row.parentLabel);

                      const title =
                        row.kind === "category"
                          ? row.title
                          : row.kind === "service"
                            ? row.spec.title
                            : row.kind === "blueprint"
                              ? row.blueprint.title
                              : row.resource.name;

                      const subtitle =
                        row.kind === "category"
                          ? row.subtitle
                          : row.kind === "service"
                            ? row.spec.subtitle
                            : row.kind === "blueprint"
                              ? row.blueprint.subtitle
                              : `${PROVIDER_NAMES[row.resource.provider] ?? row.resource.provider} · ${row.resource.kind}`;

                      const isRecommendedHost =
                        row.kind === "service" &&
                        Boolean(
                          selectedDetectedApp?.recommendedProviders[0] ===
                            row.spec.provider,
                        );

                      return (
                        <li key={row.key} role="option" aria-selected={selected}>
                          <button
                            ref={(el) => {
                              if (el) itemRefs.current.set(row.key, el);
                              else itemRefs.current.delete(row.key);
                            }}
                            type="button"
                            disabled={
                              row.kind === "existing" && linkExistingMutation.isPending
                            }
                            onMouseEnter={() => setActiveIndex(idx)}
                            onClick={() => handleSelectRow(row)}
                            className={`group flex w-full cursor-pointer flex-col rounded-xl px-2.5 py-2.5 text-left transition-colors duration-150 ${
                              selected
                                ? "bg-sf-elevated text-foreground ring-1 ring-sf-line-strong"
                                : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                            }`}
                          >
                            {showParentHeader && "parentLabel" in row ? (
                              <span
                                className={`mb-1.5 block text-xs font-medium ${
                                  selected
                                    ? "text-foreground/80"
                                    : "text-muted-foreground/80"
                                }`}
                              >
                                {row.parentLabel}
                              </span>
                            ) : null}

                            <div className="flex w-full items-center justify-between gap-3">
                              <span className="flex min-w-0 items-center gap-3">
                                <span
                                  className={`flex size-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                                    selected
                                      ? "border-sf-line-strong bg-sf-panel text-foreground"
                                      : "border-sf-line bg-sf-control text-muted-foreground group-hover:text-foreground"
                                  }`}
                                >
                                  {row.kind === "category" ? (
                                    <CategoryIcon
                                      categoryId={row.categoryId}
                                      className="size-4"
                                    />
                                  ) : row.kind === "service" ? (
                                    <ServiceItemIcon
                                      spec={row.spec}
                                      className="size-4"
                                    />
                                  ) : row.kind === "blueprint" ? (
                                    <Layers className="size-4" aria-hidden />
                                  ) : (
                                    <BrandMark
                                      id={row.resource.provider as BrandMarkId}
                                      className="size-4"
                                    />
                                  )}
                                </span>

                                <span className="min-w-0">
                                  <span className="flex items-center gap-2">
                                    <span
                                      className={`block truncate text-[13.5px]/snug font-medium transition-colors ${
                                        selected
                                          ? "text-foreground"
                                          : "text-foreground/90"
                                      }`}
                                    >
                                      {title}
                                    </span>
                                    {isRecommendedHost ? (
                                      <Badge variant="neutral" size="sm">
                                        Recommended
                                      </Badge>
                                    ) : null}
                                  </span>
                                  <span className="mt-0.5 block truncate text-xs/snug text-muted-foreground">
                                    {subtitle}
                                  </span>
                                </span>
                              </span>

                              <span className="flex shrink-0 items-center gap-2">
                                {row.kind === "category" ||
                                row.kind === "blueprint" ||
                                (row.kind === "service" &&
                                  !activeCategory &&
                                  !isSearchMode) ? (
                                  <ProviderIconStack
                                    providers={row.providers}
                                    capByProvider={capByProvider}
                                    selected={selected}
                                  />
                                ) : row.kind === "service" && row.connected ? (
                                  <span
                                    title={
                                      row.deployReady
                                        ? "Connected & ready to deploy"
                                        : "Connected (Monitor mode)"
                                    }
                                    className={`size-1.5 rounded-full ${
                                      row.deployReady
                                        ? "bg-status-ok"
                                        : "bg-status-warn"
                                    }`}
                                  />
                                ) : null}

                                {row.kind === "existing" ? (
                                  <span className="rounded-md border border-sf-line bg-sf-control px-2 py-0.5 font-mono text-xs text-muted-foreground">
                                    Link
                                  </span>
                                ) : row.hasChildren ? (
                                  <ChevronRight
                                    className={`size-4 transition-colors ${
                                      selected
                                        ? "text-foreground"
                                        : "text-muted-foreground/65"
                                    }`}
                                    aria-hidden
                                  />
                                ) : null}
                              </span>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Minimal keyboard hints footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-sf-line bg-sf-inset px-3.5 py-2 text-xs text-muted-foreground">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <kbd className="inline-flex size-5 items-center justify-center rounded-md border border-sf-line bg-sf-control font-mono text-xs text-foreground/80">
                      ↑
                    </kbd>
                    <kbd className="inline-flex size-5 items-center justify-center rounded-md border border-sf-line bg-sf-control font-mono text-xs text-foreground/80">
                      ↓
                    </kbd>
                    <span>Move</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <kbd className="inline-flex h-5 items-center rounded-md border border-sf-line bg-sf-control px-1.5 font-mono text-xs text-foreground/80">
                      Enter
                    </kbd>
                    <span>Select</span>
                  </span>
                  {activeCategory ? (
                    <span className="inline-flex items-center gap-1">
                      <kbd className="inline-flex h-5 items-center rounded-md border border-sf-line bg-sf-control px-1.5 font-mono text-xs text-foreground/80">
                        ⌫
                      </kbd>
                      <span>Back</span>
                    </span>
                  ) : null}
                </div>
                <kbd className="inline-flex h-5 items-center rounded-md border border-sf-line bg-sf-control px-1.5 font-mono text-xs text-foreground/80">
                  Esc
                </kbd>
              </div>
            </div>
          )}
        </div>
      </div>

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
