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
  same actions and permissions as staff, and the same audit log.

Read in this order: [PRINCIPLES.md](PRINCIPLES.md), [KNOWLEDGE.md](KNOWLEDGE.md) (the business),
[POLICY.md](POLICY.md) and [HANDOFF.md](HANDOFF.md) (what the assistant may say, when it hands
off or declines), [DESIGN.md](DESIGN.md) (the system), [TALK.md](TALK.md) (the demo video script).

## What eve does

For each customer message (`assistant/agent/channels/run.ts`); every step is posted as a
staff-only line on the desk conversation's timeline:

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

## Where a person decides

- **Identity data**: the assistant offers a name change; the customer confirms over text ("yes");
  a person makes the change.
- **Decisions**: approve, reject and send back are reviewer-only actions; the assistant's role
  does not have them.
- **Fraud**: suspected tampering goes silently to a reviewer; the customer is never told such
  checks exist.
- **Safety**: any mention of self-harm, harm to others or an emergency goes to a person at once.
- **Unknown**: anything no policy section supports goes to the hand-off queue with its code.

## Failure handling

Every failure ends in a hand-off with a code and a reason, and the customer is told a colleague
will reply: a hand-off rule, no policy for the reply or a rejected draft (H-6), a failed tool, the
watchdog, or the assistant being down (desk hands off by itself). Outbound messages retry with
backoff and can be resent from the desk.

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

The DEMO identity cards in `demo-cards/` are sample documents made for this demo.
