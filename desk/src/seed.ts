import { db, now } from './db.ts';

// A fresh database gets the demo's contacts, a few past conversations and the starting playbook.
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

  const playbook: [string, string, string, string][] = [
    ['Preferred name on the account', "NAME_MISMATCH with the document's names in a different form (English or preferred name, reversed order already allowed)", 'Explain; offer the account-name change; on "yes" hand off. Support changes it to the document\'s name, which reruns the checks and flags it for the reviewer, then hands back', '—'],
    ['Expired document', 'EXPIRED', 'Ask for a valid document; nothing else needs fixing', '—'],
    ['Several problems at once', 'two or more codes', 'One message listing all of them', '—'],
    ['"Why was I refused?"', 'any question about the reasons just sent ("why?", "is this one OK?", "what\'s wrong with it?"), after awaiting_fix or rejected', 'Repeat the recorded reasons with their evidence', '—'],
    ['"Where is my verification?"', 'status question', 'Answer from the case state; give no time promise for review', '—'],
    ['New document while in review', 'image arrives in ready_for_review', 'Treat as a new submission: back to checking', '—'],
    ['Not a document', 'selfie, screenshot, random photo', 'NOT_ACCEPTED_TYPE', '—'],
    ['"How long does review take?"', 'timing question before or during review', 'Reviews are usually done within one business day; no promise for a specific case', '—'],
    ['PR card or other non-listed ID', '"Can I use my PR card / student card / bank card?"', 'Not accepted; list the accepted types.', 'sam'],
  ];
  for (const [pattern, looksLike, whatToDo, addedBy] of playbook)
    db.prepare(`INSERT INTO playbook (system, pattern, looks_like, what_to_do, added_by, added_at)
      VALUES ('KYC', ?, ?, ?, ?, ?)`).run(pattern, looksLike, whatToDo, addedBy, addedBy === '—' ? at : ago(90));
  db.exec('COMMIT');
}
