import { defineTool } from "eve/tools";
import { z } from "zod";
import { getCase, getConversation, getPolicy, handOff, sendMessage, step } from "../lib/api";
import { binding } from "../lib/binding";
import { watch } from "../lib/watcher";

// The only way the assistant writes its own words to the customer: the watcher checks the
// draft against the cited policy first. A rejected draft is not sent; the conversation goes to a person.
export default defineTool({
  description:
    "Send a reply to the customer, citing what it rests on: policy codes (e.g. P-DOC-1) and/or CASE for facts from the customer's case. The draft is checked first; if the check fails it is not sent and the conversation goes to a person.",
  inputSchema: z.object({
    text: z.string().min(1).max(1000).describe("The reply, plain text"),
    cites: z.array(z.string()).min(1).describe("Policy codes and/or CASE that support every statement in the reply"),
  }),
  async execute({ text, cites }, ctx) {
    const b = binding(ctx);
    const [policy, conv, c] = await Promise.all([getPolicy(), getConversation(b.conversationId), getCase(b.accountId)]);
    const last = [...conv.messages].reverse().find((m) => m.kind === "in");
    const verdict = await watch(policy, cites, text, last?.text ?? "", c);
    console.log(`[run c${b.conversationId}] watcher ${verdict.pass ? "pass" : "fail"} ${JSON.stringify(cites)} ${verdict.why}`);
    await step(b.conversationId, verdict.pass ? `watcher passed the reply (${cites.join(", ")})` : `watcher rejected the draft: ${verdict.why}`);
    if (!verdict.pass) {
      await handOff(b.conversationId, `H-6: watcher: ${verdict.why}`);
      return { sent: false, handed_off: true, note: "The reply was not sent and a person has the conversation now. Stop: end with done." };
    }
    const { id } = await sendMessage(b.conversationId, text, cites);
    return { sent: true, id };
  },
});
