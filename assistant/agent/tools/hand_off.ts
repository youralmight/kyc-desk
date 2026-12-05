import { defineTool } from "eve/tools";
import { z } from "zod";
import { handOff } from "../lib/api";
import { binding } from "../lib/binding";

export default defineTool({
  description: "Pass this conversation to a person. The customer is told a colleague will reply; you stop talking in this conversation until staff hand it back.",
  inputSchema: z.object({ reason: z.string().min(3).max(300).describe("Why, for the staff member who picks it up") }),
  endsTurn: true,
  async execute({ reason }, ctx) {
    await handOff(binding(ctx).conversationId, reason);
    return { handed_off: true };
  },
});
