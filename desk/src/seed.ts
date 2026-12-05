import { readFileSync } from 'node:fs';
import { db, now } from './db.ts';

// A fresh database gets the demo's contacts, a few past conversations and the rules (POLICY.md, HANDOFF.md).
export function seed() {
  if (db.prepare("SELECT 1 FROM meta WHERE key = 'seeded_at'").get()) return;
  const at = now();
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  db.exec('BEGIN');
  db.prepare("INSERT INTO meta (key, value) VALUES ('seeded_at', ?)").run(at);

  // Account ids are kyc's (it stands in for the account system).
  const contacts: [string, string | undefined, number][] = [
    ['imessage', process.env.DEMO_IMESSAGE, 1], ['email', process.env.DEMO_EMAIL, 1],
    ['email', 'priya.nair@example.com', 2], ['imessage', '+16045550142', 3],
    ['imessage', '+17785550187', 4], ['email', 'tom.becker@example.com', 5], ['email', 'ana.silva@example.com', 6],
    ['imessage', process.env.GUEST_IMESSAGE, 7],
  ];
  for (const [channel, address, account] of contacts)
    if (address) db.prepare('INSERT INTO contacts (channel, address, account_id) VALUES (?, ?, ?)').run(channel, address, account);

  const history: [number, string, string, [string, string, string][]][] = [
    [2, 'assistant', 'email', [['in', 'customer', 'Here is my passport.'], ['out', 'assistant', "Thanks! Everything checks out; it's with a reviewer now."]]],
    [3, 'assistant', 'imessage', [['in', 'customer', 'Sent my licence'], ['out', 'assistant via KYC', 'Your document expired on 30 Jun 2025. Please send a photo of a document that is still valid.']]],
    [4, 'assistant', 'imessage', [['in', 'customer', 'How do I get verified?'], ['out', 'assistant via KYC', "To verify your identity, please send a photo of your passport, national ID card or driver's licence, with all four corners in the frame."]]],
    [5, 'rita', 'email', [['in', 'customer', 'Any news?'], ['out', 'rita via KYC', "You're verified. Thanks for your patience!"]]],
  ];
  let minutes = 120;
  for (const [account, owner, channel, msgs] of history) {
    const address = contacts.find(([ch, , a]) => a === account && ch === channel)![1]!;
    const { lastInsertRowid } = db.prepare('INSERT INTO conversations (account_id, owner, updated_at) VALUES (?, ?, ?)')
      .run(account, owner, ago(minutes));
    for (const [kind, author, text] of msgs)
      db.prepare(`INSERT INTO messages (conversation_id, kind, channel, address, author, text, delivery_state, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(lastInsertRowid, kind, channel, address, author, text, kind === 'out' ? 'sent' : null, ago(minutes--));
    minutes -= 20;
  }

  // The rules come from the repo's POLICY.md and HANDOFF.md; P-DOC-1's PR-card sentence was Sam's, after a hand-off.
  const dir = process.env.POLICY_DIR ?? '..';
  const policy = readFileSync(`${dir}/POLICY.md`, 'utf8');
  for (const m of policy.matchAll(/^## (P-\S+) (.+)\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)) {
    const sam = m[1] === 'P-DOC-1';
    db.prepare("INSERT INTO policy (code, system, title, body, updated_by, updated_at) VALUES (?, 'KYC', ?, ?, ?, ?)")
      .run(m[1], m[2].trim(), m[3].trim(), sam ? 'sam' : '—', sam ? ago(90) : at);
  }
  const handoff = readFileSync(`${dir}/HANDOFF.md`, 'utf8');
  for (const m of handoff.matchAll(/^\| ([HD]-\d+) \| (.+?) \| (.+?) \| (hand off|decline) \| (.+?) \|$/gm))
    db.prepare("INSERT INTO handoff_rules (code, when_text, why, action, say, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, '—', ?)")
      .run(m[1], m[2], m[3], m[4], m[5].replace(/^"|"$/g, ''), at);
  db.exec('COMMIT');
}
