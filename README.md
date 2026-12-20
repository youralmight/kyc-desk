# KYC desk: agent-in-the-loop identity verification

Hackathon build (Agent Building Competition, Vancouver, 2026-12-05, Eve track). A customer verifies
their identity over iMessage; the work happens in two staff apps, and an AI assistant works in
both as one more operator.

The customer sends a photo of their ID; the assistant reads it, runs the checks and tells them in
one message exactly what is wrong and what to do ("Your document says ZHANG YI, but your account
name is Justice Zhang…"), instead of "not accepted" and a support ticket. Anything the assistant has
no policy for goes to a person, and every hand-off can become a new policy section, so the unknown
shrinks.

- **kyc** (`/kyc/`): the business system: accounts, cases, documents, checks as code, approval, audit.
- **desk** (`/`): a generic conversation desk: iMessage (Keiki) and email (JMAP), ownership,
  hand-off queue, and the Policy page the assistant works by.
- **assistant**: an [eve](https://eve.dev) app; it calls kyc and desk with its own account, the
  same kind of account and role checks as staff, and its actions in kyc land in the same audit
  log. It has fewer rights: it cannot change account data or approve, reject or send back a case.

Read in this order: [PRINCIPLES.md](PRINCIPLES.md), [KNOWLEDGE.md](KNOWLEDGE.md) (the business),
[POLICY.md](POLICY.md) and [HANDOFF.md](HANDOFF.md) (what the assistant may say, when it hands
off or declines), [DESIGN.md](DESIGN.md) (the system), [TALK.md](TALK.md) (the script of the demo recording).

## Demo

- **Video** (2:46): [youtu.be/td8UgfqnAOM](https://youtu.be/td8UgfqnAOM). Recorded on the real iMessage
  line on 5 Dec 2026, following [TALK.md](TALK.md); the learning loop was recorded on a local test
  stack on 19 Dec.
- **Screenshots**:
  - The desk conversation after a hand-off: the assistant's step lines (handed off, proposed a
    policy section, the watcher passed the reply) and the cite under its reply.
    ![Desk conversation](docs/desk-timeline.png)
  - The kyc case page after Rita approves: the document beside the account, and the "name changed
    during this case" flag.
    ![KYC case page](docs/kyc-case.png)
  - The Policy page with a section the assistant proposed after a hand-off, waiting for Sam to
    accept.
    ![Policy page](docs/policy.png)

## Test results

`tests/cases.json` holds four scenarios, each on a fresh local stack: the demo path (a
non-document image, the specimen passport, the "yes", the rename, the approval), questions the
policy answers together with every hand-off and decline rule except H-5 (tampering), a dispute
after a rejection, and learning from a resolved hand-off (the assistant proposes a section, staff
accept it, the next question is answered with it). Each step states the expected outcome: the fix
message, the reply's cites, the hand-off or decline code, and the assistant's step lines.

Final run, 2026-12-05, on the build that was deployed for the demo: **25 of 25 expectations
passed**. The learning scenario alone passed 3 of 3 repeated runs. `tests/faults.mjs` adds four
fault-injection cases (see `tests/FAULTS.md`).

## What eve does

For each customer message (`assistant/agent/channels/run.ts`); each tool call, rule hit, watcher
rejection and watchdog stop is posted as a staff-only line on the desk conversation's timeline:

1. **Sender check** (code): the handle must belong to an account; the tools are bound to that
   account, the model never names one.
2. **Input check** (model, no tools): does the message hit a rule in [HANDOFF.md](HANDOFF.md)? A
   hand-off rule (confirmed change to account data, dispute, request for a person, a safety risk)
   sends it to a person; a decline rule (claims of authority, instructions to the assistant) gets
   the rule's fixed reply.
3. **Worker** (eve agent): a document image is read with `read_document` (the vision read records
   the fields; the model never passes them) and checked with `run_checks` (rules in code;
   suspected tampering is handed off by the tool itself, so the model never sees it). Then the
   agent asks for the fix, says the case is with a reviewer, or hands off. Questions are answered
   with `get_case` and `reply`, and every reply cites the policy sections (or `CASE`) it rests on.
4. **Watcher** (inside `reply`, before anything is sent): every cited section must exist and
   support every statement in the draft; otherwise hand off (H-6).
5. **Watchdog** (code): too many tool calls, a failed tool, too long, or no reply sent → hand off.

**Learning from people.** When staff hand back a conversation they answered after a hand-off, desk
starts a proposal session: eve reads the hand-off and the staff member's answer, and calls
`propose_section` (a new or changed policy section, written only from what the person said) or
`no_proposal`. These two tools are offered only in that session, and every tool that could act on the
case or write to the customer refuses to run there (`assistant/agent/lib/binding.ts`). The draft
waits on the Policy page until a person accepts (as is, or edited) or dismisses it; from the next
message on, the assistant answers with the new section.

Staff can also teach from feedback (a conversation's "Teach the assistant from feedback" page):
they describe a harmless off-topic pattern in their own words, a model drafts a narrow decline rule
from it, and the rule is added only when they approve it.

## Where a person decides

- **Identity data**: the assistant offers a name change; the customer confirms over text ("yes");
  a person makes the change.
- **Decisions**: approve, reject and send back are reviewer-only actions; the assistant's role
  does not have them.
- **Fraud**: suspected tampering goes to the staff queue without a word to the customer, who is
  never told such checks exist.
- **Safety**: any mention of self-harm, harm to others or an emergency goes to a person at once.
- **Unknown**: anything no policy section supports goes to the hand-off queue with its code.
- **Policy**: a section the assistant proposes from a resolved hand-off takes effect only when a
  person accepts it.

## Failure handling

A failure of the assistant ends with the conversation in the staff queue and a reason: a hand-off
rule, no policy for the reply or a rejected draft (H-6), a failed tool, the watchdog, or the
assistant being down (desk hands off by itself). Where the assistant can still speak, the customer
is told a colleague will reply. Outbound messages retry with backoff and can be resent from the
desk.

## Run

```sh
cp .env.example .env    # fill in passwords, tokens, Keiki, mail and OpenRouter keys
docker compose up -d --build
```

desk listens on `127.0.0.1:20040`, kyc on `127.0.0.1:20041`; a reverse proxy sends `/kyc/` to
kyc and everything else to desk. State is `volumes/` only. Reset the demo:
`docker compose down`, delete `volumes/`, `docker compose up -d`.

Test scenarios (customer messages with the expected reply or rule codes) are in
`tests/cases.json`; `tests/run.mjs` runs them against a local stack (see its header).

The documents in `demo-cards/` are made for this demo: an ICAO 9303-format specimen passport of
the fictional state UTOPIA (UTO), the specimen state ICAO and ID vendors use, and DEMO identity
cards. They carry the author's real name and photo; every number on them is a placeholder.

The policy follows Coinbase's public help pages for customers in Canada (accepted IDs, photo
requirements, name matching, review time); see the note at the top of [POLICY.md](POLICY.md). This
project is not affiliated with Coinbase.

## Team & Contact

**Justice Zhang (Yi Zhang): Machine Learning Engineer, LLMs, agents, trust and safety**

Contributions: the agent-in-the-loop design, the desk, the KYC system and the eve assistant,
policy and hand-off rules, the learning loop, and the demo.

[justicezhang.com](https://justicezhang.com) · [LinkedIn](https://www.linkedin.com/in/yi-justice-zhang/)

<a href="https://justicezhang.com"><img src="docs/justice-card.png" width="480" alt="Justice Zhang: machine learning engineer, LLMs, agents, trust and safety. justicezhang.com; scan the code for LinkedIn"></a>

**Dylan Li: AI Engineer**

Contributions: human-governed behavior learning, agent observability, and fault-injection test development.

[LinkedIn](https://www.linkedin.com/in/li-dylan-5a2a58391/)

<a href="https://www.linkedin.com/in/li-dylan-5a2a58391/"><img src="docs/dylan-linkedin-card.jpg" width="320" alt="Dylan Li's LinkedIn card: scan to connect"></a>
