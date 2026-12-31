import {
  AI_MODEL_CATALOG,
  type AiChatDetail,
  type AiMessage,
  type AiMessageParts,
  type AiModelId,
  type AiReviewMode,
  type AiToolCallPart,
} from "@stepfield/contracts/ai";
import { toast } from "@stepfield/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api, type AiStreamHandlers } from "./api";
import { previewEnabled, previewStore } from "./chat-preview";
import { pause, simulateChat, type Scenario } from "./chat-simulation";

type Settings = { modelId: AiModelId; reviewMode: AiReviewMode; projectId: string | null };
type Decision = { messageId: string; decision: "approve" | "reject" };

function message(chat: AiChatDetail["chat"], role: AiMessage["role"], content: string): AiMessage {
  return {
    id: crypto.randomUUID(),
    organizationId: chat.organizationId,
    chatId: chat.id,
    role,
    content,
    modelId: chat.modelId,
    parts: null,
    status: role === "user" ? "completed" : "streaming",
    creditsCharged: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    createdAt: new Date().toISOString(),
    latencyMs: null,
  };
}

function upsertTool(tools: AiToolCallPart[], next: AiToolCallPart) {
  return tools.some((tool) => tool.id === next.id)
    ? tools.map((tool) => (tool.id === next.id ? { ...tool, ...next } : tool))
    : [...tools, next];
}

