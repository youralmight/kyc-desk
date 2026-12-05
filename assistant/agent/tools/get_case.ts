import { defineTool } from "eve/tools";
import { z } from "zod";
import { getCase } from "../lib/api";
import { binding } from "../lib/binding";
import { caseForModel } from "../lib/knowledge";

export default defineTool({
  description: "Read this customer's verification case: its state, the account's name and date of birth, and the latest document's fields and check results. Returns null when the customer has no case yet.",
  inputSchema: z.object({}),
  async execute(_input, ctx) {
    return caseForModel(await getCase(binding(ctx).accountId));
  },
});
