import { bus, db, now } from './db.ts';

// Every state change in desk goes through these functions: pages, the API and the channels call them.

export type Actor = { name: string; role: 'staff' | 'assistant' | 'service' | 'desk' };
export type Conversation = {
  id: number; account_id: number | null; handle: string | null; owner: string;
  handoff_reason: string | null; updated_at: string;
};

export class ActionError extends Error {
  status: 400 | 403 | 404 | 409;
  constructor(status: 400 | 403 | 404 | 409, message: string) {
    super(message);
    this.status = status;
  }
}

const HANDOFF_SENTENCE = "I've passed this to a colleague; they'll reply here.";

export function getConversation(id: number) {
  const c = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as Conversation | undefined;
  if (!c) throw new ActionError(404, `no conversation ${id}`);
  return c;
}

function conversationForAccount(accountId: number) {
  const found = db.prepare('SELECT * FROM conversations WHERE account_id = ?').get(accountId) as Conversation | undefined;
  if (found) return found;
  const { lastInsertRowid } = db.prepare(
    "INSERT INTO conversations (account_id, owner, updated_at) VALUES (?, 'assistant', ?)").run(accountId, now());
  return getConversation(Number(lastInsertRowid));
}

function conversationForSender(channel: string, address: string) {
  const contact = db.prepare('SELECT account_id FROM contacts WHERE channel = ? AND address = ? COLLATE NOCASE')
    .get(channel, address) as { account_id: number | null } | undefined;
  if (contact?.account_id) return conversationForAccount(contact.account_id);
  const handle = `${channel}:${address}`;
  const found = db.prepare('SELECT * FROM conversations WHERE handle = ?').get(handle) as Conversation | undefined;
  if (found) return found;
  const { lastInsertRowid } = db.prepare(
    "INSERT INTO conversations (handle, owner, handoff_reason, updated_at) VALUES (?, 'unassigned', ?, ?)")
    .run(handle, 'Unknown sender: no account for this handle', now());
  return getConversation(Number(lastInsertRowid));
}

