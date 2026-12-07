import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { basicAuth } from 'hono/basic-auth';
import { HTTPException } from 'hono/http-exception';
import {
  acceptProposal, ActionError, type Actor, addAssistantEvent, addNote, dismissProposal, getConversation, handBack, handOff, notify,
  type Proposal, proposeSection, saveHandoffRule, savePolicySection, sendMessage, takeOver,
} from './actions.ts';
import { db, filesDir } from './db.ts';
import { resend, startDelivery } from './delivery.ts';
import { startEmail } from './email.ts';
import { keikiRoutes } from './keiki.ts';
import { seed } from './seed.ts';
import { type HandoffRule, inboxPage, type ListItem, type Message, policyPage, type Section, type Summary, teachPage } from './views.ts';

// Connected business systems: SYSTEMS='[{"name":"KYC","api":"http://kyc:3000/kyc","web":"/kyc"}]'
const systems = JSON.parse(process.env.SYSTEMS ?? '[]') as { name: string; api: string; web: string }[];
const staff = ['sam', 'rita'];

seed();

type Env = { Variables: { actor: Actor } };
const app = new Hono<Env>();

// Channels and health probes need no login.
app.route('/', keikiRoutes);

// Assistant and business systems use bearer tokens.
app.use('/api/*', async (c, next) => {
  const token = c.req.header('authorization')?.replace(/^Bearer /, '');
  if (token && token === process.env.ASSISTANT_TOKEN) c.set('actor', { name: 'assistant', role: 'assistant' });
  else if (token && token === process.env.SERVICE_TOKEN) c.set('actor', { name: 'service', role: 'service' });
  else return c.json({ error: 'unauthorized' }, 401);
  await next();
});

// Staff pages use HTTP basic auth, one login per person.
app.use('*', async (c, next) => {
  if (c.req.path.startsWith('/api/')) return next();
  return basicAuth({
    verifyUser: (user, password, ctx) => {
      if (!staff.includes(user) || password !== process.env[`${user.toUpperCase()}_PASSWORD`]) return false;
      ctx.set('actor', { name: user, role: 'staff' });
      return true;
    },
  })(c, next);
});

app.onError((e, c) => {
  if (e instanceof HTTPException) return e.getResponse();
  if (e instanceof ActionError) return c.json({ error: e.message }, e.status);
  console.error(e);
  return c.json({ error: (e as Error).message }, 500);
});

const role = (c: Context<Env>, ...roles: Actor['role'][]) => {
  const actor = c.get('actor');
  if (!roles.includes(actor.role)) throw new ActionError(403, `${actor.role} may not do this`);
  return actor;
};

// --- API for the assistant and business systems ---

app.get('/api/conversations/:id', (c) => {
  role(c, 'assistant');
  const conv = getConversation(Number(c.req.param('id')));
  const messages = (db.prepare(`SELECT id, kind, author, text, attachment IS NOT NULL AS has_attachment, created_at
    FROM messages WHERE conversation_id = ? ORDER BY id`).all(conv.id) as Record<string, unknown>[])
    .map((m) => ({ ...m, has_attachment: Boolean(m.has_attachment) }));
  return c.json({ ...conv, messages });
});
app.post('/api/conversations/:id/messages', async (c) => {
  const { text, cites } = await c.req.json<{ text: string; cites?: string[] }>();
  return c.json({ id: sendMessage(role(c, 'assistant'), Number(c.req.param('id')), text, cites) });
});
app.post('/api/conversations/:id/handoff', async (c) => {
  const { reason, silent } = await c.req.json<{ reason: string; silent?: boolean }>();
  handOff(role(c, 'assistant'), Number(c.req.param('id')), reason, Boolean(silent));
  return c.json({ ok: true });
});
app.post('/api/conversations/:id/notes', async (c) => {
  const { text } = await c.req.json<{ text: string }>();
  return c.json({ id: addNote(role(c, 'assistant'), Number(c.req.param('id')), text) });
});
app.post('/api/conversations/:id/proposals', async (c) => {
  role(c, 'assistant');
  const b = await c.req.json<{ code: string; title: string; body: string; why: string }>();
  return c.json({ id: proposeSection(Number(c.req.param('id')), b) });
});
app.post('/api/conversations/:id/events', async (c) => {
  role(c, 'assistant');
  const { text } = await c.req.json<{ text: string }>();
  return c.json({ id: addAssistantEvent(Number(c.req.param('id')), text) });
});
app.get('/api/policy', (c) => {
  role(c, 'assistant');
  return c.json({ sections: sections(), handoffs: handoffRules() });
});
app.get('/api/messages/:id/attachment', (c) => {
  role(c, 'assistant', 'service');
  const m = db.prepare('SELECT attachment FROM messages WHERE id = ?').get(Number(c.req.param('id'))) as
    { attachment: string | null } | undefined;
  if (!m?.attachment) throw new ActionError(404, 'no attachment on this message');
  return c.body(readFileSync(`${filesDir}/${m.attachment}`), 200, { 'content-type': contentType(m.attachment) });
});
app.post('/api/notify', async (c) => {
  role(c, 'service');
  const { account_id, text, author } = await c.req.json<{ account_id: number; text: string; author: string }>();
  return c.json({ id: notify(account_id, text, author) });
});
app.get('/api/accounts/:id/images', (c) => {
  role(c, 'service');
  return c.json(db.prepare(`SELECT m.id AS message_id, m.created_at FROM messages m
    JOIN conversations v ON v.id = m.conversation_id
    WHERE v.account_id = ? AND m.kind = 'in' AND m.attachment IS NOT NULL ORDER BY m.id`).all(Number(c.req.param('id'))));
});

