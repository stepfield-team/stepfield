import type { AiChatDetail, AiChatSummary, CreateAiChatInput } from "@stepfield/contracts/ai";

// Keep previews in this tab, isolated from saved conversations and other workspaces.
export const previewEnabled = import.meta.env.VITE_AI_CHAT_MODE === "preview";

export function previewStore(organizationId = "", createdByUserId = "") {
  const key = `sf-chat-preview:${JSON.stringify([organizationId, createdByUserId])}`;
  const read = (): AiChatDetail[] =>
    typeof window === "undefined" ? [] : JSON.parse(sessionStorage.getItem(key) ?? "[]");
  const write = (threads: AiChatDetail[]) => sessionStorage.setItem(key, JSON.stringify(threads));

  return {
    list: () => read().map(({ chat }) => chat),
    get(id: string) {
      const thread = read().find(({ chat }) => chat.id === id);
      if (!thread) throw new Error("This preview is only available in its original tab.");
      return thread;
    },
    create(input: CreateAiChatInput, prompt: string): AiChatSummary {
      const now = new Date().toISOString();
      const chat: AiChatSummary = {
        id: `preview-${crypto.randomUUID()}`,
        organizationId,
        createdByUserId,
        title: prompt.replace(/\s+/g, " ").slice(0, 72),
        status: "active",
        projectId: input.projectId ?? null,
        modelId: input.modelId,
        reviewMode: input.reviewMode,
        messageCount: 0,
        totalCreditsUsed: 0,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      };
      write([{ chat, messages: [] }, ...read()]);
      return chat;
    },
    update(id: string, changes: Partial<AiChatDetail>) {
      write(read().map((thread) => (thread.chat.id === id ? { ...thread, ...changes } : thread)));
    },
    async remove(id: string) {
      write(read().filter(({ chat }) => chat.id !== id));
    },
  };
}
