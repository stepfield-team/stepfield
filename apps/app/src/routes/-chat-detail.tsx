import {
  AI_MODEL_CATALOG,
  getPlanContextWindow,
  type AiCitation,
  type AiMessage,
  type AiModelId,
  type AiModelTier,
  type AiReviewMode,
} from "@stepfield/contracts/ai";
import { Button, Skeleton, toast } from "@stepfield/ui";
import { Popover, PopoverContent, PopoverTrigger } from "@stepfield/ui/popover";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Lock,
  Plus,
  RotateCcw,
  Square,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AgentToolTrace,
  AnimatedCopyButton,
  ChatMarkdown,
  ContextUsagePopover,
  MatrixLoader,
  PromptMinimapRail,
  StreamingEdgeBeam,
} from "~/components/chat-blocks";
import { EmptyState } from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
import { useChatTurn } from "~/lib/use-chat-turn";
import { previewEnabled, previewStore } from "~/lib/chat-preview";
import { scenarios, type Scenario } from "~/lib/chat-simulation";
import { ChatComposer, ChatTextarea } from "~/components/chat-composer";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";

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

function getModeLabelForModelId(id: string | null | undefined): string {
  if (!id || !(id in AI_MODEL_CATALOG)) return "Standard";
  const tier = AI_MODEL_CATALOG[id as AiModelId].tier;
  if (tier === "fast") return "Fast";
  if (tier === "deep") return "Deep";
  return "Standard";
}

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

export function pendingChatPromptKey(chatId: string): string {
  return `sf-pending-chat-prompt:${chatId}`;
}

function prefersReducedMotion() {
  return (
    document.documentElement.dataset.reduceMotion === "true" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function ElapsedTime() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const timer = window.setInterval(() => setSeconds((performance.now() - start) / 1000), 100);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span aria-hidden className="text-xs font-normal text-muted-foreground tabular-nums">
      {seconds.toFixed(1)}s
    </span>
  );
}

export function ChatDetailPage(props: { orgSlug: string; chatId: string }) {
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId;
  if (!orgId || !session?.user) return null;
  return (
    <ChatThread
      key={`${orgId}:${session.user.id}:${props.chatId}`}
      {...props}
      orgId={orgId}
      userId={session.user.id}
    />
  );
}

