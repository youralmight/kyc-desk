import { defineTool } from "eve/tools";
import { z } from "zod";
import { getCase, isOpen, requestFix, step } from "../lib/api";
import { binding } from "../lib/binding";
import { caseForModel } from "../lib/knowledge";

export default defineTool({
  description: "Send the customer one message listing every reason their latest document failed and what to do about each, in the approved wording. Only for a case awaiting a fix.",
  inputSchema: z.object({}),
  async execute(_input, ctx) {
    const b = binding(ctx);
    const current = await getCase(b.accountId);
    if (!isOpen(current)) throw new Error("the customer has no open case");
    const c = await requestFix(current.id);
    await step(b.conversationId, "requested fix");
    return caseForModel(c);
  },
});
