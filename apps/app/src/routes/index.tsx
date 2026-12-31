import type { AiModelId, AiModelTier, AiReviewMode } from "@stepfield/contracts/ai";
import { StepfieldMark } from "@stepfield/ui/logo";
import { Skeleton, toast } from "@stepfield/ui";
import { Popover, PopoverContent, PopoverTrigger } from "@stepfield/ui/popover";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Check, ChevronDown, Lock, Plus, Rocket, Server } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { MatrixLoader } from "~/components/chat-blocks";
import { WorkspaceLink } from "~/components/workspace-link";
import { previewEnabled, previewStore } from "~/lib/chat-preview";
import { ChatComposer, ChatTextarea } from "~/components/chat-composer";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { buildProjectPath, buildWorkspacePath } from "~/lib/workspace-routes";
import { pendingChatPromptKey } from "./-chat-detail";

export const Route = createFileRoute("/")({
  component: OverviewPage,
});

const AI_MODES: ReadonlyArray<{
  id: AiModelId;
  label: string;
  description: string;
  tier: AiModelTier;
}> = [
  {
    id: "gemini-flash",
    label: "Fast",
    description: "Quick lookups and summaries",
    tier: "fast",
  },
  {
    id: "claude-sonnet",
    label: "Standard",
    description: "Balanced multi-tool analysis",
    tier: "standard",
  },
  {
    id: "claude-sonnet-high",
    label: "Deep",
    description: "Thorough root-cause reasoning",
    tier: "deep",
  },
];

const REVIEW_MODES: ReadonlyArray<{
  id: AiReviewMode;
  label: string;
  description: string;
}> = [
  {
    id: "inspect",
    label: "Read-Only Inspect",
    description: "Inspect telemetry, logs, and deploys",
  },
  {
    id: "request_review",
    label: "Request Review",
    description: "Confirm every read-only query plan",
  },
  {
    id: "triage",
    label: "Incident Triage",
    description: "Correlate errors and recent commits",
  },
];

const QUICK_INSERTS = [
  { label: "@project", value: "@project ", hint: "Reference a project" },
  { label: "@deployment", value: "@deployment ", hint: "Attach latest deployment" },
  { label: "@incident", value: "@incident ", hint: "Inspect open incident" },
  { label: "@logs", value: "@logs ", hint: "Query recent runtime logs" },
  { label: "/diagnose", value: "/diagnose ", hint: "Run root-cause check" },
  { label: "/compare", value: "/compare ", hint: "Compare last two releases" },
] as const;

const PRESET_PROMPTS = [
  {
    label: "Why did the last deploy fail?",
    prompt: "Check the latest failed deployments and correlate the root-cause commit and logs.",
  },
  {
    label: "Summarize open incidents",
    prompt: "Summarize all open incidents and impacted services across my connected providers.",
  },
  {
    label: "Find slow or failing routes",
    prompt:
      "Identify endpoints with elevated p95 latency or 5xx error spikes over the last 7 days.",
  },
  {
    label: "Check provider health",
    prompt: "Audit service status and connection health across all providers in this workspace.",
  },
  {
    label: "Compare last two releases",
    prompt:
      "Compare the last two deployments and highlight any new error logs or latency regressions.",
  },
] as const;

const CHART_TOOLTIP_STYLE = {
  backgroundColor: "var(--sf-popover)",
  border: "1px solid var(--sf-line-strong)",
  borderRadius: "8px",
  fontSize: 12,
  color: "var(--foreground)",
  boxShadow: "0 10px 24px -8px rgba(0, 0, 0, 0.32)",
};

const CHART_AXIS_TICK = {
  fill: "var(--muted-foreground)",
  fontSize: 12,
};

function getFirstName(name?: string | null, email?: string | null): string {
  const trimmed = name?.trim();
  if (trimmed) {
    return trimmed.split(/\s+/)[0] ?? trimmed;
  }
  const handle = email?.split("@")[0]?.trim();
  if (handle) {
    return handle.charAt(0).toUpperCase() + handle.slice(1);
  }
  return "there";
}

