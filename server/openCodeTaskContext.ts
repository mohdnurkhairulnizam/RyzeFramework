import type { OpenCodeToolCallContext } from "./openCodeToolPolicy";

export type OpenCodeTaskContext = {
  ownerId: number;
  taskId: string;
  telegramOrigin?: {
    chatId: string;
    senderId: string;
    messageId: string;
  };
};

const activeTasks = new Map<string, OpenCodeTaskContext>();

/**
 * Bind a single in-flight Ryze task to its OpenCode session while the prompt runs.
 * The binding is server-side state; the model cannot choose or change its task or
 * Telegram destination.
 */
export function bindOpenCodeTaskContext(sessionId: string, context: OpenCodeTaskContext): () => void {
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(sessionId)) throw new Error("Invalid OpenCode session binding.");
  if (!Number.isInteger(context.ownerId) || context.ownerId < 1 || !/^[A-Za-z0-9_-]{1,100}$/.test(context.taskId)) {
    throw new Error("Invalid owner task binding.");
  }
  if (activeTasks.has(sessionId)) throw new Error("Another owner task is already running in this OpenCode session.");
  const bound = Object.freeze({ ...context, telegramOrigin: context.telegramOrigin ? Object.freeze({ ...context.telegramOrigin }) : undefined });
  activeTasks.set(sessionId, bound);
  return () => {
    if (activeTasks.get(sessionId) === bound) activeTasks.delete(sessionId);
  };
}

export function getOpenCodeTaskContext(sessionId: string): OpenCodeTaskContext | null {
  const context = activeTasks.get(sessionId);
  return context ? { ...context, telegramOrigin: context.telegramOrigin ? { ...context.telegramOrigin } : undefined } : null;
}
