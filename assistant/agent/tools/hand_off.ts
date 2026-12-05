import { defineTool } from "eve/tools";
import { z } from "zod";
import { handOff } from "../lib/api";
import { binding } from "../lib/binding";

export default defineTool({
  description:
    "Pass this conversation to a person, under a hand-off rule code (H-1 to H-6). The customer is told a colleague will reply (nothing for H-5); you stop talking in this conversation until staff hand it back.",
  inputSchema: z.object({
    code: z.enum(["H-1", "H-2", "H-3", "H-4", "H-5", "H-6"]).describe("The hand-off rule that applies"),
    reason: z.string().min(3).max(300).describe("Why, for the staff member who picks it up"),
  }),
  endsTurn: true,
  async execute({ code, reason }, ctx) {
    await handOff(binding(ctx).conversationId, `${code}: ${reason}`, code === "H-5");
    return { handed_off: true };
  },
});
