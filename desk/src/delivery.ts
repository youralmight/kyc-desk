// Outbound delivery: every message waits in `outbox` until its channel took it. See DESIGN.md "Channels and delivery".
import { bus, db, now } from './db.ts';
import { sendEmail } from './email.ts';
import { hasOpenTurn, sendImessage } from './keiki.ts';

// pending: not sent yet but nothing failed (a Keiki notice turn was requested and will flush it).
export type SendResult = { ok: true } | { ok: false; retry: boolean; error: string } | { ok: false; pending: true };

const backoffMs = [30_000, 120_000, 600_000, 3_600_000];
const log = (...args: unknown[]) => console.log('[delivery]', ...args);

type Row = { message_id: number; attempts: number; next_attempt_at: string; channel: string; address: string };
// A failed message keeps its outbox row (the console shows last_error) but is never picked again.
const rows = (where: string, ...params: (string | number)[]) =>
  db.prepare(`SELECT o.message_id, o.attempts, o.next_attempt_at, m.channel, m.address
    FROM outbox o JOIN messages m ON m.id = o.message_id
    WHERE m.delivery_state = 'queued' ${where} ORDER BY o.message_id`).all(...params) as Row[];

const inFlight = new Set<number>();
let running: Promise<void> | undefined;
let again = false;

export function startDelivery() {
  bus.on('outbox', kick);
  setInterval(kick, 5_000).unref();
  kick();
}

// Runs the loop now (or once more after the current pass) and resolves when it is idle.
export function kick(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    do { again = false; await pass(); } while (again);
  })().catch((e) => log('loop error', e)).finally(() => { running = undefined; });
  return running;
}

// Due messages in id order; a customer whose earlier message is still waiting gets nothing newer, so order holds.
async function pass() {
  const blocked = new Set<string>();
  const t = now();
  for (const r of rows('')) {
    const key = `${r.channel}:${r.address}`;
    if (blocked.has(key)) continue;
    // Inside an open Keiki turn a waiting message can go out at once.
    const due = r.next_attempt_at <= t || (r.channel === 'imessage' && hasOpenTurn(r.address));
    if (!due || !(await deliver(r))) blocked.add(key);
  }
}

// Sends everything queued for one customer now, ignoring backoff; Keiki calls it inside an open turn.
export async function flushAddress(address: string) {
  for (const r of rows(`AND m.channel = 'imessage' AND m.address = ?`, address)) {
    if (!(await deliver(r))) return;
  }
}

// One attempt for one message; true when it left.
async function deliver(r: Row): Promise<boolean> {
  if (inFlight.has(r.message_id)) return false;
  inFlight.add(r.message_id);
  try {
    const m = db.prepare('SELECT text, meta, created_at FROM messages WHERE id = ?').get(r.message_id) as { text: string; meta: string | null; created_at: string };
    const meta = JSON.parse(m.meta ?? '{}') as { resends?: number; waitingSince?: string };
    const seed = (db.prepare(`SELECT value FROM meta WHERE key = 'seeded_at'`).get() as { value: string } | undefined)?.value;
    if (!seed) throw new Error('meta.seeded_at is missing: the database was not seeded');
    // Keys and Message-IDs carry the seed time and the message's own time: a reset database, or a test reset that
    // deletes a conversation, reuses message ids, and Keiki and Gmail drop repeats.
    const key = `kyc-desk-${seed.replace(/\D/g, '')}-${r.message_id}-${Date.parse(m.created_at)}${meta.resends ? `-r${meta.resends}` : ''}`;
    const result = r.channel === 'imessage' ? await sendImessage(r.address, m.text, key)
      : r.channel === 'email' ? await sendEmail(r.message_id, r.address, m.text, key)
      : { ok: false as const, retry: false, error: `unknown channel ${r.channel}` };

    if (result.ok) {
      db.prepare(`UPDATE messages SET delivery_state = 'sent', meta = json_set(json_remove(coalesce(meta, '{}'), '$.waitingSince'), '$.sentAt', ?) WHERE id = ?`).run(now(), r.message_id);
      db.prepare('DELETE FROM outbox WHERE message_id = ?').run(r.message_id);
      log('sent', r.message_id, r.channel);
      return true;
    }
    // A requested notice is not a failure: check again in a minute, for as long as the retries would have lasted.
    if ('pending' in result) {
      if (!meta.waitingSince) {
        db.prepare(`UPDATE messages SET meta = json_set(coalesce(meta, '{}'), '$.waitingSince', ?) WHERE id = ?`).run(now(), r.message_id);
      } else if (Date.now() - Date.parse(meta.waitingSince) > backoffMs.reduce((a, b) => a + b)) {
        fail(r.message_id, 'no Keiki notice turn came');
        return false;
      }
      db.prepare('UPDATE outbox SET next_attempt_at = ?, last_error = ? WHERE message_id = ?')
        .run(new Date(Date.now() + 60_000).toISOString(), 'waiting for a Keiki notice turn', r.message_id);
      return false;
    }
    const error = result.error;
    if (result.retry && r.attempts < backoffMs.length) {
      const next = new Date(Date.now() + backoffMs[r.attempts]).toISOString();
      db.prepare('UPDATE outbox SET attempts = attempts + 1, next_attempt_at = ?, last_error = ? WHERE message_id = ?').run(next, error, r.message_id);
      log('retry later', r.message_id, r.channel, error);
    } else {
      fail(r.message_id, error);
    }
    return false;
  } catch (e) {
    fail(r.message_id, String(e));
    return false;
  } finally {
    inFlight.delete(r.message_id);
  }
}

function fail(messageId: number, error: string) {
  db.prepare(`UPDATE messages SET delivery_state = 'failed' WHERE id = ?`).run(messageId);
  db.prepare('UPDATE outbox SET last_error = ? WHERE message_id = ?').run(error, messageId);
  log('failed', messageId, error);
}

// A person resends a failed message from the console. A new key: the old one may be burned at Keiki.
export function resend(messageId: number) {
  const m = db.prepare(`SELECT delivery_state FROM messages WHERE id = ? AND kind = 'out'`).get(messageId) as { delivery_state: string } | undefined;
  if (m?.delivery_state !== 'failed') throw new Error(`message ${messageId} is not a failed outbound message`);
  db.prepare(`UPDATE messages SET delivery_state = 'queued',
    meta = json_set(json_remove(coalesce(meta, '{}'), '$.waitingSince'), '$.resends', coalesce(json_extract(meta, '$.resends'), 0) + 1)
    WHERE id = ?`).run(messageId);
  db.prepare(`INSERT INTO outbox (message_id, attempts, next_attempt_at) VALUES (?, 0, ?)
    ON CONFLICT (message_id) DO UPDATE SET attempts = 0, next_attempt_at = excluded.next_attempt_at, last_error = NULL`).run(messageId, now());
  bus.emit('outbox');
}