export function OverviewPage() {
  const chartUid = useId().replace(/:/g, "");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: session } = authClient.useSession();
  const { data: orgs } = authClient.useListOrganizations();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const activeOrg = orgs?.find((o) => o.id === orgId) ?? null;
  const activeSlug = activeOrg?.slug ?? "";

  const projectsQuery = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => api.listProjects(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const creditsQuery = useQuery({
    queryKey: ["ai-credits", orgId],
    queryFn: () => api.getAiCredits(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const projectList = projectsQuery.data?.items ?? [];

  const [prompt, setPrompt] = useState("");
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [modelId, setModelId] = useState<AiModelId>("claude-sonnet");
  const [reviewModeId, setReviewModeId] = useState<AiReviewMode>("inspect");

  const [attachOpen, setAttachOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [showPulse, setShowPulse] = useState(false);
  const [wide, setWide] = useState(false);

  useEffect(() => {
    const viewport = window.matchMedia("(min-width: 40rem)");
    const sync = () => setWide(viewport.matches);
    sync();
    viewport.addEventListener("change", sync);
    return () => viewport.removeEventListener("change", sync);
  }, []);
  const [launching, setLaunching] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setSelectedProjectId(null);
    setShowPulse(false);
  }, [orgId]);

  const activeProject = projectList.find((p) => p.id === selectedProjectId) ?? null;
  const scopedProjectId = activeProject?.id ?? null;

  const analyticsQuery = useQuery({
    queryKey: ["overview-pulse", orgId, scopedProjectId ?? "all"],
    queryFn: () => api.getAnalyticsSummary("7d", scopedProjectId, orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const createChatMutation = useMutation({
    mutationFn: async (initialPrompt: string) => {
      setLaunching(true);
      if (!orgId || !session?.user) throw new Error("Select a workspace to start a chat.");
      const input = { projectId: scopedProjectId, modelId, reviewMode: reviewModeId };
      const chat = previewEnabled
        ? previewStore(orgId, session.user.id).create(input, initialPrompt)
        : await api.createAiChat(input, orgId);
      return { chat, initialPrompt };
    },
    onSuccess: ({ chat, initialPrompt }) => {
      // Pre-seed React Query cache so the active chat renders immediately with zero skeleton flash
      queryClient.setQueryData(["ai-chat", orgId, chat.id, session?.user.id], {
        chat,
        messages: [],
      });
      if (typeof window !== "undefined") {
        window.sessionStorage.setItem(
          pendingChatPromptKey(chat.id),
          JSON.stringify({
            content: initialPrompt,
            modelId,
            reviewMode: reviewModeId,
            projectId: scopedProjectId,
            fromOverview: true,
          }),
        );
      }
      setPrompt("");
      void queryClient.invalidateQueries({
        queryKey: [previewEnabled ? "preview-chats" : "ai-chats", orgId],
      });
      const href = activeSlug
        ? buildWorkspacePath(activeSlug, `chats/${chat.id}`)
        : `/chats/${chat.id}`;
      // Allow the overview hero & cards to glide out before switching to the active chat canvas
      window.setTimeout(() => {
        void navigate({ href });
      }, 130);
    },
    onError: (err) => {
      setLaunching(false);
      toast.error("Could not start AI chat", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const summary = analyticsQuery.data;

  const deploymentSeries = useMemo(() => {
    const pts = summary?.series.deployments ?? [];
    return pts.map((p) => ({
      label: p.label,
      total: p.ready + p.error + p.building,
      ready: p.ready,
      error: p.error,
      building: p.building,
    }));
  }, [summary?.series.deployments]);

  const hasDeploySignal = deploymentSeries.some((p) => p.total > 0);
  const totalDeployments = summary?.kpis.totalDeployments ?? 0;
  const deploySuccessRate = summary?.kpis.deploySuccessRate ?? null;
  const onlineServices = summary?.kpis.onlineServices ?? 0;
  const totalServices = summary?.kpis.totalServices ?? 0;
  const onlinePct = totalServices > 0 ? Math.round((onlineServices / totalServices) * 100) : 0;
  const openIncidents = summary?.kpis.openIncidents ?? 0;
  const uptimePct = summary?.kpis.uptimePct ?? null;

  const firstName = useMemo(
    () => getFirstName(session?.user?.name, session?.user?.email),
    [session?.user?.name, session?.user?.email],
  );

  const activeModel = AI_MODES.find((m) => m.id === modelId) ?? AI_MODES[1]!;
  const activeReviewMode =
    REVIEW_MODES.find((item) => item.id === reviewModeId) ?? REVIEW_MODES[0]!;
  const allowedTiers = (!previewEnabled && creditsQuery.data?.allowedModelTiers) || [
    "fast",
    "standard",
    "deep",
  ];
  const remainingCredits = creditsQuery.data?.remaining;

  const hasPrompt = prompt.trim().length > 0;

  const deploymentsHref = activeSlug
    ? activeProject
      ? buildProjectPath(activeSlug, activeProject.slug, "deployments")
      : buildWorkspacePath(activeSlug, "deployments")
    : "/deployments";

  function insertToken(token: string) {
    setAttachOpen(false);
    setPrompt((prev) => {
      const sep = prev.length > 0 && !prev.endsWith(" ") ? " " : "";
      return `${prev}${sep}${token}`;
    });
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }

  function applyPreset(presetPrompt: string) {
    setPrompt(presetPrompt);
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }

  function handleSubmit() {
    const trimmed = prompt.trim();
    if (!trimmed) {
      textareaRef.current?.focus();
      return;
    }
    if (createChatMutation.isPending) return;
    createChatMutation.mutate(trimmed);
  }

  return (
    <div className="-mb-2 flex min-h-full min-w-0 flex-1 flex-col justify-between lg:-mb-3">
      {/* Centered Heading + Compact 2:1 Deployments & Services Pulse + Presets */}
      <div
        className={`mx-auto flex w-full max-w-2xl min-w-0 flex-1 flex-col items-center justify-center py-5 transition-all sm:px-1 sm:py-3 duration-200 ease-sf motion-reduce:transition-none ${
          launching
            ? "pointer-events-none -translate-y-3 scale-[0.985] opacity-0"
            : "translate-y-0 scale-100 opacity-100"
        }`}
      >
        <div className="flex w-full max-w-sm flex-col items-center text-center sm:hidden">
          <StepfieldMark size={32} className="mb-4 text-accent" />
          <h1 className="max-w-full text-2xl/8 font-medium tracking-tight wrap-anywhere">
            Hi, {firstName}
          </h1>
          <p className="mt-1 text-sm/5 text-muted-foreground">What would you like to inspect?</p>
          <button
            type="button"
            aria-expanded={showPulse}
            aria-controls="workspace-pulse"
            onClick={() => setShowPulse((open) => !open)}
            className="mt-7 flex w-full cursor-pointer items-center rounded-2xl border border-sf-line bg-sf-panel py-3 pr-3 transition-colors hover:bg-sf-panel-hover focus-visible:outline-2 focus-visible:outline-accent"
          >
            {analyticsQuery.isPending ? (
              <span className="sf-skeleton mx-3 h-10 flex-1 rounded-lg" aria-hidden />
            ) : !summary ? (
              <span className="flex-1 px-3 text-[13px] text-muted-foreground">
                Activity unavailable
              </span>
            ) : (
              <span className="grid min-w-0 flex-1 grid-cols-3 divide-x divide-sf-line">
                {[
                  { label: "Deploys · 7d", value: totalDeployments },
                  {
                    label: "Online",
                    value: totalServices ? `${onlineServices}/${totalServices}` : "—",
                  },
                  { label: "Open alerts", value: openIncidents },
                ].map(({ label, value }) => (
                  <span key={label} className="flex min-w-0 flex-col items-center gap-0.5 px-1">
                    <span className="text-xs/4 text-muted-foreground">{label}</span>
                    <span className="text-base/6 font-medium tabular-nums">{value}</span>
                  </span>
                ))}
              </span>
            )}
            <ChevronDown
              className={`size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${showPulse ? "rotate-180" : ""}`}
              aria-hidden
            />
            <span className="sr-only">{showPulse ? "Hide" : "Show"} activity details</span>
          </button>
        </div>
        <div className="mb-5 hidden flex-col items-center text-center sm:flex">
          <h1 className="text-[20px]/snug font-medium tracking-[-0.025em] text-foreground sm:text-[23px]/snug">
            What would you like to inspect, {firstName}?
          </h1>
          <p className="mt-1 max-w-md text-xs/relaxed text-muted-foreground">
            {activeProject
              ? `Read-only production pulse for ${activeProject.name} — ask below to trace deploys, logs, or incidents.`
              : `Read-only production pulse across ${projectList.length} project${projectList.length === 1 ? "" : "s"} in ${activeOrg?.name ?? "your workspace"}.`}
          </p>
        </div>

        {/* Compact 3-Column Bento Row (2:1 — Deployments Detected Graph + Online Services Card) */}
        <section
          id="workspace-pulse"
          aria-label="Workspace telemetry pulse"
          className={`w-full max-w-sm grid-cols-1 items-stretch gap-2.5 sm:mt-0 sm:grid sm:max-w-none md:grid-cols-3 ${showPulse ? "mt-2.5 grid" : "hidden"}`}
        >
          {/* 2 Columns: Total Deployments Detected Graph */}
          <div className="flex flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-3.5 md:col-span-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <Rocket className="size-3 shrink-0" aria-hidden />
                  <span>Deployments detected</span>
                </div>
                {analyticsQuery.isPending && !summary ? (
                  <div className="mt-1.5 flex items-center gap-2">
                    <Skeleton className="h-5 w-12 rounded-md" />
                    <Skeleton className="h-4 w-16 rounded-full" />
                  </div>
                ) : (
                  <div className="mt-1 flex flex-wrap items-baseline gap-1.5">
                    <span className="text-[19px]/none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
                      {summary ? totalDeployments : "—"}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      last {summary?.range ?? "7d"}
                    </span>
                    {deploySuccessRate !== null ? (
                      <span
                        className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-xs font-medium tabular-nums ${
                          deploySuccessRate < 90
                            ? "bg-status-alert/12 text-status-alert"
                            : "bg-status-ok/12 text-status-ok"
                        }`}
                      >
                        {deploySuccessRate}% ready
                      </span>
                    ) : null}
                  </div>
                )}
              </div>

              <WorkspaceLink
                href={deploymentsHref}
                className="shrink-0 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                View all
              </WorkspaceLink>
            </div>

            <div
              className={`mt-2.5 w-full ${!analyticsQuery.isPending && !hasDeploySignal ? "h-auto sm:h-22" : "h-22"}`}
            >
              {analyticsQuery.isPending && !summary ? (
                <Skeleton className="h-full w-full rounded-lg" />
              ) : !hasDeploySignal ? (
                <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-sf-line bg-sf-inset/40 px-3 py-2 text-center text-xs text-muted-foreground">
                  {summary
                    ? `No deployments in the last ${summary.range}.`
                    : "Deployment data unavailable."}
                </div>
              ) : (
                (wide || showPulse) && (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={deploymentSeries}
                      margin={{ top: 4, right: 4, left: -28, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id={`sf-ov-dep-${chartUid}`} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.28} />
                          <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid
                        stroke="var(--sf-line)"
                        strokeDasharray="3 3"
                        vertical={false}
                      />
                      <XAxis
                        dataKey="label"
                        tick={CHART_AXIS_TICK}
                        tickLine={false}
                        axisLine={false}
                        minTickGap={26}
                      />
                      <YAxis
                        tick={CHART_AXIS_TICK}
                        tickLine={false}
                        axisLine={false}
                        allowDecimals={false}
                        width={34}
                      />
                      <RechartsTooltip
                        contentStyle={CHART_TOOLTIP_STYLE}
                        labelStyle={{
                          color: "var(--foreground)",
                          fontWeight: 600,
                          marginBottom: 2,
                        }}
                        itemStyle={{ color: "var(--muted-foreground)" }}
                        formatter={(value) => [`${Number(value ?? 0)} deploys`, "Detected"]}
                      />
                      <Area
                        type="monotone"
                        dataKey="total"
                        stroke="var(--accent)"
                        strokeWidth={1.75}
                        fill={`url(#sf-ov-dep-${chartUid})`}
                        dot={false}
                        activeDot={{
                          r: 3,
                          fill: "var(--accent)",
                          stroke: "var(--sf-panel)",
                          strokeWidth: 2,
                        }}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1 px-1 text-xs/5 text-muted-foreground sm:hidden">
            <span>
              {!summary
                ? "Service data unavailable"
                : totalServices
                  ? `${onlineServices} of ${totalServices} services online`
                  : "No services yet"}
            </span>
            {uptimePct !== null && <span className="tabular-nums">{uptimePct}% uptime</span>}
          </div>

          {/* 1 Column: Services Online Accent Card with faded micro tech-box texture */}
          <div className="relative hidden flex-col justify-between overflow-hidden rounded-xl bg-accent p-3.5 text-accent-foreground sm:flex">
            <div aria-hidden="true" className="sf-tech-matrix-fade" />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-8 -right-8 size-24 rounded-full bg-white/12 blur-2xl"
            />

            <div className="relative flex items-center gap-1.5">
              <span className="flex size-5.5 shrink-0 items-center justify-center rounded-md bg-accent-foreground/14 text-accent-foreground">
                <Server className="size-3" aria-hidden />
              </span>
              <span className="truncate text-xs font-medium text-accent-foreground/90">
                Services online
              </span>
            </div>

            <div className="relative my-2.5">
              {analyticsQuery.isPending && !summary ? (
                <div className="space-y-2">
                  <Skeleton className="h-6 w-16 rounded-md bg-accent-foreground/20" />
                  <Skeleton className="h-1.5 w-full rounded-full bg-accent-foreground/15" />
                </div>
              ) : (
                <>
                  <div className="flex items-baseline gap-1">
                    <span className="text-[25px]/none font-semibold tracking-[-0.035em] tabular-nums">
                      {onlineServices}/{totalServices}
                    </span>
                    <span className="text-xs font-medium text-accent-foreground/80">online</span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-accent-foreground/20">
                    <div
                      className="h-full rounded-full bg-accent-foreground transition-[width] duration-300"
                      style={{ width: `${totalServices === 0 ? 0 : Math.max(6, onlinePct)}%` }}
                    />
                  </div>
                </>
              )}
            </div>

            <div className="relative flex flex-wrap items-center gap-1.5 text-xs">
              <span className="inline-flex shrink-0 items-center rounded-full bg-accent-foreground/15 px-2 py-0.5 font-medium tabular-nums text-accent-foreground">
                {uptimePct !== null
                  ? `${uptimePct}% uptime`
                  : totalServices > 0
                    ? "Healthy"
                    : "Ready"}
              </span>
              <span className="truncate text-accent-foreground/80">
                {openIncidents > 0
                  ? `${openIncidents} open alert${openIncidents === 1 ? "" : "s"}`
                  : totalServices > 0
                    ? "All healthy"
                    : "No services yet"}
              </span>
            </div>
          </div>
        </section>

        {/* Product-Specific Preset Prompt Pills */}
        <div
          aria-label="Quick prompts"
          className="sf-scroll-edges mt-3 flex w-full max-w-sm snap-x items-center gap-2 overflow-x-auto overscroll-x-contain py-1 [scrollbar-width:none] sm:mt-3.5 sm:max-w-none sm:flex-wrap sm:justify-center sm:gap-1.5 sm:overflow-visible sm:py-0"
        >
          {PRESET_PROMPTS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => applyPreset(preset.prompt)}
              className="inline-flex h-9 shrink-0 snap-start cursor-pointer items-center rounded-full border border-sf-line bg-sf-control px-3 text-[13px] text-muted-foreground transition-colors hover:border-sf-line-strong hover:bg-sf-hover hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:h-7 sm:px-2.5 sm:text-xs"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Bottom-Anchored Compact Recessed Dual-Layer AI Composer */}
      <div className="sticky bottom-0 z-10 mx-auto w-full max-w-2xl bg-sf-canvas pt-2 pb-[env(safe-area-inset-bottom)] sm:static sm:bg-transparent sm:px-1 sm:pt-0">
        <ChatComposer
          projects={projectList}
          projectId={scopedProjectId}
          onProjectChange={setSelectedProjectId}
          context={
            previewEnabled ? (
              <span className="flex h-8 shrink-0 items-center rounded-full border border-sf-line-strong bg-sf-elevated px-3 text-xs text-muted-foreground sm:h-7 sm:border-0 sm:bg-transparent sm:px-2">
                Preview · 0 credits
              </span>
            ) : remainingCredits !== undefined ? (
              <span className="px-2 font-mono text-xs tabular-nums text-muted-foreground/80">
                {remainingCredits} credits left
              </span>
            ) : null
          }
        >
          <div className="px-1.5">
            <ChatTextarea
              ref={textareaRef}
              value={prompt}
              disabled={createChatMutation.isPending}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (prompt.trim()) {
                    handleSubmit();
                  }
                }
              }}
              placeholder="Ask about your workspace…"
              aria-label="Ask anything, @ to mention, / for actions"
            />
          </div>

          {/* Compact Bottom Controls Row */}
          <div className="mt-1 flex items-center justify-between gap-1 sm:mt-1.5">
            <div className="flex items-center gap-0.5">
              <Popover open={attachOpen} onOpenChange={setAttachOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label="Add context or action"
                    className="flex size-8 cursor-pointer items-center justify-center rounded-full sm:size-7 text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <Plus className="size-4 sm:size-3.5" strokeWidth={1.85} aria-hidden />
                  </button>
                </PopoverTrigger>
                <PopoverContent side="top" align="start" sideOffset={8} className="w-56 p-1.5">
                  <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
                    Mention or action
                  </p>
                  <div className="mt-0.5 space-y-0.5">
                    {QUICK_INSERTS.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => insertToken(item.value)}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-sf-hover"
                      >
                        <span className="font-mono text-xs font-medium text-foreground">
                          {item.label}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">{item.hint}</span>
                      </button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>

              <Popover open={modelOpen} onOpenChange={setModelOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label="Select reasoning mode"
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-sf-chip px-2.5 text-[13px] font-medium text-foreground sm:h-7 sm:bg-transparent sm:px-2 sm:text-xs transition-colors hover:bg-sf-hover focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <MatrixLoader
                      state={createChatMutation.isPending ? "active" : "idle"}
                      pattern={activeModel.tier === "fast" ? "wave" : "orbit"}
                      size={13}
                      className="hidden text-accent min-[360px]:block"
                    />
                    <span>{activeModel.label}</span>
                    <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                  </button>
                </PopoverTrigger>
                <PopoverContent side="top" align="start" sideOffset={8} className="w-56 p-1.5">
                  <p className="px-2 py-1 text-xs font-medium text-muted-foreground">Mode</p>
                  <div className="mt-0.5 space-y-0.5">
                    {AI_MODES.map((opt) => {
                      const selected = opt.id === activeModel.id;
                      const locked = !allowedTiers.includes(opt.tier);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={locked}
                          onClick={() => {
                            setModelId(opt.id);
                            setModelOpen(false);
                          }}
                          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-sf-hover disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-medium text-foreground">
                              {opt.label}
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {opt.description}
                            </span>
                          </span>
                          {locked ? (
                            <span className="shrink-0 rounded-full border border-sf-line px-1.5 py-0.5 text-xs text-muted-foreground">
                              Pro
                            </span>
                          ) : selected ? (
                            <Check className="size-3.5 shrink-0 text-accent" aria-hidden />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </PopoverContent>
              </Popover>
            </div>

            <div className="flex items-center gap-1">
              <Popover open={reviewOpen} onOpenChange={setReviewOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label="Select execution review mode"
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-1.5 text-xs font-normal sm:h-7 sm:px-2 text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <Lock className="size-3 shrink-0" strokeWidth={1.75} aria-hidden />
                    <span className="hidden sm:inline">{activeReviewMode.label}</span>
                    <ChevronDown className="size-3 shrink-0 opacity-70" aria-hidden />
                  </button>
                </PopoverTrigger>
                <PopoverContent side="top" align="end" sideOffset={8} className="w-60 p-1.5">
                  <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
                    Review policy
                  </p>
                  <div className="mt-0.5 space-y-0.5">
                    {REVIEW_MODES.map((opt) => {
                      const selected = opt.id === reviewModeId;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setReviewModeId(opt.id);
                            setReviewOpen(false);
                          }}
                          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-sf-hover"
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-xs font-medium text-foreground">
                              {opt.label}
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {opt.description}
                            </span>
                          </span>
                          {selected ? (
                            <Check className="size-3.5 shrink-0 text-accent" aria-hidden />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </PopoverContent>
              </Popover>

              <button
                type="button"
                aria-label="Send prompt"
                disabled={createChatMutation.isPending}
                onClick={handleSubmit}
                className={`flex size-8 cursor-pointer items-center justify-center rounded-full sm:size-7 bg-foreground text-background transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60 ${
                  hasPrompt ? "opacity-100" : "opacity-85"
                }`}
              >
                {createChatMutation.isPending ? (
                  <MatrixLoader state="active" pattern="wave" size={13} />
                ) : (
                  <ArrowRight
                    className="size-4 -rotate-90 sm:size-3.5 sm:rotate-0"
                    strokeWidth={2.2}
                    aria-hidden
                  />
                )}
              </button>
            </div>
          </div>
        </ChatComposer>
      </div>
    </div>
  );
}