// A running turn owns a snapshot of the thread. Query invalidations during SSE
// cannot insert a second copy. Keep React keys stable when server IDs arrive.
export function useChatTurn(detail: AiChatDetail | undefined, orgSlug: string, userId?: string) {
  const client = useQueryClient();
  const controller = useRef<AbortController | null>(null);
  const keys = useRef(new Map<string, string>());
  const [draft, setDraft] = useState<AiMessage[] | null>(null);
  const [activity, setActivity] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [scenario, setScenario] = useState<Scenario>("full");
  const messages = draft ?? detail?.messages ?? [];
  const keyFor = (id: string) => keys.current.get(id) ?? id;
  useEffect(
    () => () => {
      controller.current?.abort();
      controller.current = null;
    },
    [],
  );

  async function run(content: string, settings: Settings, decision?: Decision) {
    if (!detail || controller.current || !content.trim()) return;
    const { chat } = detail;
    const orgId = chat.organizationId;
    const queryKey = ["ai-chat", orgId, chat.id, userId];
    const request = new AbortController();
    controller.current = request;
    const { signal } = request;
    const started = performance.now();
    const previous = messages.find((m) => m.id === decision?.messageId);
    const user = message(chat, "user", content);
    const base = decision ? messages : [...messages, user];
    let parts: AiMessageParts = { toolCalls: [], citations: [] };
    let reply: AiMessage = { ...message(chat, "assistant", ""), modelId: settings.modelId };
    if (previous) reply.id = previous.id;
    const notes: string[] = [];
    const turnKey = keyFor(reply.id);
    const snapshot = () =>
      previous ? base.map((m) => (m.id === previous.id ? reply : m)) : [...base, reply];
    function publish() {
      reply = { ...reply, parts };
      setDraft(snapshot());
    }
    setBusy(true);
    publish();

    let terminal: AiMessage["status"] | undefined;
    let error: string | undefined;
    let pending = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    function reveal() {
      timer = undefined;
      if (signal.aborted || !pending) return;
      const count = Math.max(5, Math.ceil(pending.length / 14));
      const boundary = pending.indexOf(" ", count);
      const size = boundary >= 0 && boundary < count + 9 ? boundary + 1 : count;
      reply = { ...reply, content: reply.content + pending.slice(0, size) };
      pending = pending.slice(size);
      publish();
      if (pending) timer = setTimeout(reveal, 32);
    }
    function toolChanged(tool: AiToolCallPart) {
      parts = { ...parts, toolCalls: upsertTool(parts.toolCalls, tool) };
      publish();
    }
    const handlers: AiStreamHandlers = {
      onMeta(meta) {
        keys.current.set(meta.userMessageId, user.id);
        keys.current.set(meta.assistantMessageId, reply.id);
        reply = { ...reply, id: meta.assistantMessageId };
      },
      onReviewPlan({ message }) {
        keys.current.set(message.id, keyFor(reply.id));
        reply = message;
        parts = message.parts
          ? {
              ...message.parts,
              thoughtSummary: message.parts.thoughtSummary ?? parts.thoughtSummary,
            }
          : parts;
        publish();
      },
      onThought(text) {
        // Anchor each progress update after the calls that preceded it.
        const index = parts.toolCalls.length;
        notes[index] = (notes[index] ?? "") + text;
        setActivity((prev) => ({ ...prev, [turnKey]: notes.slice() }));
        parts = { ...parts, thoughtSummary: (parts.thoughtSummary ?? "") + text };
        publish();
      },
      onToolStart: toolChanged,
      onToolResult: toolChanged,
      onCitation(citation) {
        if (parts.citations.some((c) => c.href === citation.href && c.kind === citation.kind))
          return;
        parts = { ...parts, citations: [...parts.citations, citation] };
        publish();
      },
      onToken(text) {
        if (previewEnabled) {
          reply = { ...reply, content: reply.content + text };
          publish();
        } else {
          pending += text;
          if (!timer) timer = setTimeout(reveal, 16);
        }
      },
      onDone(result) {
        terminal =
          result.status === "completed" ||
          result.status === "awaiting_approval" ||
          result.status === "canceled"
            ? result.status
            : "failed";
        reply = {
          ...reply,
          creditsCharged: result.creditsCharged,
          latencyMs: result.latencyMs ?? null,
        };
      },
      onError(reason) {
        error = reason;
      },
    };
    try {
      if (previewEnabled) {
        if (decision?.decision === "reject") {
          terminal = "canceled";
          error = "Plan canceled. No checks ran.";
        } else {
          await simulateChat({
            prompt: content,
            orgSlug,
            reply,
            tier: AI_MODEL_CATALOG[settings.modelId].tier,
            review: !decision && settings.reviewMode === "request_review",
            scenario,
            handlers,
            signal,
          });
        }
      } else if (decision) {
        await api.streamAiApproval(chat.id, decision, orgId, handlers, signal);
      } else {
        await api.streamAiMessage(chat.id, { content, ...settings }, orgId, handlers, signal);
      }
      while (pending) await pause(32, signal);
    } catch (err) {
      if (!signal.aborted) {
        error = err instanceof Error ? err.message : "Could not reach the AI service.";
        reply = { ...reply, content: reply.content + pending };
      }
    } finally {
      clearTimeout(timer);
    }
    if (controller.current !== request) return;
    const status =
      signal.aborted || terminal === "canceled"
        ? "canceled"
        : error
          ? "failed"
          : (terminal ?? "failed");
    if (status === "failed" || status === "canceled") {
      parts = {
        ...parts,
        errorMessage: signal.aborted
          ? "Generation stopped."
          : (error ?? (status === "failed" ? "The stream ended unexpectedly." : "Plan canceled.")),
        toolCalls: parts.toolCalls.map((tool) =>
          tool.status === "running" || tool.status === "pending"
            ? { ...tool, status: "error", summary: "Interrupted" }
            : tool,
        ),
      };
    }
    reply = {
      ...reply,
      parts,
      status,
      latencyMs: reply.latencyMs ?? Math.round(performance.now() - started),
    };
    const finished = snapshot();
    setDraft(finished);
    if (previewEnabled) {
      if (scenario === "failure" && status === "failed") setScenario("full");
      // A preview in an existing live thread is ephemeral. Never persist its history locally.
      if (chat.id.startsWith("preview-")) {
        const store = previewStore(orgId, userId);
        try {
          const now = new Date().toISOString();
          const updated = {
            chat: {
              ...store.get(chat.id).chat,
              ...settings,
              lastMessageAt: now,
              updatedAt: now,
              messageCount: finished.length,
            },
            messages: finished,
          };
          store.update(chat.id, updated);
          client.setQueryData(queryKey, updated);
          void client.invalidateQueries({ queryKey: ["preview-chats", orgId, userId] });
        } catch {
          toast.error("Could not save the preview in this tab.");
        }
      }
    } else {
      await client.refetchQueries({ queryKey });
      const saved = client.getQueryData<AiChatDetail>(queryKey)?.messages;
      const match = saved?.findIndex((m) => m.id === reply.id && m.status !== "streaming") ?? -1;
      if (saved && match >= 0 && controller.current === request) {
        const prompt = saved[match - 1];
        if (!decision && prompt?.role === "user") keys.current.set(prompt.id, user.id);
        setDraft(null);
      }
      for (const name of ["ai-chats", "ai-credits", "billing"]) {
        void client.invalidateQueries({ queryKey: [name, orgId] });
      }
    }
    if (controller.current === request) {
      controller.current = null;
      setBusy(false);
    }
  }
  return {
    messages,
    activity,
    busy,
    keyFor,
    run,
    stop: () => controller.current?.abort(),
    scenario,
    setScenario,
  };
}
