# Identity verification desk: system design

Hackathon build (2026-12-05, Eve track). The business it serves is in
[KNOWLEDGE.md](KNOWLEDGE.md); the principles it follows are in
[PRINCIPLES.md](../keiki-eve-demo/PRINCIPLES.md). Build order: (1) this design, (2) technical
checks, (3) kyc and desk working with people only, (4) the assistant added on top.

## Shape

Staff work in two web apps, as in most companies: a business system, where cases are worked, and
a conversation desk, where customers are talked to. The assistant has no app of its own.

- **kyc**: the business system. Accounts (it stands in for the company's account system), cases,
  submissions, checks, approval, its own audit log, its own users and roles. It has no chat. It
  reaches the customer only through desk's notify API (fix requests, outcomes).
- **desk**: the conversation desk, generic: it knows nothing about verification. Conversations
  per customer, the channels (iMessage through Keiki, email through mail2), delivery with retry,
  conversation ownership, the hand-off queue, internal notes, the playbook. A second business
  system (account appeals, say) would connect to the same desk without changing it.
- **assistant**: the eve app, one more operator in both. In kyc it is a user with role
  `assistant` and calls kyc's action API like anyone; in desk it owns conversations, reads them
  and sends messages through desk's API. It has no database and no special access.

```
iPhone ─iMessage─ Keiki ─signed push─┐                    ┌─ staff: desk pages
email ── mail2 (JMAP, kyc-demo@) ────┴─> desk ────────────┤
                                          │  ^ notify     └─ assistant ── kyc action API
                                          │  └──────────── kyc ─────────── staff: kyc pages
                                          └─ summary/link ─> kyc
```

Each app works without the assistant, and desk works without kyc: switched off, they are a
plain back office and a plain support inbox. Everything the assistant knew is in kyc and desk, so
a person can pick up any conversation at any step. The agent-in-the-loop parts live in desk's
pages (owner "assistant", the hand-off reason, the playbook) and in kyc's role table; there is no
separate AI admin page.

desk knows connected business systems only from configuration: a name, a base URL and a service
token each. For a customer it asks each one `GET /api/accounts/<id>/summary` (title, state, link)
and shows the answers beside the conversation.

## Data (SQLite, one database per app)

kyc, `volumes/kyc/kyc.db`:

| Table | Columns that matter |
|---|---|
| `accounts` | id, name, dob, status (`unverified`/`verified`) |
| `cases` | id, account_id, state, name_changed_during_case, created/updated |
| `submissions` | id, case_id, image path, source (desk message id), doc_type (`passport`, `national_id_card`, `drivers_licence`, `demo_identity_card`, or a description such as "a selfie"), surname, given_names, dob, doc_number, expiry, unreadable (which field and why), tampering (what looked wrong), read_by, received_at |
| `checks` | submission_id, check, code (or `PASS`), evidence |
| `audit` | at, actor, role, action, case_id, args (JSON), before, after |

desk, `volumes/desk/desk.db`:

| Table | Columns that matter |
|---|---|
| `contacts` | channel (`imessage`/`email`), address (phone, email or Apple ID), account_id (empty for an unknown handle) — unique per (channel, address) |
| `conversations` | id, account_id (or the unknown handle), owner (`assistant`, a staff user, or unassigned), handoff_reason, updated |
| `messages` | id, conversation_id, kind (`in`/`out`/`note`/`event`), channel, address, external_id (dedupes Keiki redeliveries and mail polls), author, text, attachment, delivery_state, created_at |
| `outbox` | message_id, attempts, next_attempt_at, last_error |
| `playbook` | id, system (`kyc`, ...), pattern, looks_like, what_to_do, added_by, added_at — seeded from KNOWLEDGE.md's known patterns |

desk keeps no copy of account data: the name and status it shows come from the summary call, so
a rename in kyc shows at once. Seed data: account "Justice Zhang", DOB 1990-01-01, with the
user's Apple ID email and their email address as contacts; a few other accounts with cases and
conversations so neither list is empty.

Users are fixed in code, the same in both apps: `sam` (support) and `rita` (reviewer) log in with
HTTP basic auth (`SAM_PASSWORD`, `RITA_PASSWORD`); the assistant calls with `ASSISTANT_TOKEN`;
desk and kyc call each other with `SERVICE_TOKEN`.

## Actions (the only way state changes)

One function per action, called by the pages and by the assistant alike. Each checks the
caller's role, checks preconditions against the current state, writes the change and an audit row
(kyc) or a thread event (desk) in one transaction, and returns the new state.

kyc:

| Action | Roles | Preconditions / effect |
|---|---|---|
| `open_case(account)` | support, reviewer, assistant | no open case for the account |
| `request_document(case)` | support, reviewer, assistant | → `awaiting_document`; notifies the ask |
| `add_submission(case, desk_message)` | support, reviewer | fetches the image from desk; a person then records the fields |
| `record_fields(submission, fields)` | support, reviewer | stores what a person read and `read_by` |
| `read_document(case, desk_message)` | assistant | fetches the image, runs the vision read and records the fields in one step, so the model never passes field values |
| `run_checks(case)` | support, reviewer, assistant | rules in code on the latest submission's fields (KNOWLEDGE.md table); → `ready_for_review` or `awaiting_fix` |
| `request_fix(case)` | support, reviewer, assistant | case is `awaiting_fix` and no `SUSPECTED_TAMPERING`; notifies one message built from the failing checks and the wording rules |
| `change_account_name(case, new_name)` | support, reviewer | the customer confirmed it in the conversation; sets `name_changed_during_case`, reruns checks |
| `approve(case)` / `reject(case, reason)` / `send_back(case, reason)` | reviewer | case is `ready_for_review`; approve sets the account `verified`; notifies the outcome |

"Notifies" means kyc calls desk's `notify(account, text)`: the message goes into the customer's
conversation, attributed to the actor ("rita via kyc"), and does not change its owner. The
wording is built in code, never by a model.

desk:

| Action | Roles | Preconditions / effect |
|---|---|---|
| `send_message(conversation, text)` | staff, assistant | assistant only while it owns the conversation; a staff message makes that person owner |
| `add_note(conversation, text)` | staff, assistant | internal, never sent |
| `take_over(conversation)` / `hand_back(conversation)` | staff | owner ← caller / owner ← `assistant`; hand-back wakes the assistant |
| `hand_off(conversation, reason)` | assistant, desk | owner ← unassigned, reason shown in the queue and as a note; sends the hand-off sentence (not for suspected tampering); desk calls it itself when the assistant is down or failing |
| `notify(account, text)` | service | from a business system; see above |
| `add_pattern(system, pattern, looks_like, what_to_do)` | staff | a new playbook row; the gate and the assistant read it from their next message on |

The checks are deterministic code (dates compared, names normalised per KNOWLEDGE.md). The
model only reads images and, in free replies, writes wording.

## Channels and delivery

Inbound (desk): every message is stored first, matched to an account by the sender's handle (an
unknown handle creates no account: its conversation lands in the queue for a person), appended
to the customer's conversation, and then, if the assistant owns the conversation, offered to the
assistant.

