import { defineTool } from "eve/tools";
import { z } from "zod";
import { getCase, isOpen, requestFix } from "../lib/api";
import { binding } from "../lib/binding";
import { caseForModel } from "../lib/knowledge";

export default defineTool({
  description: "Send the customer one message listing every reason their latest document failed and what to do about each, in the approved wording. Only for a case awaiting a fix.",
  inputSchema: z.object({}),
  async execute(_input, ctx) {
    const current = await getCase(binding(ctx).accountId);
    if (!isOpen(current)) throw new Error("the customer has no open case");
    return caseForModel(await requestFix(current.id));
  },
});