function contentType(name: string) {
  const ext = name.split('.').pop()!.toLowerCase();
  return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', heic: 'image/heic', gif: 'image/gif', webp: 'image/webp' }[ext]
    ?? 'application/octet-stream';
}

// --- Staff pages ---

app.use('/public/*', serveStatic({ root: './' }));
app.get('/files/:name', (c) => {
  const name = c.req.param('name');
  if (name.includes('/') || name.startsWith('.')) throw new ActionError(400, 'bad file name');
  return c.body(readFileSync(`${filesDir}/${name}`), 200, { 'content-type': contentType(name) });
});

// Changes whenever a message arrives or an owner changes; pages poll it.
const state = () => {
  const r = db.prepare(`SELECT (SELECT max(id) FROM messages) AS m, (SELECT max(updated_at) FROM conversations) AS u,
    (SELECT max(updated_at) FROM policy) || (SELECT max(updated_at) FROM handoff_rules) AS p, (SELECT count(*) FROM messages WHERE delivery_state = 'sent') AS s`).get() as Record<string, unknown>;
  return `${r.m}|${r.u}|${r.p}|${r.s}`;
};
app.get('/state', (c) => c.text(state()));

async function summaries(accountId: number): Promise<Summary[]> {
  const answers = await Promise.all(systems.map(async (s) => {
    try {
      const res = await fetch(`${s.api}/api/accounts/${accountId}/summary`, {
        headers: { authorization: `Bearer ${process.env.SERVICE_TOKEN}` }, signal: AbortSignal.timeout(3000),
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json() as Omit<Summary, 'system' | 'url'> & { path: string };
      return { ...body, system: s.name, url: `${s.web}${body.path}` };
    } catch (e) {
      console.error(`[summary] ${s.name} account ${accountId}: ${(e as Error).message}`);
      return { system: s.name, account_name: '', title: 'Unavailable', state: '', detail: (e as Error).message, url: s.web };
    }
  }));
  return answers.filter((a) => a !== null);
}

async function inbox(c: Context<Env>, openId?: number, error?: string) {
  const rows = db.prepare(`SELECT v.*, (SELECT CASE WHEN attachment IS NOT NULL AND text = '' THEN '[image]' ELSE text END
      FROM messages WHERE conversation_id = v.id AND kind IN ('in', 'out') ORDER BY id DESC LIMIT 1) AS last,
    (SELECT count(*) FROM messages WHERE conversation_id = v.id AND delivery_state = 'failed') AS failed
    FROM conversations v ORDER BY v.updated_at DESC`).all() as (Omit<ListItem, 'name'>)[];
  const sums = new Map(await Promise.all(rows.filter((r) => r.account_id).map(async (r) =>
    [r.id, await summaries(r.account_id!)] as const)));
  const list: ListItem[] = rows.map((r) => ({
    ...r, name: sums.get(r.id)?.find((s) => s.account_name)?.account_name || r.handle?.replace(/^\w+:/, '') || `Account ${r.account_id}`,
  }));
  const open = list.find((r) => r.id === openId) ?? list.find((r) => r.owner === 'unassigned') ?? list[0];
  const messages = open ? db.prepare(`SELECT m.*, o.last_error FROM messages m LEFT JOIN outbox o ON o.message_id = m.id
    WHERE m.conversation_id = ? ORDER BY m.id`).all(open.id) as Message[] : [];
  const handles = open ? (open.account_id
    ? db.prepare('SELECT channel, address FROM contacts WHERE account_id = ?').all(open.account_id)
    : [{ channel: open.handle!.split(':')[0], address: open.handle!.replace(/^\w+:/, '') }]) as { channel: string; address: string }[] : [];
  return c.html(inboxPage(c.get('actor').name, state(), list, open, messages, handles, open ? sums.get(open.id) ?? [] : [], error));
}

// A failed form action re-renders the page with the reason instead of a JSON error.
const form = (handler: (c: Context<Env>, id: number) => Promise<void> | void) => async (c: Context<Env>) => {
  const id = Number(c.req.param('id'));
  try {
    await handler(c, id);
  } catch (e) {
    if (e instanceof ActionError) return inbox(c, id, e.message);
    throw e;
  }
  return c.redirect(`/c/${id}`, 303);
};

app.get('/', (c) => inbox(c));
app.get('/c/:id', (c) => inbox(c, Number(c.req.param('id'))));
app.get('/a/:accountId', (c) => {
  const conv = db.prepare('SELECT id FROM conversations WHERE account_id = ?').get(Number(c.req.param('accountId'))) as { id: number } | undefined;
  return c.redirect(conv ? `/c/${conv.id}` : '/');
});
app.post('/c/:id/send', form(async (c, id) => {
  const body = await c.req.parseBody();
  const text = String(body.text ?? '');
  if (body.as === 'note') addNote(c.get('actor'), id, text);
  else sendMessage(c.get('actor'), id, text);
}));
app.post('/c/:id/take', form((c, id) => takeOver(c.get('actor'), id)));
app.post('/c/:id/handback', form((c, id) => handBack(c.get('actor'), id)));
app.post('/c/:id/resend/:mid', form((c) => {
  try {
    resend(Number(c.req.param('mid')));
  } catch (e) {
    throw new ActionError(409, (e as Error).message);
  }
}));

const sections = () => db.prepare('SELECT * FROM policy ORDER BY rowid').all() as Section[];
const handoffRules = () => (db.prepare('SELECT * FROM handoff_rules').all() as HandoffRule[])
  .sort((a, b) => a.code[0].localeCompare(b.code[0]) * -1 || Number(a.code.slice(2)) - Number(b.code.slice(2)));
const proposals = () => db.prepare("SELECT * FROM proposals WHERE state = 'pending' ORDER BY id").all() as Proposal[];
const policy = (c: Context<Env>, error?: string) =>
  c.html(policyPage(c.get('actor').name, state(), proposals(), sections(), handoffRules(), systems.map((s) => s.name), error));

// A failed edit re-renders the Policy page with the reason.
const policyForm = (handler: (actor: Actor, b: Record<string, string>) => void) => async (c: Context<Env>) => {
  const raw = await c.req.parseBody();
  const b = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, String(v)]));
  try {
    handler(c.get('actor'), b);
  } catch (e) {
    if (e instanceof ActionError) return policy(c, e.message);
    throw e;
  }
  return c.redirect(`/policy#${b.code}`, 303);
};