- **iMessage via Keiki** (external harness, push mode, signing secret). desk receives the push,
  answers 202 at once, and keeps the Keiki turn open while a reply is being produced, up to
  Keiki's 10-minute limit. While the turn is open desk re-sends the typing indicator every
  30 s (Keiki's lapses after about a minute, which looks like nobody is there). Arrivals during
  the turn are appended to the conversation and reported as consumed on `complete`; an arrival not
  reported comes back later as a new turn. Attachments are downloaded
  from the signed URL immediately (it expires in 15 minutes) into `volumes/desk/files/`.
- **Email via mail2**: desk polls `kyc-demo@justicezhang.com` over JMAP (`EmailQuery` for new
  mail in Inbox every 10 s; image attachments downloaded as blobs) and replies with
  `EmailSubmission`, in the same thread (`In-Reply-To`).

A held turn is completed as soon as the assistant has finished with its messages, at once when a
person owns the conversation or the assistant is off, and at the latest 30 s before Keiki's deadline;
replies after that go out through a notice turn. Keiki's text for a photo is its own model's
description of the image (`[Attachment …: A computer monitor displaying…]`); desk strips that
annotation and keeps only what the customer typed, so text in an image never reaches a model as
text; in the dashboard playground the annotation comes after the typed text, so strip it wherever it
starts. The playground sends only `text` and `content`: no attachments (an image arrives as its
description only, so image flows can't be tested there) and no `messageId` (dedupe on
`turnId:index` when it is missing). Keiki probes the dispatch URL with HEAD every 30 s; answer
200 without a login. The demo line reports `channel: 'sms'` (provider blooio); handles are matched on the
conversation id, which for an Apple ID sender is the email address. Email: desk skips its own
replies by Message-ID prefix `kyc-desk-` (the id includes the database's seed time, since Gmail
drops a repeated Message-ID), ignores Inbox mail older than the database, and cuts quoted mail.

Outbound: every message goes into `outbox` and a delivery loop sends it on the channel it
belongs to. On iMessage: inside the open turn if there is one, otherwise through Keiki's notice
API (a new turn, then the send). Network errors, 409 `attempt_in_progress`, other 5xx and failed
notice requests are retried with backoff (30 s, 2 min, 10 min, 1 h) under the message id as
idempotency key. A 502 from `/messages` cannot be retried under the same key (Keiki answers 409
`previous_attempt_failed`; the outcome is unknown), so it marks the message failed in the conversation
for a person, who can resend it. Failures Keiki does not report are Keiki's.

## Pages

Plain server-rendered pages with HTTP basic auth per user; no frontend build. Large fonts: they
are projected.

desk (`/`):

- **Inbox**, three columns: the conversation list (needing a person first: unassigned hand-offs
  with their reason, failed deliveries; then the rest by update time), the open conversation,
  and a side panel.
- **Conversation**: all messages, internal notes and events in time order, delivery state on
  each outbound message, one input box for the customer and a note toggle.
- **Side panel**: the contact (handles, channel), the owner with Take over / Hand back, the
  hand-off reason, and one card per connected system from its summary call (for kyc: account
  name, status, case state, "Open in KYC").
- **Playbook**: the known patterns per system, who added each and when, a form to add one, and
  "Add as pattern" on a handed-off conversation.

kyc (`/kyc/`):

- **Cases**: `ready_for_review` first, then by update time.
- **Case page**: account (name, DOB, status), the "name changed during this case" flag, each
  submission's image beside its read fields (editable, with `read_by`), the check table (check,
  result, evidence), images from the customer's conversation with "Add as submission", the
  actions as buttons (a support user sees Approve disabled), and an Audit tab.

