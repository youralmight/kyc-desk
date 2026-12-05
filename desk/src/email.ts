// Email through mail2 over JMAP: poll the Inbox, reply in the same thread. See DESIGN.md "Channels and delivery".
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { receive } from './actions.ts';
import { db, filesDir } from './db.ts';
import type { SendResult } from './delivery.ts';

const log = (...args: unknown[]) => console.log('[email]', ...args);

type Jmap = { apiUrl: string; downloadUrl: string; accountId: string; inbox: string; sent: string; identity: string; auth: string; user: string };
let jmap: Jmap | undefined;

const using = ['urn:ietf:params:jmap:core', 'urn:ietf:params:jmap:mail', 'urn:ietf:params:jmap:submission'];

async function call(j: Pick<Jmap, 'apiUrl' | 'auth'>, methodCalls: unknown[][]) {
  const res = await fetch(j.apiUrl, {
    method: 'POST',
    headers: { authorization: j.auth, 'content-type': 'application/json' },
    body: JSON.stringify({ using, methodCalls }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`JMAP HTTP ${res.status}`);
  const body = (await res.json()) as { methodResponses: [string, any, string][] };
  for (const [name, args] of body.methodResponses) if (name === 'error') throw new Error(`JMAP ${args.type}: ${args.description ?? ''}`);
  return body.methodResponses.map(([, args]) => args);
}

async function connect(): Promise<Jmap> {
  const { MAIL_URL: url, MAIL_USER: user, MAIL_PASSWORD: password } = process.env;
  const auth = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
  const res = await fetch(`${url!.replace(/\/$/, '')}/.well-known/jmap`, { headers: { authorization: auth }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`JMAP session HTTP ${res.status}`);
  const session = (await res.json()) as { apiUrl: string; downloadUrl: string; primaryAccounts: Record<string, string> };
  const accountId = session.primaryAccounts['urn:ietf:params:jmap:mail'];
  const [mailboxes, identities] = await call({ apiUrl: session.apiUrl, auth }, [
    ['Mailbox/get', { accountId, properties: ['role'] }, 'm'],
    ['Identity/get', { accountId }, 'i'],
  ]);
  const role = (r: string) => (mailboxes.list as { id: string; role: string }[]).find((m) => m.role === r)?.id;
  const identity = (identities.list as { id: string; email: string }[]).find((i) => i.email === user)?.id;
  if (!role('inbox') || !role('sent') || !identity) throw new Error('JMAP: no Inbox, Sent or identity for MAIL_USER');
  return { apiUrl: session.apiUrl, downloadUrl: session.downloadUrl, accountId, inbox: role('inbox')!, sent: role('sent')!, identity, auth, user: user! };
}

export function startEmail() {
  const missing = ['MAIL_URL', 'MAIL_USER', 'MAIL_PASSWORD'].filter((k) => !process.env[k]);
  if (missing.length) { log('off: missing', missing.join(', ')); return; }
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      jmap ??= await connect();
      await poll(jmap);
    } catch (e) {
      log('poll error', String(e));
      jmap = undefined; // reconnect next time
    } finally {
      busy = false;
    }
  };
  setInterval(tick, 10_000).unref();
  tick();
}

type Mail = {
  id: string; messageId: string[] | null; references: string[] | null; subject: string | null; receivedAt: string;
  from: { email: string }[] | null; textBody: { partId: string }[]; bodyValues: Record<string, { value: string }>;
  attachments: { blobId: string; type: string; name: string | null }[];
};

async function poll(j: Jmap) {
  // Mail older than the database belongs to an earlier demo run.
  const seed = (db.prepare(`SELECT value FROM meta WHERE key = 'seeded_at'`).get() as { value: string } | undefined)?.value;
  if (!seed) throw new Error('meta.seeded_at is missing: the database was not seeded');
  const [query] = await call(j, [['Email/query', {
    accountId: j.accountId, filter: { inMailbox: j.inbox, after: seed }, sort: [{ property: 'receivedAt', isAscending: true }], limit: 100,
  }, 'q']]);
  const known = db.prepare('SELECT 1 FROM messages WHERE external_id = ?');
  const fresh = (query.ids as string[]).filter((id) => !known.get(`email:${id}`));
  if (!fresh.length) return;

  const [got] = await call(j, [['Email/get', {
    accountId: j.accountId, ids: fresh, fetchTextBodyValues: true,
    properties: ['id', 'messageId', 'references', 'subject', 'receivedAt', 'from', 'textBody', 'bodyValues', 'attachments'],
  }, 'g']]);
  for (const mail of got.list as Mail[]) {
    const messageId = mail.messageId?.[0] ?? '';
    const from = mail.from?.[0]?.email?.toLowerCase();
    // Our own replies, and anything without a sender, are not customer messages.
    if (messageId.startsWith('kyc-desk-') || !from || from === j.user.toLowerCase()) continue;
    const body = mail.textBody.map((p) => mail.bodyValues[p.partId]?.value ?? '').join('\n');
    const text = cutQuoted(body);
    const files: string[] = [];
    for (const a of mail.attachments.filter((x) => x.type.startsWith('image/'))) files.push(await download(j, a));
    const meta = { messageId, references: mail.references ?? [], subject: mail.subject ?? '' };
    const parts = files.length ? files : [undefined];
    for (const [i, attachment] of parts.entries()) {
      const r = await receive({ channel: 'email', address: from, externalId: i ? `email:${mail.id}:${i}` : `email:${mail.id}`, text: i ? '' : text, attachment, meta });
      log('in', mail.id, r.duplicate ? 'duplicate' : `message ${r.messageId}`, attachment ? `+${attachment}` : '');
    }
  }
}

async function download(j: Jmap, a: { blobId: string; type: string; name: string | null }) {
  const url = j.downloadUrl.replace('{accountId}', encodeURIComponent(j.accountId)).replace('{blobId}', encodeURIComponent(a.blobId))
    .replace('{name}', encodeURIComponent(a.name ?? 'file')).replace('{type}', encodeURIComponent(a.type));
  const res = await fetch(url, { headers: { authorization: j.auth }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`JMAP download HTTP ${res.status}`);
  const ext = a.name?.match(/\.[A-Za-z0-9]+$/)?.[0] ?? `.${a.type.split('/')[1]}`;
  const name = `${randomUUID()}${ext.toLowerCase()}`;
  writeFileSync(`${filesDir}/${name}`, new Uint8Array(await res.arrayBuffer()));
  return name;
}

// Keep what the customer wrote in this mail: drop the quoted earlier mail and the signature.
export function cutQuoted(body: string) {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const kept: string[] = [];
  for (const [i, line] of lines.entries()) {
    const t = line.trim();
    const header = /^On .+/.test(t) && (/wrote:$/.test(t) || /wrote:$/.test(lines[i + 1]?.trim() ?? ''));
    if (t.startsWith('>') || header || t === '-- ' || line === '-- ' || /^-+ ?Original Message ?-+$/i.test(t)) break;
    kept.push(line);
  }
  return kept.join('\n').trim();
}

// Reply in the thread of the customer's latest mail in this conversation.
export async function sendEmail(messageId: number, address: string, text: string, key: string): Promise<SendResult> {
  try {
    jmap ??= await connect();
  } catch (e) {
    return { ok: false, retry: true, error: `JMAP connect: ${String(e)}` };
  }
  const j = jmap;
  const parent = db.prepare(`SELECT p.meta FROM messages m JOIN messages p ON p.conversation_id = m.conversation_id
    WHERE m.id = ? AND p.kind = 'in' AND p.channel = 'email' ORDER BY p.id DESC LIMIT 1`).get(messageId) as { meta: string } | undefined;
  const thread = JSON.parse(parent?.meta ?? '{}') as { messageId?: string; references?: string[]; subject?: string };
  const subject = thread.subject ? (/^re:/i.test(thread.subject) ? thread.subject : `Re: ${thread.subject}`) : 'Maple Wallet identity verification';
  const domain = j.user.split('@')[1];
  const email: Record<string, unknown> = {
    mailboxIds: { [j.sent]: true }, keywords: { $seen: true },
    from: [{ name: 'Maple Wallet Support', email: j.user }], to: [{ email: address }], subject,
    messageId: [`${key}@${domain}`],
    bodyValues: { b: { value: text } }, textBody: [{ partId: 'b', type: 'text/plain' }],
  };
  if (thread.messageId) {
    email.inReplyTo = [thread.messageId];
    email.references = [...(thread.references ?? []), thread.messageId];
  }
  try {
    const [set, submission] = await call(j, [
      ['Email/set', { accountId: j.accountId, create: { e: email } }, 's'],
      ['EmailSubmission/set', { accountId: j.accountId, create: { x: { identityId: j.identity, emailId: '#e' } } }, 'x'],
    ]);
    const bad = set.notCreated?.e ?? submission.notCreated?.x;
    if (bad) return { ok: false, retry: false, error: `JMAP ${bad.type}: ${bad.description ?? ''}` };
    db.prepare(`UPDATE messages SET meta = json_set(coalesce(meta, '{}'), '$.messageId', ?) WHERE id = ?`).run(`${key}@${domain}`, messageId);
    return { ok: true };
  } catch (e) {
    jmap = undefined;
    return { ok: false, retry: true, error: String(e) };
  }
}
