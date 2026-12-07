import { defineDynamic, defineInstructions } from "eve/instructions";
import { getPolicy } from "../lib/api";
import { agentKnowledge } from "../lib/knowledge";

// The knowledge base and the desk's current policy and hand-off rules, read once per session (one
// session per customer message), so an edit staff make applies from the next message on.
export default defineDynamic(async (ctx) => {
  const content = await ctx.memo(["knowledge", ctx.session.id], async () => agentKnowledge(await getPolicy()));
  return defineInstructions({ content });
});