function ChatThread({
  orgSlug,
  chatId,
  orgId,
  userId,
}: {
  orgSlug: string;
  chatId: string;
  orgId: string;
  userId: string;
}) {
  const chatQuery = useQuery({
    queryKey: ["ai-chat", orgId, chatId, userId],
    queryFn: () =>
      previewEnabled && chatId.startsWith("preview-")
        ? previewStore(orgId, userId).get(chatId)
        : api.getAiChat(chatId, orgId),
  });

  const turn = useChatTurn(chatQuery.data, orgSlug, userId);
  const { messages, busy } = turn;
  const streaming = busy && messages.some((m) => m.status === "streaming");
  const [openedTurns, setOpenedTurns] = useState(() => new Set<string>());
  const contentRef = useRef<HTMLDivElement>(null);

  const projectsQuery = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => api.listProjects(orgId),
  });

  const creditsQuery = useQuery({
    queryKey: ["ai-credits", orgId],
    queryFn: () => api.getAiCredits(orgId),
  });

  const [prompt, setPrompt] = useState("");
  const [modelId, setModelId] = useState<AiModelId>("claude-sonnet");
  const [reviewModeId, setReviewModeId] = useState<AiReviewMode>("inspect");
  const [projectId, setProjectId] = useState<string | null>(null);

  const [expandedTraceMap, setExpandedTraceMap] = useState<Record<string, boolean>>({});
  const [feedbackMap, setFeedbackMap] = useState<Record<string, "up" | "down" | null>>({});
  const [showJumpButton, setShowJumpButton] = useState(false);
  const [activePromptId, setActivePromptId] = useState<string | null>(null);
  const [launchExpanding, setLaunchExpanding] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const promptElRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const isNearBottomRef = useRef(true);
  const followFrame = useRef(0);
  const lastScrollTop = useRef(0);
  useEffect(() => {
    const chat = chatQuery.data?.chat;
    if (!chat) return;
    setModelId(chat.modelId);
    setReviewModeId(chat.reviewMode);
    setProjectId(chat.projectId);
  }, [chatQuery.data?.chat]);

  const userPrompts = useMemo(
    () => messages.filter((m) => m.role === "user").map((m) => ({ id: m.id, text: m.content })),
    [messages],
  );

  const activeTurn = messages.find((m) => m.status === "streaming");
  const activeKey = activeTurn && turn.keyFor(activeTurn.id);
  useEffect(() => {
    if (activeKey) setOpenedTurns((prev) => new Set(prev).add(activeKey));
  }, [activeKey]);

  const registerPromptEl = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) {
      promptElRefs.current.set(id, el);
    } else {
      promptElRefs.current.delete(id);
    }
  }, []);

  const syncActivePrompt = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller || userPrompts.length === 0) {
      setActivePromptId(null);
      return;
    }
    const distanceFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    if (distanceFromBottom < 40) {
      setActivePromptId(userPrompts[userPrompts.length - 1]!.id);
      return;
    }
    const scrollerTop = scroller.getBoundingClientRect().top;
    let current = userPrompts[0]!.id;
    for (const item of userPrompts) {
      const node = promptElRefs.current.get(item.id);
      if (node && node.getBoundingClientRect().top - scrollerTop <= 120) {
        current = item.id;
      }
    }
    setActivePromptId(current);
  }, [userPrompts]);

  const jumpToPrompt = useCallback((id: string) => {
    const scroller = scrollerRef.current;
    const target = promptElRefs.current.get(id);
    if (!scroller || !target) return;
    isNearBottomRef.current = false;
    setActivePromptId(id);
    const delta = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    scroller.scrollTo({
      top: Math.max(0, scroller.scrollTop + delta - 20),
      behavior: prefersReducedMotion() ? "instant" : "smooth",
    });
  }, []);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      const el = scrollerRef.current;
      if (!el) return;
      el.scrollTo({
        top: el.scrollHeight,
        behavior: prefersReducedMotion() ? "instant" : behavior,
      });
      isNearBottomRef.current = true;
      setShowJumpButton(false);
      if (userPrompts.length > 0) {
        setActivePromptId(userPrompts[userPrompts.length - 1]!.id);
      }
    },
    [userPrompts],
  );

  const handleScrollerScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const movedUp = el.scrollTop < lastScrollTop.current - 1;
    lastScrollTop.current = el.scrollTop;
    const near =
      distanceFromBottom < 8 ||
      (!movedUp && (followFrame.current !== 0 || distanceFromBottom < 40));
    isNearBottomRef.current = near;
    setShowJumpButton(!near);
    syncActivePrompt();
  }, [syncActivePrompt]);

  useEffect(() => {
    syncActivePrompt();
  }, [syncActivePrompt]);

  // Observe actual height changes, including tool drawers and wrapped lines.
  // Scrolling away suspends following until the reader returns to the end.
  useEffect(() => {
    const content = contentRef.current;
    const pane = scrollerRef.current;
    if (!content || !pane) return;
    function follow() {
      followFrame.current = 0;
      if (!pane || !isNearBottomRef.current) return;
      const remaining = pane.scrollHeight - pane.clientHeight - pane.scrollTop;
      if (remaining <= 2 || remaining > 240 || prefersReducedMotion()) {
        pane.scrollTop = pane.scrollHeight;
        return;
      }
      pane.scrollTop += Math.ceil(remaining * 0.24);
      followFrame.current = window.requestAnimationFrame(follow);
    }
    pane.scrollTop = pane.scrollHeight;
    const observer = new ResizeObserver(() => {
      if (!followFrame.current) follow();
    });
    observer.observe(content);
    observer.observe(pane);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(followFrame.current);
      followFrame.current = 0;
    };
  }, [Boolean(chatQuery.data)]);

  function sendMessage(
    content: string,
    opts?: {
      modelId?: AiModelId;
      reviewMode?: AiReviewMode;
      projectId?: string | null;
    },
  ) {
    if (busy || !content.trim()) return;
    isNearBottomRef.current = true;
    setShowJumpButton(false);
    return turn.run(content, {
      modelId: opts?.modelId ?? modelId,
      reviewMode: opts?.reviewMode ?? reviewModeId,
      projectId: opts?.projectId === undefined ? projectId : opts.projectId,
    });
  }

  // Defer consumption until after mount so StrictMode cleanup cannot lose the prompt.
  useEffect(() => {
    if (!chatQuery.data) return;
    const key = pendingChatPromptKey(chatId);
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return;
    const timer = window.setTimeout(() => {
      window.sessionStorage.removeItem(key);
      try {
        const initial = JSON.parse(raw);
        if (!initial.content?.trim()) return;
        setLaunchExpanding(true);
        window.requestAnimationFrame(() =>
          window.requestAnimationFrame(() => setLaunchExpanding(false)),
        );
        void sendMessage(initial.content, initial);
      } catch {
        toast.error("Could not load this prompt. Please send it again.");
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [chatId, chatQuery.data]);

  function handlePlanDecision(messageId: string, decision: "approve" | "reject") {
    const index = messages.findIndex((msg) => msg.id === messageId);
    const prompt = messages[index - 1];
    if (prompt?.role !== "user") return;
    return turn.run(
      prompt.content,
      { modelId, projectId, reviewMode: "request_review" },
      { messageId, decision },
    );
  }

  if (chatQuery.isLoading && !chatQuery.data) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <div className="mx-auto w-full max-w-3xl flex-1 space-y-5 px-4 py-6">
          <div className="flex justify-end">
            <Skeleton className="h-11 w-64 rounded-2xl" delayMs={40} />
          </div>
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-lg border border-sf-line bg-sf-panel text-accent">
                <MatrixLoader state="active" pattern="orbit" size={14} />
              </span>
              <Skeleton className="h-4 w-36 rounded-md" delayMs={80} />
            </div>
            <div className="space-y-2.5 pl-8">
              <Skeleton className="h-24 w-full rounded-xl" delayMs={120} />
              <Skeleton className="h-4 w-5/6 rounded-full" delayMs={160} />
            </div>
          </div>
        </div>
        <div className="shrink-0 px-4 pb-2 sm:px-5 lg:px-6">
          <Skeleton className="mx-auto h-24 w-full max-w-3xl rounded-[20px]" delayMs={190} />
        </div>
      </div>
    );
  }

  if (!chatQuery.data) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <EmptyState
          title="Chat not found"
          description="This chat thread may have been deleted or belongs to another workspace."
          action={
            <Link
              to="/$orgSlug"
              params={{ orgSlug }}
              className="inline-flex h-8 items-center rounded-xl bg-foreground px-3 text-xs font-medium text-background"
            >
              Start a new chat
            </Link>
          }
        />
      </div>
    );
  }

  const { chat } = chatQuery.data;
  const projectList = projectsQuery.data?.items ?? [];
  const activeModelSpec =
    modelId in AI_MODEL_CATALOG ? AI_MODEL_CATALOG[modelId] : AI_MODEL_CATALOG["claude-sonnet"];
  const activeModel = AI_MODES.find((m) => m.tier === activeModelSpec.tier) ?? AI_MODES[1]!;
  const activeReviewMode = REVIEW_MODES.find((r) => r.id === reviewModeId) ?? REVIEW_MODES[0]!;
  const allowedTiers = (!previewEnabled && creditsQuery.data?.allowedModelTiers) || [
    "fast",
    "standard",
    "deep",
  ];
  const hasPrompt = prompt.trim().length > 0;

  // Context window accounting matching the active plan's OpenRouter model
  const contextLimit = getPlanContextWindow(creditsQuery.data?.plan, activeModelSpec.tier);
  const totalToolCalls = messages.reduce((sum, m) => sum + (m.parts?.toolCalls?.length ?? 0), 0);
  const instructionsTokens = 1_850 + totalToolCalls * 280;
  const conversationTokens = messages.reduce((sum, m) => {
    const recorded = (m.inputTokens ?? 0) + (m.outputTokens ?? 0);
    return sum + (recorded > 0 ? recorded : Math.ceil(m.content.length / 4));
  }, 0);

  function insertToken(token: string) {
    setAttachOpen(false);
    setPrompt((prev) => {
      const sep = prev.length > 0 && !prev.endsWith(" ") ? " " : "";
      return `${prev}${sep}${token}`;
    });
    window.setTimeout(() => textareaRef.current?.focus(), 0);
  }

  function renderCitations(citations: readonly AiCitation[]) {
    if (citations.length === 0) return null;
    return (
      <div className="mt-3 flex flex-wrap gap-1.5">
        {citations.map((c) => (
          <WorkspaceLink
            key={`${c.kind}:${c.href}`}
            href={c.href}
            className="sf-chat-turn-enter inline-flex items-center gap-1 rounded-full border border-sf-line bg-sf-control px-2.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:border-sf-line-strong hover:text-foreground"
          >
            <span>{c.label}</span>
            <ExternalLink className="size-3 opacity-70" aria-hidden />
          </WorkspaceLink>
        ))}
      </div>
    );
  }

  function renderAssistantTurn(msg: AiMessage, priorUserPrompt: string | null) {
    const toolCalls = msg.parts?.toolCalls ?? [];
    const citations = msg.parts?.citations ?? [];
    const thoughtSummary = msg.parts?.thoughtSummary?.trim() || "";
    const thoughtTokens = msg.parts?.thoughtTokens ?? 0;
    const plan = msg.parts?.reviewPlan;
    const isAwaiting = msg.status === "awaiting_approval" && plan?.status === "pending";
    const live = msg.status === "streaming";
    const running = toolCalls.find(
      (tool) => tool.status === "running" || tool.status === "pending",
    );
    const hasActivity = Boolean(toolCalls.length || thoughtSummary);
    const turnKey = turn.keyFor(msg.id);
    const isTraceOpen = expandedTraceMap[turnKey] ?? (live || openedTurns.has(turnKey));
    const feedback = feedbackMap[msg.id] ?? null;
    const secs = msg.latencyMs ? `${(msg.latencyMs / 1000).toFixed(1)}s` : null;
    const failed = msg.status === "failed";
    const canceled = msg.status === "canceled";
    const partial = toolCalls.some((tool) => tool.status === "error");
    const phase = live
      ? msg.content && !running
        ? "Writing reply"
        : toolCalls.length
          ? "Checking sources"
          : "Thinking"
      : isAwaiting
        ? "Waiting for approval"
        : failed
          ? "Response interrupted"
          : canceled
            ? "Stopped"
            : partial
              ? "Partial results"
              : toolCalls.length
                ? "Investigation complete"
                : "Stepfield AI";
    const matrixState = live
      ? "active"
      : failed
        ? "error"
        : isAwaiting || canceled || partial
          ? "idle"
          : "done";

    return (
      <article
        key={turnKey}
        aria-label="Assistant reply"
        data-status={msg.status}
        className="sf-chat-turn-enter group/reply min-w-0 space-y-2"
      >
        <div className="flex min-h-7 items-center gap-2">
          <span
            className={`flex size-6 shrink-0 items-center justify-center rounded-lg border border-sf-line bg-sf-panel transition-colors duration-300 ${
              failed
                ? "text-status-alert"
                : canceled
                  ? "text-muted-foreground"
                  : partial
                    ? "text-status-warn"
                    : matrixState === "done"
                      ? "text-status-ok"
                      : "text-accent"
            }`}
          >
            <MatrixLoader
              state={matrixState}
              pattern={running || (live && msg.content) ? "wave" : "orbit"}
              size={15}
            />
          </span>
          <span role="status" className="sr-only">
            {phase}
            {running ? ` · ${running.toolName}` : ""}
          </span>
          <button
            type="button"
            disabled={!hasActivity}
            aria-expanded={hasActivity ? isTraceOpen : undefined}
            onClick={() => setExpandedTraceMap((prev) => ({ ...prev, [turnKey]: !isTraceOpen }))}
            className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-2 rounded-lg text-left text-[13px] font-medium text-foreground enabled:cursor-pointer enabled:hover:text-accent"
          >
            <span key={phase} className={`sf-phase-swap ${live ? "sf-chat-working" : ""}`}>
              {phase}
            </span>
            {toolCalls.length > 0 && !live && (
              <span className="text-xs font-normal text-muted-foreground">
                {toolCalls.length} {toolCalls.length === 1 ? "call" : "calls"}
              </span>
            )}
            {live && streaming ? (
              <ElapsedTime />
            ) : (
              secs && (
                <span className="text-xs font-normal text-muted-foreground tabular-nums">
                  {secs}
                </span>
              )
            )}
            {hasActivity && (
              <ChevronRight
                className={`size-3.5 text-muted-foreground transition-transform duration-200 ease-sf motion-reduce:transition-none ${isTraceOpen ? "rotate-90" : ""}`}
                aria-hidden
              />
            )}
          </button>
        </div>
        <div
          className="sf-fold pl-2 sm:pl-8"
          data-open={hasActivity && isTraceOpen ? "true" : "false"}
          inert={!isTraceOpen}
        >
          <div className="sf-fold-inner">
            <div className="space-y-2 pb-1">
              <AgentToolTrace
                tools={toolCalls}
                notes={turn.activity[turnKey] ?? [thoughtSummary]}
              />
              {thoughtTokens > 0 && (
                <div className="text-xs text-muted-foreground tabular-nums">
                  {thoughtTokens.toLocaleString()} reasoning tokens
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="min-w-0 wrap-anywhere sm:pl-8">
          {msg.content.trim() && <ChatMarkdown content={msg.content} isStreaming={live} />}

          {msg.status === "failed" ? (
            <div
              role="alert"
              className="sf-chat-turn-enter mt-2.5 overflow-hidden rounded-xl border border-status-alert/30 bg-status-alert/6"
            >
              <div className="flex items-center justify-between gap-2 border-b border-status-alert/15 px-3.5 py-2 text-xs">
                <span className="inline-flex items-center gap-2 font-medium text-foreground">
                  <MatrixLoader state="error" size={13} className="text-status-alert" />
                  <span>Response failed</span>
                </span>
                {msg.creditsCharged === 0 ? (
                  <span className="font-mono text-muted-foreground">0 credits charged</span>
                ) : null}
              </div>
              <div className="px-3.5 py-2.5 text-xs/relaxed text-muted-foreground">
                {msg.parts?.errorMessage ||
                  "The AI provider could not complete this reply. Try again."}
              </div>
              {priorUserPrompt ? (
                <div className="flex flex-wrap items-center gap-2 border-t border-status-alert/15 px-3.5 py-2">
                  <Button
                    size="xs"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void sendMessage(priorUserPrompt)}
                    className="gap-1.5"
                  >
                    <RotateCcw className="size-3" aria-hidden />
                    Try again
                  </Button>
                  {activeModelSpec.tier !== "fast" ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        setModelId("gemini-flash");
                        void sendMessage(priorUserPrompt, { modelId: "gemini-flash" });
                      }}
                    >
                      Try Fast mode
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : msg.status === "canceled" ? (
            <div className="sf-chat-turn-enter mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sf-line bg-sf-panel px-3.5 py-2 text-xs text-muted-foreground">
              <span>{msg.parts?.errorMessage || "Generation stopped."}</span>
              {priorUserPrompt ? (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void sendMessage(priorUserPrompt)}
                  className="gap-1.5"
                >
                  <RotateCcw className="size-3" aria-hidden />
                  Retry
                </Button>
              ) : null}
            </div>
          ) : null}

          {/* Inline Request Review Approval Card */}
          {isAwaiting &&
          previewEnabled &&
          !chatId.startsWith("preview-") &&
          !turn.activity[turnKey] ? (
            <p className="text-xs text-muted-foreground">Saved plans are paused during preview.</p>
          ) : isAwaiting && plan ? (
            <div className="sf-chat-turn-enter mt-3 overflow-hidden rounded-xl border border-sf-line-strong bg-sf-panel">
              <div className="flex items-center justify-between gap-2 border-b border-sf-line bg-sf-inset/70 px-3.5 py-2 text-xs font-medium text-foreground">
                <span className="inline-flex items-center gap-2">
                  <MatrixLoader state="idle" pattern="orbit" size={14} className="text-accent" />
                  Read-only query plan
                </span>
                <span className="font-mono text-muted-foreground">
                  {previewEnabled ? "0 credits" : `~${plan.estimatedCredits} credits`}
                </span>
              </div>
              <ol className="divide-y divide-sf-line px-3.5 text-xs">
                {plan.steps.map((step, i) => (
                  <li
                    key={`${step.toolName}-${i}`}
                    className="flex flex-col gap-1 py-2 sm:flex-row sm:gap-2.5"
                  >
                    <span className="shrink-0 font-mono font-medium text-foreground">
                      {step.toolName}()
                    </span>
                    <span className="text-muted-foreground">{step.reason}</span>
                  </li>
                ))}
              </ol>
              <div className="flex items-center gap-2 border-t border-sf-line bg-sf-inset/40 px-3.5 py-2.5">
                <Button
                  size="xs"
                  variant="primary"
                  disabled={busy}
                  onClick={() => void handlePlanDecision(msg.id, "approve")}
                >
                  Approve &amp; run
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void handlePlanDecision(msg.id, "reject")}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : null}

          {renderCitations(citations)}

          {msg.status === "completed" && (
            <div className="sf-chat-turn-enter mt-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-0.5 opacity-80 transition-opacity duration-150 group-hover/reply:opacity-100">
                <AnimatedCopyButton text={msg.content} label="Copy reply" />
                {priorUserPrompt ? (
                  <button
                    type="button"
                    aria-label="Retry"
                    title="Retry"
                    disabled={busy}
                    onClick={() => void sendMessage(priorUserPrompt)}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground disabled:opacity-40"
                  >
                    <RotateCcw className="size-3.5" strokeWidth={1.7} aria-hidden />
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-label="Good response"
                  aria-pressed={feedback === "up"}
                  onClick={() =>
                    setFeedbackMap((prev) => ({
                      ...prev,
                      [msg.id]: prev[msg.id] === "up" ? null : "up",
                    }))
                  }
                  className={`flex size-7 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-sf-hover ${
                    feedback === "up"
                      ? "text-status-ok"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <ThumbsUp className="size-3.5" strokeWidth={1.7} aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label="Bad response"
                  aria-pressed={feedback === "down"}
                  onClick={() =>
                    setFeedbackMap((prev) => ({
                      ...prev,
                      [msg.id]: prev[msg.id] === "down" ? null : "down",
                    }))
                  }
                  className={`flex size-7 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-sf-hover ${
                    feedback === "down"
                      ? "text-status-alert"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <ThumbsDown className="size-3.5" strokeWidth={1.7} aria-hidden />
                </button>
              </div>

              <div className="flex items-center gap-2 font-mono text-xs tabular-nums text-muted-foreground/80">
                <span>{getModeLabelForModelId(msg.modelId)}</span>
                {msg.creditsCharged > 0 ? <span>· {msg.creditsCharged} cr</span> : null}
              </div>
            </div>
          )}
        </div>
      </article>
    );
  }

  return (
    <div className="relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-sf-canvas">
      <StreamingEdgeBeam active={streaming} />

      {/* Dedicated Scrollable Thread Pane (only this middle area scrolls!) */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <PromptMinimapRail
          prompts={userPrompts}
          activeId={activePromptId}
          onSelect={jumpToPrompt}
        />

        <div
          ref={scrollerRef}
          onScroll={handleScrollerScroll}
          className="h-full overflow-y-auto overscroll-contain px-4 py-5 [scrollbar-gutter:stable] sm:px-6 md:pr-14 lg:pr-16"
        >
          <div ref={contentRef} className="mx-auto flex w-full max-w-3xl flex-col gap-6 pb-4">
            {messages.map((msg, idx) => {
              if (msg.role === "user") {
                return (
                  <div
                    key={turn.keyFor(msg.id)}
                    ref={(el) => registerPromptEl(msg.id, el)}
                    className="sf-chat-launch-bubble group/user flex scroll-mt-5 items-center justify-end gap-1.5"
                  >
                    <div className="opacity-0 transition-opacity duration-150 group-hover/user:opacity-100">
                      <AnimatedCopyButton text={msg.content} label="Copy message" />
                    </div>
                    <div className="max-w-[82%] rounded-2xl border border-sf-line-strong bg-sf-elevated px-3.5 py-2.5 text-[14px]/relaxed text-foreground">
                      <div className="wrap-anywhere whitespace-pre-wrap">{msg.content}</div>
                    </div>
                  </div>
                );
              }
              const prevUser =
                idx > 0 && messages[idx - 1]?.role === "user" ? messages[idx - 1]!.content : null;
              return renderAssistantTurn(msg, prevUser);
            })}
          </div>
        </div>

        {/* Floating Jump-to-Latest Pill with smooth scale/fade transition */}
        <div
          aria-hidden={!showJumpButton}
          className={`pointer-events-none absolute inset-x-0 bottom-3 flex justify-center transition-all duration-200 ease-sf ${
            showJumpButton
              ? "translate-y-0 scale-100 opacity-100"
              : "translate-y-2 scale-90 opacity-0"
          }`}
        >
          <button
            type="button"
            tabIndex={showJumpButton ? 0 : -1}
            aria-label="Scroll to latest message"
            onClick={() => scrollToBottom("smooth")}
            className="pointer-events-auto inline-flex size-8 cursor-pointer items-center justify-center rounded-full border border-sf-line-strong bg-sf-elevated text-foreground shadow-[0_8px_24px_-8px_rgba(0,0,0,0.55)] transition-transform hover:scale-105 hover:bg-sf-hover"
          >
            <ArrowDown className="size-4" strokeWidth={1.8} aria-hidden />
          </button>
        </div>
      </div>

      {/* Permanently Docked Bottom Composer (glides smoothly from max-w-2xl -> max-w-3xl on launch) */}
      <div className="shrink-0 bg-sf-canvas px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-5 sm:pb-2 lg:px-6">
        <div
          className={`mx-auto w-full sm:px-1 transition-[max-width] duration-300 ease-sf motion-reduce:transition-none ${
            launchExpanding ? "max-w-2xl" : "max-w-3xl"
          }`}
        >
          <ChatComposer
            projects={projectList}
            projectId={projectId}
            onProjectChange={setProjectId}
            context={
              previewEnabled && (
                <Popover open={previewOpen} onOpenChange={setPreviewOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={busy}
                      className="h-8 shrink-0 gap-1 rounded-full border border-sf-line-strong bg-sf-elevated px-3 text-[13px] text-muted-foreground sm:h-7 sm:border-0 sm:bg-transparent sm:px-2 sm:text-xs"
                    >
                      Preview{turn.scenario !== "full" && " · Custom"}
                      <ChevronDown className="size-3" aria-hidden />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent side="top" align="end" className="w-64 p-2">
                    <p className="px-2 py-1 text-xs/5 text-muted-foreground">
                      Sample data only. No AI credits or live tool calls. Choose the next response.
                    </p>
                    {Object.entries(scenarios).map(([id, label]) => (
                      <Button
                        key={id}
                        size="sm"
                        variant="ghost"
                        className="w-full justify-between"
                        aria-pressed={turn.scenario === id}
                        onClick={() => {
                          turn.setScenario(id as Scenario);
                          setPreviewOpen(false);
                        }}
                      >
                        {label}
                        {turn.scenario === id && (
                          <Check className="size-3.5 text-accent" aria-hidden />
                        )}
                      </Button>
                    ))}
                  </PopoverContent>
                </Popover>
              )
            }
          >
            <div className="px-1.5">
              <ChatTextarea
                ref={textareaRef}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    const trimmed = prompt.trim();
                    if (trimmed && !busy) {
                      setPrompt("");
                      void sendMessage(trimmed);
                    }
                  }
                }}
                placeholder="Ask a follow-up…"
                aria-label="Ask a follow-up"
              />
            </div>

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
                          <span className="truncate text-xs text-muted-foreground">
                            {item.hint}
                          </span>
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
                        state={streaming ? "active" : "idle"}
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
                        const selected = opt.tier === activeModel.tier;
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

              <div className="flex items-center gap-1 sm:gap-2">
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
                      {REVIEW_MODES.map((opt) => (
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
                          {opt.id === reviewModeId ? (
                            <Check className="size-3.5 shrink-0 text-accent" aria-hidden />
                          ) : null}
                        </button>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>

                <ContextUsagePopover
                  contextLimit={contextLimit}
                  instructionsTokens={instructionsTokens}
                  conversationTokens={conversationTokens}
                  chatCreditsUsed={chat.totalCreditsUsed}
                  modelSpec={activeModelSpec}
                  credits={creditsQuery.data}
                  streaming={streaming}
                />

                {streaming ? (
                  <button
                    type="button"
                    aria-label="Stop generation"
                    onClick={turn.stop}
                    className="flex size-8 cursor-pointer items-center justify-center rounded-full sm:size-7 bg-foreground text-background transition-opacity hover:opacity-90"
                  >
                    <Square className="size-3 fill-current" aria-hidden />
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label="Send prompt"
                    disabled={busy || !hasPrompt}
                    onClick={() => {
                      const trimmed = prompt.trim();
                      if (!trimmed) {
                        textareaRef.current?.focus();
                        return;
                      }
                      setPrompt("");
                      void sendMessage(trimmed);
                    }}
                    className={`flex size-8 cursor-pointer items-center justify-center rounded-full sm:size-7 bg-foreground text-background transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60 ${
                      hasPrompt ? "opacity-100" : "opacity-85"
                    }`}
                  >
                    <ArrowRight
                      className="size-4 -rotate-90 sm:size-3.5 sm:rotate-0"
                      strokeWidth={2.2}
                      aria-hidden
                    />
                  </button>
                )}
              </div>
            </div>
          </ChatComposer>
        </div>
      </div>
    </div>
  );
}
