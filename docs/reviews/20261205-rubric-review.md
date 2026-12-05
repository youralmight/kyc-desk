# KYC desk: independent judge's scoring (snapshot 2026-12-05 ~14:40)

Snapshot: `/home/ubuntu/workspaces/reps/kyc-desk`. While I was reviewing, the uncommitted TALK.md was committed as `cccb982` ("TALK.md: how the agent learns…"). The working tree is now clean, and the text I read is what that commit contains. Line numbers below are from that state.

Assumptions applied as instructed: the video matches TALK.md segment for segment and every segment works; README TODOs are filled in; there is no live talk.

## 1. Main rubric (Best Use of Keiki)

| Category | Score | Points |
|---|---|---|
| Real-World Impact | 4 | 20 |
| Functionality & Execution | 4 | 20 |
| Agentic Capabilities & Keiki Integration | 4 | 20 |
| Innovation & Creativity | 4 | 20 |
| **Total** | | **80 / 100** |

**Real-World Impact: 4.** The user and the pain are clear: a customer whose ID keeps being rejected without a reason (the founder's own Coinbase/NDAX/Facebook story, TALK.md segment 1), and the support and reviewer staff behind them. The value is concrete: one message that names both values and the fix (kyc/src/checks.ts:369). The checks are deterministic code (checks.ts:327-358). It stops short of 5 for three reasons. Only DEMO cards are used and there is no face match (TALK Q&A admits this). Nothing is quantified (share of rejections that are name mismatches, minutes saved per case). And the obvious judge question, "vendors withhold reasons on purpose, for fraud reasons", is answered only in the Q&A, which the video doesn't contain.

**Functionality & Execution: 4.** The flow works end to end on the real channel. Keiki push/held turn → desk → eve worker → kyc vision read and checks → fix message → H-1 hand-off on "yes" → Sam renames (rename reruns the checks, actions.ts:247-262) → hand-back sends "with a reviewer" (run.ts:51) → Rita approves → "You're verified" (checks.ts:387). There are two real staff apps with audit, delivery retry/backoff and resend (delivery.ts:9, :115), and a 25-expectation scenario suite that runs against a live model (tests/cases.json). It stops short of 5 because the video shows only one failing reason of each kind and no unscripted input. The "Teach" beat ends at Approve and never shows the new rule firing. No actual assistant failure appears on screen (see section 2).

**Agentic & Keiki: 4.** eve is used for more than a single prompt:
- tools bound to the conversation in code (lib/binding.ts)
- a fresh session per message with the policy loaded dynamically (instructions/knowledge.ts)
- a watchdog driven by eve's event stream (run.ts:184-233)
- a watcher inside `reply` (tools/reply.ts:20-26)
- a separate proposal session for learning (run.ts:106-157)

Keiki use is meaningful rather than token: the Apple ID serves as identity, the photo arrives as an attachment, a text "yes" serves as consent, the turn is held open with typing refreshed (keiki.ts:88-92), and the notice API is used for late replies. It stops short of 5 because, on the main path, the agent is a scripted router. 00-role.md:21-25 dictates the exact sequence read_document → run_checks → request_fix, and all customer wording on that path is templated in kyc. The real model decisions are classification (input check), answering from policy with cites, and drafting a section. Judges who look for planning will see a deliberately constrained agent.

**Innovation & Creativity: 4 (low end).** "Agent-in-the-loop" is a strong framing, and the loop of hand-off → agent-drafted policy section → human accepts → next customer answered with a cite is shown end to end in one video. KYC over iMessage is an unusual channel. A judge who knows Intercom Fin, Decagon or Sierra will recognise the pieces: cite-grounded answers, escalation, and suggestions learned from human resolutions. The originality is in the governance pattern and the execution, not in a new capability.

## 2. Eve track

| Criterion | Score |
|---|---|
| Usefulness | 8 |
| Creativity | 7 |
| Impact | 7 |
| **Total** | **22 / 30** |

- **Usefulness 8.** The demo shows the job being done on a real message: the photo is read, the mismatch is explained in one message, and the customer ends up verified, with the eve steps visible as timeline lines ("read document: DEMO identity card, ZHANG YI", "ran checks: NAME_MISMATCH", "requested fix"). Not 9-10 because the agent's part of the main path is short and largely templated, and the fix itself is human by design.
- **Creativity 7.** What eve does and why it matters is partly visible. Segment 2 states "for each message eve works the case with tools", and segment 4 explains fresh sessions and the proposal session. Running the model through permissioned, audited actions next to staff is a good idea. However, the video never shows eve itself (a session, a trace, the audit rows with actor `assistant`). The "Teach" beat is a plain `generateText` call in a channel route (run.ts:289-322), not an eve session, yet TALK.md:111 calls it "the agent".
- **Impact 7.** The time saved is asserted ("weeks of guessing across three companies") but never measured. Staff-side savings (reading and checking done for them, one queue with reasons) are implied, not shown in numbers.

**"Where is human approval needed?"** This is answered well, and the video shows most of it: the customer's "yes" → H-1 → a person renames; Rita approves (approve/reject/send-back are reviewer-only, enforced in kyc/src/actions.ts:265); Sam accepts the proposed section (desk/src/actions.ts:253); a decline rule from feedback becomes active only on Approve (desk/src/server.ts:276-296). The weak spot is that the text approval is not a stored object. The "yes" is classified by an LLM, the hand-off reason is free text, and Sam types the new name by hand. DESIGN.md:91 lists the precondition "the customer confirmed it in the conversation", but `changeAccountName` doesn't enforce it (kyc/src/actions.ts:247-252 checks only role and that the case is open). PRINCIPLES.md §5 ("stored and executed as approved") is therefore not met for the one approval the video highlights.

**"How does the agent handle failure?"** The code handles failure well:
- watcher rejection → H-6 (reply.ts:23-25)
- watchdog for step limit, failed tool, tokens, 120 s, or no reply (run.ts:218-232)
- invalid model verdicts → H-6 (run.ts:90, watcher.ts:58)
- assistant error → H-6 (run.ts:336-346)
- assistant unreachable → desk hands off by itself (desk/src/actions.ts:121-125)
- outbound backoff and resend

The video shows none of these. TALK.md:9-12 maps failure handling to "a wrong image, a hand-off with its code, a decline". Those are bad input and policy gaps, not agent or system failures. A skeptical judge who asks this question sees only the Q&A text, which isn't in the video.

## 3. Places where TALK.md or README.md claims something the code does not do

1. **TALK.md:91** says "In that session eve has exactly two tools". In fact all seven work tools are registered statically (e.g. tools/get_case.ts:7, tools/hand_off.ts:6, tools/reply.ts:9). They are offered in proposal sessions too and only throw when executed (lib/binding.ts:18). Only `propose_section` and `no_proposal` are conditional (tools/propose_section.ts:35-37). The proposal session also runs under the customer-facing instructions: 00-role.md:13-15 tells it every message must end in reply, request_fix, request_document or hand_off. README.md:69-71 states this correctly ("refuses to run there"). DESIGN.md:225 has the same overclaim ("offered only").
2. **README.md:17** ("the same actions and permissions as staff") and **TALK.md:31-32** ("acting only through the actions staff use"). `read_document` is assistant-only (kyc/src/actions.ts:167, `allow(actor, 'assistant')`); staff instead use `add_submission` + `record_fields`. The desk hand-off API is assistant-only (desk/src/server.ts:79-82). The permissions are not the same: README.md:83 itself says the assistant lacks the decide actions.
3. **TALK.md:166-168 (Q&A)** says text hidden in an image "can't trigger an action. At most it changes what the model reads". **DESIGN.md:96** says customer wording is "built in code, never by a model". In fact the NOT_ACCEPTED_TYPE fix message interpolates the vision model's free-text `doc_type` straight to the customer (kyc/src/checks.ts:377 `That looks like ${f.doc_type}…`; the prompt asks for a free description at kyc/src/actions.ts:179). No watcher or length limit applies. Text in an image can therefore change what the customer is told. The same model-written text is also passed to the worker as case data (lib/knowledge.ts:49).
4. **TALK.md:90** says it "drafts a policy section … with only what Sam said". This is enforced by the prompt alone (run.ts:99-100). Nothing checks it before the proposal is shown; the human Accept is the only gate. That is acceptable, but it is phrased as a guarantee.
5. **README.md:84** says "suspected tampering goes silently to a reviewer". The code hands it off to the general unassigned desk queue (tools/run_checks.ts:23 → desk/src/actions.ts:213), not to a reviewer. It reaches a reviewer only because kyc lists `ready_for_review` cases first. "Tampering" is also one free-text field from the vision model (kyc/src/actions.ts:182).
6. **README.md:43-44** says "last recorded run passed 22/22 (commit 350fb7e)". At 350fb7e, cases.json had 22 expectations; it now has 25 and includes the learning scenario. Per the assumptions this TODO is replaced, but the stale number is still in the file. Separately, the feedback→decline-rule flow shown at TALK.md:107-112 has no test.
7. **TALK.md:9-12** says failure handling is shown in segments 3, 4 and 5. Those segments show bad input, a missing policy and a decline. No assistant or system failure path from README.md:91-97 appears in the video.
8. **Docs that contradict the video (the design choice isn't penalised, the stale text is).** README.md:19 tells judges to read PRINCIPLES.md first, so they meet these before the video's segment 5:
   - PRINCIPLES.md:27-28 says impersonation and injection "fall out" to a human, and PRINCIPLES.md:32 says small talk goes to a human.
   - KNOWLEDGE.md:180-182 says claims of authority and instructions to the assistant are hand-offs.
   - DESIGN.md:245 has the demo's President message "handed off".
   - KNOWLEDGE.md's "When to hand off" section is also fed into the worker's instructions (lib/knowledge.ts:30 excludes only "What the assistant may say"). The worker is therefore told to hand off exactly what the input check declines.

Minor: TALK.md:111 calls the feedback-to-rule drafter "the agent", but it is a single non-eve LLM call. The input-check prompt has a demo-specific patch ("A new decline rule about unrelated jokes must not override…", run.ts:64-65).

## 4. Three changes for the ~2 hours left, ranked by score gained per hour

1. **Put one real failure in the video, and close the open beats (≈30-40 min including the retake; about +5 main, +1-2 eve).**
   - Stop the assistant container and send a message. Desk hands off by itself with "Assistant failed: …" and the customer still gets "I've passed this to a colleague" (desk/src/actions.ts:121-125). Alternatively, show a watcher rejection line, "watcher rejected the draft: …" → H-6.
   - Rewrite TALK.md:9-12 so failure handling points at this beat.
   - In the same session, either show the new decline rule firing on the guest phone or cut the Teach beat, which frees about 15 s.
   - Add a 3-second cue on the kyc Audit tab (rows by `assistant`, `sam`, `rita`) so "every action permission-checked and recorded" is visible.

   This answers the judges' failure question in the video itself and moves Functionality toward 5.
2. **Make the repo match the script (≈20-30 min; prevents a 0-5 point credibility loss from repo-reading judges).**
   - Either make the claim at TALK.md:91 true by wrapping the seven work tools in `defineDynamic(ctx => inProposalSession(ctx) ? null : tool)` (then rerun the "learning" scenario), or reword it to "only two tools do anything; every other tool refuses".
   - Fix "same actions and permissions" (README.md:17, TALK.md:31).
   - Replace `${f.doc_type}` in checks.ts:377 with a fixed phrase ("That isn't an accepted ID document."), or drop the DESIGN.md:96 and Q&A claim.
   - Update PRINCIPLES.md §3-4, KNOWLEDGE.md:180-182 and DESIGN.md:245 to the D-1/D-2 decline rules, so that the worker's instructions agree with the input check.
   - Put the final 25/25 test summary in README.
3. **Make "approval over text" a stored object (≈60-75 min; about +1 on Agentic/Eve Creativity; highest risk, do it only if 1 and 2 are done).**
   - On H-1, record the pending change (rename to the document's name, confirmed by the customer at time T, with a link to the message).
   - Show it on the kyc case page as "Customer confirmed by iMessage at 15:02: rename to Zhang Yi [Apply]".
   - Have `changeAccountName` require that record. This enforces DESIGN.md:91 and PRINCIPLES.md §5, and it hits the slide's "handling approvals over text" point visibly: Sam clicks Apply instead of retyping the name.

Bottom line: 80/100 main and 22/30 eve as scripted. The largest remaining gaps are that no real failure is shown in the video, and that the repo contains a handful of claims the code doesn't back.
