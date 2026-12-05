import type { Binding } from "./api";

function read(ctx: { channel: { metadata?: unknown } }): Binding {
  const m = ctx.channel.metadata as Partial<Binding> | undefined;
  if (typeof m?.conversationId !== "number" || typeof m?.accountId !== "number") {
    throw new Error(`session is not bound to a conversation: ${JSON.stringify(m)}`);
  }
  return {
    conversationId: m.conversationId, accountId: m.accountId,
    messageId: typeof m.messageId === "number" ? m.messageId : undefined, mode: m.mode === "propose" ? "propose" : "work",
  };
}

/** The conversation and account this session works for, fixed by channels/run.ts; the model never names them.
 * The tools that act on the case or write to the customer use this, so they refuse to run in a proposal session. */
export function binding(ctx: { channel: { metadata?: unknown } }): Binding {
  const b = read(ctx);
  if (b.mode === "propose") throw new Error("this session only drafts a policy proposal; it cannot act on the case or the customer");
  return b;
}

/** The binding of a proposal session; only the proposal tools use it. */
export function proposalBinding(ctx: { channel: { metadata?: unknown } }): Binding {
  const b = read(ctx);
  if (b.mode !== "propose") throw new Error("not a proposal session");
  return b;
}

/** True in a proposal session: the proposal tools are offered only there. */
export const inProposalSession = (ctx: { channel: { metadata?: unknown } }) =>
  (ctx.channel.metadata as Partial<Binding> | undefined)?.mode === "propose";
