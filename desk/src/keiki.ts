// iMessage through Keiki's external harness (push mode). See DESIGN.md "Channels and delivery".
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import {
  completeWithRetry, createTurnClient, KeikiSignatureError, verifyKeikiDispatch,
  type KeikiTurn, type KeikiTurnMessage, type TurnClient,
} from '@onkeiki/channels';
import { Hono } from 'hono';
import { receive } from './actions.ts';
import { filesDir } from './db.ts';
import { flushAddress, kick, type SendResult } from './delivery.ts';

const log = (...args: unknown[]) => console.log('[keiki]', ...args);

// One open turn per Keiki conversation (= the customer's handle).
type OpenTurn = {
  turnId: string;
  turnUrl: string;
  token: string;
  client: TurnClient;
  closed: boolean;
  work: Set<Promise<unknown>>; // receive() calls still running for this turn
  consumed: number[]; // arrival sequences processed
  timers: NodeJS.Timeout[];
};
const turns = new Map<string, OpenTurn>();
const noticeAt = new Map<string, number>(); // address -> when a notice was last requested

export const keikiRoutes = new Hono();

// Keiki probes the dispatch URL with HEAD every 30 s.
keikiRoutes.on(['GET', 'HEAD'], '/keiki/v1/dispatch', (c) => c.text('ok'));

keikiRoutes.post('/keiki/v1/dispatch', async (c) => {
  const rawBody = await c.req.text();
  let verified;
  try {
    verified = await verifyKeikiDispatch(
      { rawBody, headers: c.req.raw.headers },
      { signingSecret: process.env.KEIKI_SIGNING_SECRET || undefined, requireTurnToken: true },
    );
  } catch (error) {
    const code = error instanceof KeikiSignatureError ? error.code : 'malformed_payload';
    log('rejected push:', code);
    return c.json({ error: code }, code === 'malformed_payload' ? 400 : 401);
  }

  if (verified.kind === 'turn') {
    handleTurn(verified.turn, verified.turnToken).catch((e) => log('turn error', verified.turn.turnId, e));
  } else if (verified.kind === 'arrival') {
    const { arrival } = verified;
    const open = turns.get(arrival.conversationId);
    if (open && !open.closed && open.turnId === arrival.turnId) {
      log('arrival', arrival.turnId, 'seq', arrival.sequence, 'messages', arrival.messages.length);
      track(open, ingestAll(arrival.messages, arrival.conversationId, `${arrival.turnId}:a${arrival.sequence}`, open)
        .then(() => open.consumed.push(arrival.sequence)));
    } else {
      log('arrival for a closed turn, left for Keiki to requeue', arrival.turnId, 'seq', arrival.sequence);
    }
  } else if (verified.kind === 'cancelled') {
    const open = turns.get(verified.cancelled.conversationId);
    if (open?.turnId === verified.cancelled.turnId) close(open);
    log('cancelled', verified.cancelled.turnId);
  }
  return c.json({ accepted: true }, 202);
});

function track(open: OpenTurn, p: Promise<unknown>) {
  const tracked = p.catch((e) => log('ingest error', open.turnId, e)).finally(() => open.work.delete(tracked));
  open.work.add(tracked);
}

async function handleTurn(turn: KeikiTurn, token: string) {
  const address = turn.conversationId;
  const client = createTurnClient({ turnUrl: turn.keiki.turnUrl, turnToken: token });
  // Keiki sends arrivals into an open turn rather than a second turn; if one comes anyway, settle the old one.
  const previous = turns.get(address);
  if (previous) await finish(address, previous);
  const open: OpenTurn = {
    turnId: turn.turnId, turnUrl: turn.keiki.turnUrl, token, client, closed: false,
    work: new Set(), consumed: [], timers: [],
  };
  turns.set(address, open);
  noticeAt.delete(address);
  const silentOnly = turn.messages.every((m) => m.silent);
  log('turn', turn.turnId, 'channel', turn.channel.channel, 'messages', turn.messages.length, silentOnly ? '(notice)' : '');

  // Keep the customer seeing "typing" while the turn is held; Keiki's indicator lapses after about a minute.
  if (!silentOnly) {
    const typing = () => client.typing().catch(() => undefined);
    typing();
    open.timers.push(setInterval(typing, 30_000));
  }
  // Complete at the latest 30 s before Keiki's deadline; later replies go out through a notice turn.
  const deadlineMs = Date.parse(turn.deadline) - Date.now() - 30_000;
  const deadline = new Promise<void>((resolve) => open.timers.push(setTimeout(resolve, Math.max(deadlineMs, 0))));

  // Platform notices (silent) only carry queued replies; customer messages go to the desk.
  const customer = turn.messages.filter((m) => !m.silent);
  if (customer.length) track(open, ingestAll(customer, address, turn.turnId, open));

  await Promise.race([settled(open), deadline]);
  if (!open.closed) await flushAddress(address);
  await finish(address, open);
}

// Resolves when every receive() for this turn, including ones added by arrivals meanwhile, is done.
async function settled(open: OpenTurn) {
  while (open.work.size) await Promise.all(open.work);
}

function close(open: OpenTurn) {
  open.closed = true;
  for (const t of open.timers) clearTimeout(t);
}

async function finish(address: string, open: OpenTurn) {
  if (open.closed) return;
  close(open);
  if (turns.get(address) === open) turns.delete(address);
  const result = await completeWithRetry(open.client, { status: 'completed', consumedArrivals: open.consumed });
  log('complete', open.turnId, result.ok ? 'ok' : `${result.code} ${result.status}`, 'arrivals', open.consumed);
  kick(); // anything still queued for this customer now goes through a notice turn
}

