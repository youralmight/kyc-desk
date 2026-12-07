import { defineTool } from "eve/tools";
import { z } from "zod";
import { getCase, step } from "../lib/api";
import { binding } from "../lib/binding";
import { caseForModel } from "../lib/knowledge";

export default defineTool({
  description: "Read this customer's verification case: its state, the account's name and date of birth, and the latest document's fields and check results. Returns null when the customer has no case yet.",
  inputSchema: z.object({}),
  async execute(_input, ctx) {
    const b = binding(ctx);
    const c = await getCase(b.accountId);
    await step(b.conversationId, c ? `looked up case #${c.id}: ${c.state}` : "looked up the case: none yet");
    return caseForModel(c);
  },
});
