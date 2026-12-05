import { readFileSync } from "node:fs";
import type { Case, Conversation, PlaybookRow } from "./api";

// KNOWLEDGE.md is the business's own description of the work; the image copies it in and
// KNOWLEDGE_PATH points at it. Read at runtime, so an edit needs only a restart.
function sections(): Map<string, string> {
  const text = readFileSync(process.env.KNOWLEDGE_PATH ?? "../KNOWLEDGE.md", "utf8");
  const out = new Map<string, string>();
  for (const part of text.split(/^(?=## )/m).slice(1)) out.set(part.slice(3, part.indexOf("\n")).trim(), part.trim());
  return out;
}

function playbookTable(rows: PlaybookRow[]): string {
  const cell = (s: string) => s.replace(/\|/g, "/").replace(/\n/g, " ");
  return [
    "## Playbook (current known patterns; anything else is unknown and goes to a person)",
    "",
    "| System | Pattern | What it looks like | What to do |",
    "|---|---|---|---|",
    ...rows.map((r) => `| ${cell(r.system)} | ${cell(r.pattern)} | ${cell(r.looks_like)} | ${cell(r.what_to_do)} |`),
  ].join("\n");
}

/** The working agent's knowledge: the whole knowledge base, with the desk's live playbook in place of its seed rows. */
export function agentKnowledge(playbook: PlaybookRow[]): string {
  const parts = [...sections()].filter(([title]) => title !== "Known patterns").map(([, body]) => body);
  return [...parts, playbookTable(playbook)].join("\n\n");
}

/** The gate's input: the pipeline steps, the hand-off rules and the playbook. */
export function gateKnowledge(playbook: PlaybookRow[]): string {
  const s = sections();
  const wanted = ["Case states", "How a case is worked (by a person, today)", "Which steps the assistant takes over", "When to hand off to a person"];
  const missing = wanted.filter((t) => !s.has(t));
  if (missing.length) throw new Error(`KNOWLEDGE.md lacks sections: ${missing.join(", ")}`);
  return [...wanted.map((t) => s.get(t)!), playbookTable(playbook)].join("\n\n");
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
      checks: latest.checks.map(({ check, code, evidence }) => ({ check, code, evidence })),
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