// Store each message (and its attachments) in the desk, one at a time, in order.
async function ingestAll(messages: readonly KeikiTurnMessage[], address: string, keyBase: string, open: OpenTurn) {
  for (const [i, m] of messages.entries()) {
    const base = m.messageId ? `keiki:${m.messageId}` : `keiki:${keyBase}:${i}`;
    const files = await download(m, open);
    const text = stripAnnotation(m.text ?? '');
    if (!text && !files.length) continue;
    // The text rides with the first attachment; further attachments become their own messages.
    const parts = files.length ? files : [undefined];
    for (const [j, attachment] of parts.entries()) {
      const r = await receive({
        channel: 'imessage', address, externalId: j ? `${base}:${j}` : base,
        text: j ? '' : text, attachment,
        meta: { turnId: open.turnId, ...(m.messageId ? { keikiMessageId: m.messageId } : {}) },
      });
      log('in', base, r.duplicate ? 'duplicate' : `message ${r.messageId}`, attachment ? `+${attachment}` : '');
    }
  }
}

// Keiki puts its own model's description of a photo into `text` ("[Attachment …: A computer monitor…]").
// Keep only what the customer typed, so text in an image never reaches a model as text.
export function stripAnnotation(text: string) {
  const start = text.indexOf('[Attachment');
  if (start < 0) return text.trim();
  let depth = 0;
  let end = text.length;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '[') depth++;
    if (text[i] === ']' && --depth === 0) { end = i + 1; break; }
  }
  return stripAnnotation(text.slice(0, start) + text.slice(end));
}

const extOf: Record<string, string> = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/heic': '.heic', 'image/heif': '.heif',
  'image/gif': '.gif', 'image/webp': '.webp', 'application/pdf': '.pdf',
};

// Signed attachment URLs expire in 15 minutes, so files are saved as soon as the turn arrives.
async function download(m: KeikiTurnMessage, open: OpenTurn) {
  const names: string[] = [];
  for (const a of m.attachments ?? []) {
    let bytes: Uint8Array | undefined;
    if (a.url) {
      const res = await fetch(a.url, { signal: AbortSignal.timeout(60_000) }).catch(() => undefined);
      if (res?.ok) bytes = new Uint8Array(await res.arrayBuffer());
    }
    if (!bytes) {
      const r = await open.client.downloadAttachment(a.id);
      if (!r.ok) { log('attachment download failed', a.id, r.code, r.status); continue; }
      bytes = r.data.bytes;
    }
    const ext = extOf[a.mimeType] ?? (a.filename?.match(/\.[A-Za-z0-9]+$/)?.[0] ?? '');
    const name = `${randomUUID()}${ext.toLowerCase()}`;
    writeFileSync(`${filesDir}/${name}`, bytes);
    names.push(name);
  }
  return names;
}

export const hasOpenTurn = (address: string) => turns.get(address)?.closed === false;

// Called by the delivery loop. Inside an open turn the message goes out at once; otherwise a notice
// asks Keiki for a new turn, whose dispatch flushes the outbox (the message stays queued meanwhile).
export async function sendImessage(address: string, text: string, idempotencyKey: string): Promise<SendResult> {
  const open = turns.get(address);
  if (open && !open.closed) {
    let res: Response;
    try {
      res = await fetch(`${open.turnUrl}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${open.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ text, idempotencyKey }),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (e) {
      return { ok: false, retry: true, error: `network: ${String(e)}` };
    }
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (res.ok) return { ok: true };
    const error = `HTTP ${res.status} ${body.error ?? ''}`.trim();
    if (res.status === 409 && body.error === 'turn_closed') {
      close(open);
      if (turns.get(address) === open) turns.delete(address);
      return requestNotice(address);
    }
    if (res.status === 409 && body.error === 'attempt_in_progress') return { ok: false, retry: true, error };
    // 502: delivery outcome unknown; the same key would only answer previous_attempt_failed.
    if (res.status === 502 || res.status === 409) return { ok: false, retry: false, error };
    return { ok: false, retry: res.status >= 500, error };
  }
  return requestNotice(address);
}

async function requestNotice(address: string): Promise<SendResult> {
  const { KEIKI_API_KEY: key, KEIKI_API_BASE: base, KEIKI_AGENT_ID: agent } = process.env;
  if (!key || !base || !agent) return { ok: false, retry: true, error: 'Keiki not configured (KEIKI_API_KEY/KEIKI_API_BASE/KEIKI_AGENT_ID)' };
  // One notice at a time per customer; the queued messages wait for its turn.
  const last = noticeAt.get(address);
  if (last && Date.now() - last < 60_000) return { ok: false, pending: true };
  noticeAt.set(address, Date.now());
  // Not awaited: with `phone` Keiki waits for the notice turn, whose dispatch flushes this very outbox.
  fetch(`${base.replace(/\/$/, '')}/developer/agents/${encodeURIComponent(agent)}/notice`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ text: '[kyc-desk:outbox] Queued replies are waiting for this customer.', phone: address }),
    signal: AbortSignal.timeout(120_000),
  })
    .then(async (res) => {
      const body = (await res.json().catch(() => ({}))) as { results?: { outcome?: string; error?: string }[] };
      const r = body.results?.[0];
      log('notice', `HTTP ${res.status}`, r?.outcome ?? '', r?.error ?? '');
      if (!res.ok || r?.outcome === 'unavailable') noticeAt.delete(address);
    })
    .catch((e) => {
      log('notice error', String(e));
      noticeAt.delete(address);
    });
  return { ok: false, pending: true };
}
