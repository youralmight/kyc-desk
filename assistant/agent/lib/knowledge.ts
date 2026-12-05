import { readFileSync } from "node:fs";
import type { Case, Conversation, HandoffRule, Policy, PolicySection } from "./api";

// KNOWLEDGE.md is the business's own description of the work; the image copies it in and
// KNOWLEDGE_PATH points at it. Read at runtime, so an edit needs only a restart.
function sections(): Map<string, string> {
  const text = readFileSync(process.env.KNOWLEDGE_PATH ?? "../KNOWLEDGE.md", "utf8");
  const out = new Map<string, string>();
  for (const part of text.split(/^(?=## )/m).slice(1)) out.set(part.slice(3, part.indexOf("\n")).trim(), part.trim());
  return out;
}

/** The policy as the models read it: every section under its code. */
export function policyText(sections: PolicySection[]): string {
  return sections.map((p) => `### ${p.code} ${p.title}\n${p.body}`).join("\n\n");
}

/** The hand-off rules as a table; `only` limits it to some codes. */
export function handoffText(rules: HandoffRule[], only?: (code: string) => boolean): string {
  const cell = (t: string) => t.replace(/\|/g, "/").replace(/\n/g, " ");
  return [
    "| Code | When | Why | Then |",
    "|---|---|---|---|",
    ...rules.filter((r) => !only || only(r.code)).map((r) => `| ${r.code} | ${cell(r.when_text)} | ${cell(r.why)} | ${r.action} |`),
  ].join("\n");
}

/** The working agent's knowledge: the business's description of the work, the policy it may state, and when to hand off. */
export function agentKnowledge(policy: Policy): string {
  const parts = [...sections()].filter(([title]) => !title.startsWith("What the assistant may say")).map(([, body]) => body);
  return [
    ...parts,
    "## Policy: the only facts you may state (cite their codes)",
    policyText(policy.sections),
    "## Hand-off rules (call hand_off with the code)",
    handoffText(policy.handoffs, (code) => code.startsWith("H-")),
  ].join("\n\n");
}

/** What the model sees of a case: state, account, and the latest submission's fields and checks. */
export function caseForModel(c: Case | null) {
  if (!c) return null;
  const latest = c.submissions.at(-1);
  return {
    state: c.state,
    account: { name: c.account.name, dob: c.account.dob, status: c.account.status },
    name_changed_during_case: c.name_changed_during_case,
    latest_submission: latest && {
      doc_type: latest.doc_type, surname: latest.surname, given_names: latest.given_names, dob: latest.dob,
      expiry: latest.expiry, unreadable: latest.unreadable,
      // Fraud checks are never shown to the model, not even that they exist (P-DISC-1).
      checks: latest.checks.filter((k) => k.code !== "SUSPECTED_TAMPERING" && k.check !== "No tampering")
        .map(({ check, code, evidence }) => ({ check, code, evidence })),
    },
  };
}

/** The last customer-visible messages before (and including) the given one. */
export function recentMessages(conv: Conversation, uptoId: number, n: number) {
  const visible = conv.messages.filter((m) => (m.kind === "in" || m.kind === "out") && m.id <= uptoId);
  return visible.slice(-n).map((m) => ({
    from: m.kind === "in" ? "customer" : m.author,
    text: m.text,
    ...(m.has_attachment ? { attachment: "image" } : {}),
  }));
}