function addMessage(conversationId: number, m: {
  kind: 'in' | 'out' | 'note' | 'event'; author: string; text: string; channel?: string; address?: string;
  externalId?: string; attachment?: string; meta?: Record<string, unknown>; deliveryState?: string;
}) {
  const at = now();
  const { lastInsertRowid } = db.prepare(`INSERT INTO messages
    (conversation_id, kind, channel, address, external_id, author, text, attachment, meta, delivery_state, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    conversationId, m.kind, m.channel ?? null, m.address ?? null, m.externalId ?? null, m.author, m.text,
    m.attachment ?? null, m.meta ? JSON.stringify(m.meta) : null, m.deliveryState ?? null, at);
  db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(at, conversationId);
  return Number(lastInsertRowid);
}

const event = (conversationId: number, text: string) => addMessage(conversationId, { kind: 'event', author: 'desk', text });

function setOwner(conversationId: number, owner: string, reason: string | null) {
  db.prepare('UPDATE conversations SET owner = ?, handoff_reason = ?, updated_at = ? WHERE id = ?')
    .run(owner, reason, now(), conversationId);
}

// Replies go back the way the customer last wrote; with no inbound yet, to the account's iMessage handle first.
function queueOut(c: Conversation, author: string, text: string, meta?: Record<string, unknown>) {
  const last = db.prepare(`SELECT channel, address FROM messages
    WHERE conversation_id = ? AND kind = 'in' ORDER BY id DESC LIMIT 1`).get(c.id) as { channel: string; address: string } | undefined;
  const to = last ?? db.prepare(`SELECT channel, address FROM contacts WHERE account_id = ?
    ORDER BY channel = 'imessage' DESC LIMIT 1`).get(c.account_id) as { channel: string; address: string } | undefined;
  if (!to) throw new ActionError(409, `conversation ${c.id} has no address to send to`);
  const id = addMessage(c.id, { kind: 'out', author, text, channel: to.channel, address: to.address, deliveryState: 'queued', meta });
  db.prepare('INSERT INTO outbox (message_id, next_attempt_at) VALUES (?, ?)').run(id, now());
  bus.emit('outbox');
  return id;
}

function transaction<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// The assistant runs one call at a time per conversation; desk waits for it (a held Keiki turn depends on that).
const running = new Map<number, Promise<void>>();

type AssistantEvent = { event: 'message' | 'handback' | 'propose'; message_id?: number };

function runAssistant(conversationId: number, body: AssistantEvent) {
  const previous = running.get(conversationId) ?? Promise.resolve();
  const next = previous.then(() => callAssistant(conversationId, body));
  running.set(conversationId, next);
  return next;
}

async function callAssistant(conversationId: number, body: AssistantEvent) {
  if (body.event !== 'propose' && getConversation(conversationId).owner !== 'assistant') return;
  const url = process.env.ASSISTANT_URL;
  if (!url) {
    handOff({ name: 'desk', role: 'desk' }, conversationId, 'Assistant is off', true);
    return;
  }
  try {
    const res = await fetch(`${url}/run`, {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.ASSISTANT_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ conversation_id: conversationId, ...body }),
      signal: AbortSignal.timeout(200_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  } catch (e) {
    console.error(`[assistant] conversation ${conversationId}: ${(e as Error).message}`);
    // A failed proposal run costs nothing: the policy simply gets no proposal.
    if (body.event !== 'propose' && getConversation(conversationId).owner === 'assistant')
      handOff({ name: 'desk', role: 'desk' }, conversationId, `Assistant failed: ${(e as Error).message}`, false);
  }
}

// Inbound from a channel: store first, then let the assistant work if it owns the conversation.
export async function receive(input: {
  channel: 'imessage' | 'email'; address: string; externalId: string; text: string;
  attachment?: string; meta?: Record<string, unknown>;
}) {
  const phrase = process.env.RESET_PHRASE;
  if (phrase && input.text.trim() === phrase) return resetTester(input.channel, input.address);

  const dup = db.prepare('SELECT id, conversation_id FROM messages WHERE external_id = ?').get(input.externalId) as
    { id: number; conversation_id: number } | undefined;
  if (dup) return { duplicate: true, conversationId: dup.conversation_id, messageId: dup.id };

  const c = conversationForSender(input.channel, input.address);
  const author = c.account_id ? 'customer' : input.address;
  const messageId = addMessage(c.id, {
    kind: 'in', author, text: input.text, channel: input.channel, address: input.address,
    externalId: input.externalId, attachment: input.attachment, meta: input.meta,
  });
  bus.emit('inbound', c.id, messageId);
  if (c.owner === 'assistant') await runAssistant(c.id, { event: 'message', message_id: messageId });
  return { duplicate: false, conversationId: c.id, messageId };
}

// cites: the policy codes (or 'CASE') an assistant reply rests on, shown to staff.
export function sendMessage(actor: Actor, conversationId: number, text: string, cites?: string[]) {
  return transaction(() => {
    const c = getConversation(conversationId);
    if (!text.trim()) throw new ActionError(400, 'empty message');
    if (actor.role === 'assistant' && c.owner !== 'assistant')
      throw new ActionError(403, `the assistant does not own conversation ${c.id} (owner: ${c.owner})`);
    if (actor.role === 'staff' && c.owner !== actor.name) {
      setOwner(c.id, actor.name, null);
      event(c.id, `${actor.name} took over`);
    }
    return queueOut(c, actor.name, text.trim(), cites?.length ? { cites } : undefined);
  });
}

// One line per assistant step (tool call, input check, watchdog), shown to staff in the timeline, never sent.
export function addAssistantEvent(conversationId: number, text: string) {
  getConversation(conversationId);
  if (!text.trim()) throw new ActionError(400, 'empty event');
  return addMessage(conversationId, { kind: 'event', author: 'assistant', text: text.trim().slice(0, 300) });
}

export function addNote(actor: Actor, conversationId: number, text: string) {
  getConversation(conversationId);
  if (!text.trim()) throw new ActionError(400, 'empty note');
  return addMessage(conversationId, { kind: 'note', author: actor.name, text: text.trim() });
}

export function takeOver(actor: Actor, conversationId: number) {
  const c = getConversation(conversationId);
  if (c.owner === actor.name) return;
  setOwner(c.id, actor.name, null);
  event(c.id, `${actor.name} took over`);
}

export function handBack(actor: Actor, conversationId: number) {
  const c = getConversation(conversationId);
  if (!c.account_id) throw new ActionError(409, 'an unknown sender stays with a person');
  if (c.owner === 'assistant') return;
  const answered = personAnsweredSinceHandoff(c.id);
  setOwner(c.id, 'assistant', null);
  event(c.id, `${actor.name} handed back to the assistant`);
  void runAssistant(c.id, { event: 'handback' });
  // What a person did with a hand-off may be a gap in the policy: the assistant drafts a section for staff to accept.
  if (answered) void runAssistant(c.id, { event: 'propose' });
}

// A staff message to the customer after the last hand-off.
function personAnsweredSinceHandoff(conversationId: number) {
  const handoff = db.prepare(`SELECT max(id) AS id FROM messages WHERE conversation_id = ? AND kind = 'event'
    AND text LIKE '%handed off:%'`).get(conversationId) as { id: number | null };
  if (!handoff.id) return false;
  return !!db.prepare(`SELECT 1 FROM messages WHERE conversation_id = ? AND id > ? AND kind = 'out'
    AND author NOT IN ('assistant', 'desk') AND author NOT LIKE '% via %'`).get(conversationId, handoff.id);
}

export function handOff(actor: Actor, conversationId: number, reason: string, silent: boolean) {
  transaction(() => {
    const c = getConversation(conversationId);
    if (actor.role === 'assistant' && c.owner !== 'assistant')
      throw new ActionError(403, `the assistant does not own conversation ${c.id}`);
    setOwner(c.id, 'unassigned', reason);
    if (!silent) queueOut(c, 'assistant', HANDOFF_SENTENCE);
    event(c.id, `${actor.name === 'desk' ? 'Desk' : 'Assistant'} handed off: ${reason}`);
  });
}

// A business system writes to the customer: attributed to the person or assistant who acted there; the owner stays.
export function notify(accountId: number, text: string, author: string) {
  return transaction(() => queueOut(conversationForAccount(accountId), author, text));
}

// Staff edit the rules in place; each section and rule shows who changed it last.
export function savePolicySection(actor: Actor, p: { code: string; system: string; title: string; body: string }) {
  if (!/^P-[A-Z]+-\d+$/.test(p.code)) throw new ActionError(400, 'a policy code looks like P-DOC-1');
  if (!p.title.trim() || !p.body.trim()) throw new ActionError(400, 'title and text are required');
  db.prepare(`INSERT INTO policy (code, system, title, body, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (code) DO UPDATE SET system = excluded.system, title = excluded.title, body = excluded.body,
    updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(p.code, p.system, p.title.trim(), p.body.trim(), actor.name, now());
}

export type Proposal = { id: number; conversation_id: number; code: string; title: string; body: string; why: string; state: string; proposed_at: string };

export function proposeSection(conversationId: number, p: { code: string; title: string; body: string; why: string }) {
  getConversation(conversationId);
  if (!/^P-[A-Z]+-\d+$/.test(p.code)) throw new ActionError(400, 'a policy code looks like P-DOC-1');
  if (!p.title.trim() || !p.body.trim() || !p.why.trim()) throw new ActionError(400, 'title, text and why are required');
  const { lastInsertRowid } = db.prepare(`INSERT INTO proposals (conversation_id, code, title, body, why, proposed_at)
    VALUES (?, ?, ?, ?, ?, ?)`).run(conversationId, p.code, p.title.trim(), p.body.trim(), p.why.trim(), now());
  addMessage(conversationId, { kind: 'event', author: 'assistant', text: `proposed policy section ${p.code} ${p.title.trim()}: waiting for staff` });
  return Number(lastInsertRowid);
}

const pendingProposal = (id: number) => {
  const p = db.prepare("SELECT * FROM proposals WHERE id = ? AND state = 'pending'").get(id) as Proposal | undefined;
  if (!p) throw new ActionError(409, `proposal ${id} is not pending`);
  return p;
};

// A person accepts the proposal as it stands or as they edited it; it becomes a section under their name.
export function acceptProposal(actor: Actor, id: number, s: { code: string; system: string; title: string; body: string }) {
  transaction(() => {
    const p = pendingProposal(id);
    savePolicySection(actor, s);
    db.prepare("UPDATE proposals SET state = 'accepted', decided_by = ?, decided_at = ? WHERE id = ?").run(actor.name, now(), id);
    event(p.conversation_id, `${actor.name} accepted the assistant's proposal as ${s.code}`);
  });
}

export function dismissProposal(actor: Actor, id: number) {
  const p = pendingProposal(id);
  db.prepare("UPDATE proposals SET state = 'dismissed', decided_by = ?, decided_at = ? WHERE id = ?").run(actor.name, now(), id);
  event(p.conversation_id, `${actor.name} dismissed the assistant's proposal ${p.code}`);
}

export function saveHandoffRule(actor: Actor, r: { code: string; when_text: string; why: string; action: string; say: string }) {
  if (!/^[HD]-\d+$/.test(r.code)) throw new ActionError(400, 'a rule code looks like H-8 (hand off) or D-3 (decline)');
  if (!r.when_text.trim() || !r.why.trim()) throw new ActionError(400, 'when and why are required');
  if (r.action === 'hand off' ? r.say !== 'sentence' && r.say !== 'nothing' : r.action !== 'decline' || !r.say.trim())
    throw new ActionError(400, "a hand-off says 'sentence' or 'nothing'; a decline needs the reply text");
  if ((r.action === 'decline') !== r.code.startsWith('D-')) throw new ActionError(400, 'D- codes decline, H- codes hand off');
  db.prepare(`INSERT INTO handoff_rules (code, when_text, why, action, say, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (code) DO UPDATE SET when_text = excluded.when_text, why = excluded.why, action = excluded.action,
    say = excluded.say, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(r.code, r.when_text.trim(), r.why.trim(), r.action, r.say.trim(), actor.name, now());
}

// Test only: a known contact who sends RESET_PHRASE gets their account, cases and conversation back to the
// start in every connected system. The phrase itself is not stored and never reaches the assistant.
async function resetTester(channel: string, address: string) {
  const contact = db.prepare('SELECT account_id FROM contacts WHERE channel = ? AND address = ? COLLATE NOCASE')
    .get(channel, address) as { account_id: number | null } | undefined;
  if (!contact?.account_id) return { duplicate: true, conversationId: 0, messageId: 0 };
  const accountId = contact.account_id;
  for (const s of JSON.parse(process.env.SYSTEMS ?? '[]') as { name: string; api: string }[]) {
    const res = await fetch(`${s.api}/api/accounts/${accountId}/reset`, {
      method: 'POST', headers: { authorization: `Bearer ${process.env.SERVICE_TOKEN}` }, signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`[reset] ${s.name} account ${accountId}: HTTP ${res.status} ${await res.text()}`);
  }
  const c = transaction(() => {
    const handles = (db.prepare('SELECT channel, address FROM contacts WHERE account_id = ?').all(accountId) as
      { channel: string; address: string }[]).map((h) => `${h.channel}:${h.address}`);
    const ids = (db.prepare(`SELECT id FROM conversations WHERE account_id = ? OR handle IN (${handles.map(() => '?').join(',') || "''"})`)
      .all(accountId, ...handles) as { id: number }[]).map((r) => r.id);
    for (const id of ids) {
      db.prepare('DELETE FROM outbox WHERE message_id IN (SELECT id FROM messages WHERE conversation_id = ?)').run(id);
      db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
      db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
    }
    return conversationForAccount(accountId);
  });
  queueOut(c, 'desk', 'Test reset: your account, case and this conversation are back to the start.');
  console.log(`[reset] account ${accountId} by ${channel}:${address}`);
  return { duplicate: false, conversationId: c.id, messageId: 0 };
}
