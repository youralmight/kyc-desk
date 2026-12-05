import { defineTool } from "eve/tools";
import { z } from "zod";
import { sendMessage } from "../lib/api";
import { binding } from "../lib/binding";

export default defineTool({
  description: "Send a message to the customer in this conversation.",
  inputSchema: z.object({ text: z.string().min(1).max(1000).describe("The message, plain text") }),
  async execute({ text }, ctx) {
    const { id } = await sendMessage(binding(ctx).conversationId, text);
    return { sent: true, id };
  },
});
