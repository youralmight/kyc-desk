import { defineDynamic, defineInstructions } from "eve/instructions";
import { getPlaybook } from "../lib/api";
import { agentKnowledge } from "../lib/knowledge";

// The knowledge base and the desk's current playbook, read once per session (one session per
// customer message), so a row staff add applies from the next message on.
export default defineDynamic(async (ctx) => {
  const content = await ctx.memo(["knowledge", ctx.session.id], async () => agentKnowledge(await getPlaybook()));
  return defineInstructions({ content });
});