// Feedback drafts are short-lived, staff-bound and never part of the active policy.
const TEACH_REPLY = "I can help with identity verification. Please tell me what you need help with.";
const feedbackDrafts = new Map<string, { actor: string; conversation: number; expires: number }>();
const teach = (c: Context<Env>, id: number, feedback = '',
  draft?: { token: string; when_text: string; why: string }, error?: string) => {
  getConversation(id);
  return c.html(teachPage(role(c, 'staff').name, id, TEACH_REPLY, feedback, draft, error));
};
app.get('/c/:id/teach', (c) => teach(c, Number(c.req.param('id'))));
app.post('/c/:id/teach', async (c) => {
  const actor = role(c, 'staff');
  const id = Number(c.req.param('id'));
  getConversation(id);
  const body = await c.req.parseBody();
  const feedback = String(body.feedback ?? '').trim();
  if (!feedback || feedback.length > 1500) return teach(c, id, '', undefined, 'Feedback must be 1–1500 characters.');
  if (!process.env.ASSISTANT_URL || !process.env.ASSISTANT_TOKEN)
    return teach(c, id, feedback, undefined, 'Assistant is not configured.');
  try {
    // Only the staff-authored, generalized feedback is sent, not the customer conversation.
    const res = await fetch(process.env.ASSISTANT_URL.replace(/\/$/, '') + '/propose-rule', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.ASSISTANT_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ feedback }), signal: AbortSignal.timeout(35_000),
    });
    if (!res.ok) throw new Error('proposal unavailable');
    const p = await res.json() as { status?: string; when_text?: string; why?: string };
    if (p.status === 'none') return teach(c, id, feedback, undefined, 'No safe new decline rule was identified. Existing rules remain unchanged.');
    if (p.status !== 'proposal' || typeof p.when_text !== 'string' || typeof p.why !== 'string' ||
        !p.when_text.trim() || !p.why.trim() || p.when_text.length > 600 || p.why.length > 600)
      throw new Error('invalid proposal');
    const now = Date.now();
    for (const [token, draft] of feedbackDrafts) if (draft.expires <= now) feedbackDrafts.delete(token);
    if (feedbackDrafts.size >= 100) return teach(c, id, feedback, undefined, 'Too many pending proposals; try again after they expire.');
    const token = randomUUID();
    feedbackDrafts.set(token, { actor: actor.name, conversation: id, expires: now + 15 * 60_000 });
    return teach(c, id, feedback, { token, when_text: p.when_text, why: p.why });
  } catch {
    return teach(c, id, feedback, undefined, 'Could not generate a candidate rule. Active policy is unchanged.');
  }
});
app.post('/c/:id/teach/approve', async (c) => {
  const actor = role(c, 'staff');
  const id = Number(c.req.param('id'));
  getConversation(id);
  const body = await c.req.parseBody();
  const token = String(body.token ?? '');
  const draft = feedbackDrafts.get(token);
  if (!draft || draft.actor !== actor.name || draft.conversation !== id || draft.expires <= Date.now())
    return teach(c, id, '', undefined, 'This proposal has expired or is not yours. Generate a new candidate.');
  const when_text = String(body.when_text ?? '').trim();
  const why = String(body.why ?? '').trim();
  if (!when_text || !why || when_text.length > 600 || why.length > 600)
    return teach(c, id, '', { token, when_text, why }, 'Both fields must be 1–600 characters.');
  // Allocate a new D-code synchronously: never overwrite an existing rule.
  const { n } = db.prepare("SELECT coalesce(max(CAST(substr(code, 3) AS INTEGER)), 0) AS n FROM handoff_rules WHERE code LIKE 'D-%'").get() as { n: number };
  const code = `D-${n + 1}`;
  saveHandoffRule(actor, { code, when_text, why, action: 'decline', say: TEACH_REPLY });
  feedbackDrafts.delete(token);
  addNote(actor, id, `Staff approved new decline rule ${code} from an AI-generated feedback proposal.`);
  return c.redirect(`/policy#${code}`, 303);
});

app.get('/policy', (c) => policy(c));
app.post('/policy/section', policyForm((actor, b) =>
  savePolicySection(actor, { code: b.code.trim(), system: b.system, title: b.title ?? '', body: b.body ?? '' })));
app.post('/policy/proposals/:id/accept', (c) => policyForm((actor, b) =>
  acceptProposal(actor, Number(c.req.param('id')), { code: b.code.trim(), system: b.system, title: b.title ?? '', body: b.body ?? '' }))(c));
app.post('/policy/proposals/:id/dismiss', (c) => policyForm((actor) => dismissProposal(actor, Number(c.req.param('id'))))(c));
app.post('/policy/handoff', policyForm((actor, b) =>
  saveHandoffRule(actor, {
    code: b.code.trim(), when_text: b.when_text ?? '', why: b.why ?? '', action: b.action,
    say: b.action === 'decline' ? b.decline_text ?? '' : b.say,
  })));

startDelivery();
startEmail();
const port = Number(process.env.PORT ?? 3000);
serve({ fetch: app.fetch, port }, () => console.log(`desk on :${port}`));
