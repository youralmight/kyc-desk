import { readFileSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { basicAuth } from 'hono/basic-auth';
import { HTTPException } from 'hono/http-exception';
import {
  ActionError, type Actor, addSubmission, approve, caseForAccount, changeAccountName, getAccount, getCase, openCase,
  readDocument, recordFields, reject, requestDocument, requestFix, resetAccount, runChecksAction, sendBack,
} from './actions.ts';
import { db, filesDir, seed } from './db.ts';
import { type AuditRow, auditPage, casePage, casesPage, type ListRow, stateText } from './views.ts';

const staff: Record<string, Actor['role']> = { sam: 'support', rita: 'reviewer' };
const deskUrl = process.env.DESK_URL ?? 'http://desk:3000';
const deskPublic = process.env.DESK_PUBLIC_URL ?? '';

seed();

type Env = { Variables: { actor: Actor | 'service' } };
const app = new Hono<Env>({ strict: false }).basePath('/kyc');

// desk and the assistant use bearer tokens; people use HTTP basic auth.
app.use('*', async (c, next) => {
  if (c.req.path.startsWith('/kyc/api/')) {
    const token = c.req.header('authorization')?.replace(/^Bearer /, '');
    if (token && token === process.env.ASSISTANT_TOKEN) c.set('actor', { name: 'assistant', role: 'assistant' });
    else if (token && token === process.env.SERVICE_TOKEN) c.set('actor', 'service');
    else return c.json({ error: 'unauthorized' }, 401);
    return next();
  }
  return basicAuth({
    verifyUser: (user, password, ctx) => {
      if (!staff[user] || password !== process.env[`${user.toUpperCase()}_PASSWORD`]) return false;
      ctx.set('actor', { name: user, role: staff[user] });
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

const person = (c: Context<Env>) => {
  const a = c.get('actor');
  if (a === 'service') throw new ActionError(403, 'service token cannot act on cases');
  return a;
};

// --- API: desk's summary card, and the assistant's actions ---

app.get('/api/accounts/:id/summary', (c) => {
  const account = getAccount(Number(c.req.param('id')));
  const k = caseForAccount(account.id);
  const failing = k?.submissions.at(-1)?.checks.filter((x) => x.code !== 'PASS') ?? [];
  return c.json({
    account_name: account.name,
    title: k ? `Case #${k.id}` : `No case · ${account.status}`,
    state: k ? stateText(k.state) : '',
    detail: failing.map((x) => `${x.code}: ${x.evidence}`).join('\n'),
    path: k ? `/cases/${k.id}` : '/',
  });
});
app.post('/api/accounts/:id/reset', (c) => {
  if (c.get('actor') !== 'service') throw new ActionError(403, 'only desk resets test accounts');
  resetAccount(Number(c.req.param('id')));
  return c.json({ ok: true });
});
app.get('/api/accounts/:id/case', (c) => {
  person(c);
  const k = caseForAccount(Number(c.req.param('id')));
  if (!k) throw new ActionError(404, 'no case for this account');
  return c.json(k);
});
app.post('/api/accounts/:id/cases', (c) => c.json(openCase(person(c), Number(c.req.param('id')))));
app.post('/api/cases/:id/request-document', async (c) => c.json(await requestDocument(person(c), Number(c.req.param('id')))));
app.post('/api/cases/:id/read-document', async (c) => {
  const { message_id } = await c.req.json<{ message_id: number }>();
  return c.json(await readDocument(person(c), Number(c.req.param('id')), message_id));
});
app.post('/api/cases/:id/run-checks', (c) => c.json(runChecksAction(person(c), Number(c.req.param('id')))));
app.post('/api/cases/:id/request-fix', async (c) => c.json(await requestFix(person(c), Number(c.req.param('id')))));

// --- Staff pages ---

app.use('/public/*', serveStatic({ root: './', rewriteRequestPath: (p) => p.replace(/^\/kyc/, '') }));
app.get('/files/:name', (c) => {
  const name = c.req.param('name');
  if (name.includes('/') || name.startsWith('.')) throw new ActionError(400, 'bad file name');
  return c.body(readFileSync(`${filesDir}/${name}`), 200, { 'content-type': name.endsWith('.png') ? 'image/png' : 'image/jpeg' });
});
// Thumbnails of the customer's images, fetched from desk with the service token.
app.get('/desk-images/:messageId', async (c) => {
  const res = await fetch(`${deskUrl}/api/messages/${Number(c.req.param('messageId'))}/attachment`, {
    headers: { authorization: `Bearer ${process.env.SERVICE_TOKEN}` }, signal: AbortSignal.timeout(10_000),
  });
  return c.body(await res.arrayBuffer(), res.status as 200, { 'content-type': res.headers.get('content-type') ?? 'image/jpeg' });
});

const state = () => {
  const r = db.prepare('SELECT (SELECT max(id) FROM audit) AS a, (SELECT max(updated_at) FROM cases) AS u').get() as Record<string, unknown>;
  return `${r.a}|${r.u}`;
};
app.get('/state', (c) => c.text(state()));

function casesList(c: Context<Env>, error?: string) {
  const rows = db.prepare(`SELECT k.id, k.account_id, a.name, k.state, k.name_changed_during_case, k.updated_at,
      (SELECT COALESCE(group_concat(x.code, ' '), 'all pass') FROM checks x WHERE x.submission_id =
        (SELECT max(id) FROM submissions WHERE case_id = k.id) AND x.code != 'PASS') AS latest,
      (SELECT count(*) FROM submissions WHERE case_id = k.id) AS subs
    FROM cases k JOIN accounts a ON a.id = k.account_id
    ORDER BY k.state = 'ready_for_review' DESC, k.state IN ('approved', 'rejected'), k.updated_at DESC`).all() as (ListRow & { subs: number })[];
  const openable = db.prepare(`SELECT id, name FROM accounts WHERE id NOT IN
    (SELECT account_id FROM cases WHERE state NOT IN ('approved', 'rejected')) ORDER BY name`).all() as { id: number; name: string }[];
  return c.html(casesPage(person(c), state(), rows.map((r) => ({ ...r, latest: r.subs ? r.latest : null })), openable, error));
}

async function casePageFor(c: Context<Env>, id: number, error?: string) {
  const k = getCase(id);
  const res = await fetch(`${deskUrl}/api/accounts/${k.account_id}/images`, {
    headers: { authorization: `Bearer ${process.env.SERVICE_TOKEN}` }, signal: AbortSignal.timeout(5000),
  }).catch((e: Error) => e);
  const images = res instanceof Response && res.ok ? await res.json() as { message_id: number; created_at: string }[] : [];
  const deskError = res instanceof Error ? `desk unreachable: ${res.message}` : res.ok ? undefined : `desk: HTTP ${res.status}`;
  return c.html(casePage(person(c), state(), k, images, `${deskPublic}/a/${k.account_id}`, error ?? deskError));
}

// A failed form action re-renders the page with the reason.
const form = (handler: (c: Context<Env>, id: number) => Promise<unknown> | unknown, caseOf = (_c: Context<Env>, id: number) => id) =>
  async (c: Context<Env>) => {
    const id = Number(c.req.param('id'));
    try {
      await handler(c, id);
    } catch (e) {
      if (e instanceof ActionError) return casePageFor(c, caseOf(c, id), e.message);
      throw e;
    }
    return c.redirect(`/kyc/cases/${caseOf(c, id)}`, 303);
  };

app.get('/', (c) => casesList(c));
app.post('/cases', async (c) => {
  const b = await c.req.parseBody();
  try {
    const k = openCase(person(c), Number(b.account));
    return c.redirect(`/kyc/cases/${k.id}`, 303);
  } catch (e) {
    if (e instanceof ActionError) return casesList(c, e.message);
    throw e;
  }
});
app.get('/cases/:id', (c) => casePageFor(c, Number(c.req.param('id'))));
app.get('/cases/:id/audit', (c) => {
  const k = getCase(Number(c.req.param('id')));
  const rows = db.prepare('SELECT * FROM audit WHERE case_id = ? ORDER BY id').all(k.id) as AuditRow[];
  return c.html(auditPage(person(c), state(), k, rows));
});
app.post('/cases/:id/request-document', form((c, id) => requestDocument(person(c), id)));
app.post('/cases/:id/run-checks', form((c, id) => runChecksAction(person(c), id)));
app.post('/cases/:id/request-fix', form((c, id) => requestFix(person(c), id)));
app.post('/cases/:id/approve', form((c, id) => approve(person(c), id)));
app.post('/cases/:id/rename', form(async (c, id) => changeAccountName(person(c), id, String((await c.req.parseBody()).name ?? ''))));
app.post('/cases/:id/send-back', form(async (c, id) => sendBack(person(c), id, String((await c.req.parseBody()).reason ?? '').trim() || 'see the reviewer note')));
app.post('/cases/:id/reject', form(async (c, id) => {
  const b = await c.req.parseBody();
  const reason = String(b.reason ?? '').trim();
  if (!reason) throw new ActionError(400, 'a rejection needs a reason');
  return reject(person(c), id, reason, b.fraud === 'on');
}));
app.post('/cases/:id/submissions', form(async (c, id) => addSubmission(person(c), id, Number((await c.req.parseBody()).message))));
app.post('/submissions/:id/fields', form(async (c, id) => {
  const b = await c.req.parseBody();
  const s = (k: string) => String(b[k] ?? '').trim();
  const unreadable = s('unreadable') ? JSON.stringify(s('unreadable').split(';').map((p) => {
    const [field, ...why] = p.split(':');
    return { field: field.trim(), why: why.join(':').trim() || 'unreadable' };
  })) : '';
  return recordFields(person(c), id, {
    doc_type: s('doc_type'), surname: s('surname'), given_names: s('given_names'), dob: s('dob'),
    doc_number: s('doc_number'), expiry: s('expiry'), unreadable, tampering: s('tampering'),
  });
}, (_c, id) => {
  const s = db.prepare('SELECT case_id FROM submissions WHERE id = ?').get(id) as { case_id: number } | undefined;
  if (!s) throw new ActionError(404, `no submission ${id}`);
  return s.case_id;
}));

const port = Number(process.env.PORT ?? 3000);
serve({ fetch: app.fetch, port }, () => console.log(`kyc on :${port}`));
