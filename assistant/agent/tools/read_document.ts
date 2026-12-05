import { defineTool } from "eve/tools";
import { z } from "zod";
import { openCase, readDocument, step } from "../lib/api";
import { binding } from "../lib/binding";
import { caseForModel } from "../lib/knowledge";

const TYPE_NAMES: Record<string, string> = {
  passport: "passport", national_id_card: "national ID card", drivers_licence: "driver's licence",
  demo_identity_card: "DEMO identity card",
};

// The image is the one in the customer message that started this run, bound in code. kyc reads the
// fields and records them in one step, so the model never passes field values.
export default defineTool({
  description:
    "Read the identity document in the image the customer just sent: kyc records its type and fields as a new submission on the customer's case (opening a case if none is open). Returns the case. Takes no arguments.",
  inputSchema: z.object({}),
  async execute(_input, ctx) {
    const b = binding(ctx);
    if (b.messageId === undefined) throw new Error("this run was not started by a customer message");
    const open = await openCase(b.accountId);
    const c = await readDocument(open.id, b.messageId);
    const s = c.submissions.at(-1);
    const what = s?.doc_type ? TYPE_NAMES[s.doc_type] ?? s.doc_type : "unrecognised image";
    const name = [s?.surname, s?.given_names].filter(Boolean).join(" ");
    await step(b.conversationId, `read document: ${what}${name ? `, ${name}` : ""}`);
    return caseForModel(c);
  },
});
