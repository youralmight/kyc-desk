import type { Binding } from "./api";

/** The conversation and account this session works for, fixed by channels/run.ts; the model never names them. */
export function binding(ctx: { channel: { metadata?: unknown } }): Binding {
  const m = ctx.channel.metadata as Partial<Binding> | undefined;
  if (typeof m?.conversationId !== "number" || typeof m?.accountId !== "number") {
    throw new Error(`session is not bound to a conversation: ${JSON.stringify(m)}`);
  }
  return { conversationId: m.conversationId, accountId: m.accountId, messageId: typeof m.messageId === "number" ? m.messageId : undefined };
}