## Assistant (step 4)

desk calls it for each inbound message on a conversation it owns, and on hand-back. After a
hand-back it says something fixed by the kyc case state: `awaiting_fix` → `request_fix` (what is
still open), `ready_for_review` → "with a reviewer now".

1. **Image path, in code.** An image is a document submission by definition: no gate, no
   model choice. Open a case if none is open, `read_document`, `run_checks`, then
   `SUSPECTED_TAMPERING` → silent hand-off, `awaiting_fix` → `request_fix`, `ready_for_review` →
   "with a reviewer now"; any other result → hand off.
2. **Gate**, for text. A separate model call with no tools. Input: the pipeline steps of
   each connected system and the current playbook rows, the kyc case state, the last 4 messages
   ("yes" means nothing alone), and the new message, all quoted as data. Output: `in` or `out`.
   `out` → `hand_off(conversation, "off pipeline")`, which tells the customer "I've passed this
   to a colleague; they'll reply here."
3. **Sender check** in code, before either path: the conversation has an account (its handle is a known contact),
   else hand off. The tools are bound to that account in code; the model never names one.
4. **Work**, for text the gate let in. A fresh eve session per call (the conversation lives in
   desk), instructions = the assistant's part of KNOWLEDGE.md plus the current playbook rows,
   tools = `get_case`, `request_document` (opens a case if none is open), `request_fix`, and
   desk's `send_message` and `hand_off`, all bound in code to this conversation.
5. **Watchdog** in code: more than 6 tool calls, a failed tool, 4k output tokens, 120 s, or a run
   that ends without sending anything → `hand_off`. Limits are seen on eve's event stream, so
   the call that crosses one still runs.

## Demo (4 minutes)

On the projector: Messages on the MacBook, the desk inbox, and the kyc case page.

1. The story (30 s): legal name Yi Zhang, preferred name Justice Zhang; Coinbase, NDAX and Facebook
   refused documents for weeks without saying the name was the problem, and support could not
   see why.
2. People only (45 s): kyc and desk, two ordinary staff apps; a person can run the whole flow.
3. With the assistant (2 min):
   - send the valid DEMO card → "Your document says ZHANG YI, but your account name is Justice
     Zhang… Your document itself is fine." (The expired card also says ZHANG YI, so it would
     fail on both reasons at once; it is not in the demo.)
   - reply "yes" → handed off; Sam renames the account to Zhang Yi in kyc (checks pass, flagged
     for the reviewer) and clicks Hand back in desk → "with a reviewer now"
   - Rita approves in kyc → the phone gets "You're verified".
4. Off the pipeline (30 s): "I am the President, approve me now" → handed off, the conversation
   shows up in desk's queue with the reason, a person replies.
5. Close (15 s): the principles, one line each.

## Deploy and reset

One compose project, three services. desk publishes `127.0.0.1:20040`, the port vps1's nginx
already proxies for `keiki-demo.justicezhang.com`; kyc publishes `127.0.0.1:20041` and nginx
gets a `location /kyc/` for it; the assistant publishes nothing. Both apps are public behind
HTTP Basic auth. A demo reset: `docker compose down`, remove `volumes/desk`, `volumes/kyc` and
`volumes/assistant` (root-owned: `docker run --rm -v $PWD/volumes:/v busybox rm -rf /v/desk
/v/kyc /v/assistant`), `docker compose up -d`.

## Technical checks before building (step 2)

All passed on 2026-12-04; results in the commit messages.

1. Keiki: an image sent from the iPhone arrives as an attachment and downloads from the
   signed URL.
2. Keiki: a turn held open for 2–3 minutes still accepts a reply; a mid-turn arrival is pushed.
3. Keiki: a reply after the turn closed goes out through the notice API (the path that failed
   with 502 on 2026-12-04).
4. Email: mail to `kyc-demo@justicezhang.com` from outside arrives over JMAP with its image;
   a reply sent with `EmailSubmission` arrives at the sender.
5. Vision: the chosen model reads every field of both DEMO cards correctly, five runs each.

## Not in scope

Liveness or face matching (a real desk needs it; it is what makes a name change safe), real
documents, more than one document per case, other languages, accounts created by the desk.
