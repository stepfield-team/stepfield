export function pendingChatPromptKey(chatId: string): string {
  return `sf-pending-chat-prompt:${chatId}`;
}
