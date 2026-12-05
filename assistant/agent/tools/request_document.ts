import { defineTool } from "eve/tools";
import { z } from "zod";
import { openCase, requestDocument } from "../lib/api";
import { binding } from "../lib/binding";
import { caseForModel } from "../lib/knowledge";

export default defineTool({
  description: "Ask the customer for a photo of an accepted identity document. Opens a verification case first if the customer has no open one. Sends the ask to the customer itself.",
  inputSchema: z.object({}),
  async execute(_input, ctx) {
    const open = await openCase(binding(ctx).accountId);
    return caseForModel(await requestDocument(open.id));
  },
});
