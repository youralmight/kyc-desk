import { defineDynamic, defineTool } from "eve/tools";
import { z } from "zod";
import { proposeSection, step } from "../lib/api";
import { inProposalSession, proposalBinding } from "../lib/binding";

const proposeSectionTool = defineTool({
  description:
    "Propose one policy section for staff to review: a new code for a new fact, or an existing code to change its text. Staff accept, edit or dismiss it on the Policy page; nothing changes until they do. Call it at most once.",
  inputSchema: z.object({
    code: z.string().regex(/^P-[A-Z]+-\d+$/).describe("e.g. P-DATA-1; an existing code only to change that section"),
    title: z.string().min(3).max(80),
    body: z.string().min(10).max(800).describe("The facts the assistant may state, in the policy's style; only what the staff member said"),
    why: z.string().min(5).max(300).describe("What in the resolved conversation this rests on, for the staff member who reviews it"),
  }),
  endsTurn: true,
  async execute(input, ctx) {
    const b = proposalBinding(ctx);
    const { id } = await proposeSection(b.conversationId, input);
    return { proposed: true, id };
  },
});

const noProposalTool = defineTool({
  description: "Say that the resolved conversation needs no policy change, and why.",
  inputSchema: z.object({ why: z.string().min(5).max(300) }),
  endsTurn: true,
  async execute({ why }, ctx) {
    const b = proposalBinding(ctx);
    await step(b.conversationId, `no policy proposal: ${why}`);
    return { proposed: false };
  },
});

// Offered only in a proposal session (channels/run.ts, event "propose"); a customer-facing session never sees them.
export default defineDynamic((ctx) =>
  inProposalSession(ctx) ? { propose_section: proposeSectionTool, no_proposal: noProposalTool } : null,
);
