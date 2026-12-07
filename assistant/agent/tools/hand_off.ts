import { defineTool } from "eve/tools";
import { z } from "zod";
import { handOff } from "../lib/api";
import { binding } from "../lib/binding";

export default defineTool({
  description:
    "Pass this conversation to a person, under a hand-off rule code (H-1, H-2, ... as listed in the hand-off rules). The customer is told a colleague will reply (nothing for H-5); you stop talking in this conversation until staff hand it back.",
  inputSchema: z.object({
    code: z.string().regex(/^H-\d+$/).describe("The hand-off rule that applies, e.g. H-1"),
    reason: z.string().min(3).max(300).describe("Why, for the staff member who picks it up"),
  }),
  endsTurn: true,
  async execute({ code, reason }, ctx) {
    await handOff(binding(ctx).conversationId, `${code}: ${reason}`, code === "H-5");
    return { handed_off: true };
  },
});
