import { defineTool } from "eve/tools";
import { z } from "zod";
import { openCase, requestDocument, step } from "../lib/api";
import { binding } from "../lib/binding";
import { caseForModel } from "../lib/knowledge";

export default defineTool({
  description: "Ask the customer for a photo of an accepted identity document. Opens a verification case first if the customer has no open one. Sends the ask to the customer itself.",
  inputSchema: z.object({}),
  async execute(_input, ctx) {
    const b = binding(ctx);
    const open = await openCase(b.accountId);
    const c = await requestDocument(open.id);
    await step(b.conversationId, `asked for a document (case #${c.id})`);
    return caseForModel(c);
  },
});
