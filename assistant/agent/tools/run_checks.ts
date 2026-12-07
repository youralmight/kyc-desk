import { defineTool } from "eve/tools";
import { z } from "zod";
import { getCase, handOff, isOpen, runChecks, step } from "../lib/api";
import { binding } from "../lib/binding";
import { caseForModel } from "../lib/knowledge";

const KNOWN_CODES = new Set(["UNREADABLE", "NOT_ACCEPTED_TYPE", "EXPIRED", "NAME_MISMATCH", "DOB_MISMATCH", "SUSPECTED_TAMPERING"]);

// The checks are rules in kyc, not the model's judgement. A fraud signal or a result that fits no
// reason code is handed to a person here, in code, and the model is told only that it was handed off.
export default defineTool({
  description:
    "Run the verification checks on the customer's latest document. Returns the case with the check results, or that the case was passed to a person (then stop). Takes no arguments.",
  inputSchema: z.object({}),
  async execute(_input, ctx) {
    const b = binding(ctx);
    const current = await getCase(b.accountId);
    if (!isOpen(current)) throw new Error("the customer has no open case");
    const c = await runChecks(current.id);
    const codes = (c.submissions.at(-1)?.checks ?? []).map((k) => k.code).filter((code) => code !== "PASS");
    if (codes.includes("SUSPECTED_TAMPERING")) {
      await step(b.conversationId, "ran checks: H-5");
      await handOff(b.conversationId, "H-5: suspected tampering", true);
      return { handed_off: true, note: "A person has the conversation now. Stop: end with done." };
    }
    const unknown = codes.filter((code) => !KNOWN_CODES.has(code));
    if (unknown.length) {
      await step(b.conversationId, `ran checks: ${unknown.join(", ")} fits no reason code`);
      await handOff(b.conversationId, `H-6: check result fits no reason code: ${unknown.join(", ")}`);
      return { handed_off: true, note: "A person has the conversation now. Stop: end with done." };
    }
    await step(b.conversationId, `ran checks: ${codes.join(", ") || "all pass"}`);
    return caseForModel(c);
  },
});
