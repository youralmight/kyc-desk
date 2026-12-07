import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export const dataDir = process.env.DATA_DIR ?? './volumes/kyc';
export const filesDir = `${dataDir}/files`;
mkdirSync(filesDir, { recursive: true });

export const db = new DatabaseSync(`${dataDir}/kyc.db`);
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, dob TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'unverified');
CREATE TABLE IF NOT EXISTS cases (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id), state TEXT NOT NULL,
  name_changed_during_case INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES cases(id),
  image TEXT,                          -- file name under files/
  source_message_id INTEGER,           -- desk message the image came from
  doc_type TEXT, surname TEXT, given_names TEXT, dob TEXT, doc_number TEXT, expiry TEXT,
  unreadable TEXT,                     -- JSON [{field, why}]
  tampering TEXT,                      -- what looked wrong
  read_by TEXT, received_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS checks (
  submission_id INTEGER NOT NULL REFERENCES submissions(id), position INTEGER NOT NULL,
  check_name TEXT NOT NULL, code TEXT NOT NULL, evidence TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL, action TEXT NOT NULL,
  case_id INTEGER, args TEXT, before TEXT, after TEXT);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

export const now = () => new Date().toISOString();

// Account ids are shared with desk's seed (contacts point at them). A test reset restores these values.
export const ACCOUNTS: [number, string, string, string][] = [
  [1, 'Justice Zhang', '1990-01-01', 'unverified'], [2, 'Priya Nair', '1987-04-12', 'unverified'],
  [3, 'Marco Rossi', '1979-11-03', 'unverified'], [4, 'Lena Fischer', '1995-08-21', 'unverified'],
  [5, 'Tom Becker', '1983-02-14', 'verified'], [6, 'Ana Silva', '1992-06-30', 'unverified'],
  [7, 'Test Guest', '1990-01-01', 'unverified'], // a second tester's line (GUEST_IMESSAGE in desk)
];

export function seed() {
  if (db.prepare("SELECT 1 FROM meta WHERE key = 'seeded_at'").get()) return;
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  db.exec('BEGIN');
  db.prepare("INSERT INTO meta (key, value) VALUES ('seeded_at', ?)").run(now());
  for (const a of ACCOUNTS) db.prepare('INSERT INTO accounts (id, name, dob, status) VALUES (?, ?, ?, ?)').run(...a);

  // Past cases, read and checked by people or the assistant earlier today.
  const cases: [number, string, number, Record<string, string> | null, [string, string, string][]][] = [
    [2, 'ready_for_review', 115, { doc_type: 'passport', surname: 'NAIR', given_names: 'PRIYA', dob: '1987-04-12', doc_number: 'P4471029', expiry: '2030-03-01' },
      [['Readable', 'PASS', 'every field read'], ['Accepted type', 'PASS', 'passport'], ['Not expired', 'PASS', 'valid until 2030-03-01'],
       ['Name', 'PASS', 'NAIR PRIYA = Priya Nair'], ['Date of birth', 'PASS', '1987-04-12 on both'], ['No tampering', 'PASS', 'nothing seen']]],
    [3, 'awaiting_fix', 95, { doc_type: 'drivers_licence', surname: 'ROSSI', given_names: 'MARCO', dob: '1979-11-03', doc_number: 'R-220931', expiry: '2025-06-30' },
      [['Readable', 'PASS', 'every field read'], ['Accepted type', 'PASS', 'drivers_licence'], ['Not expired', 'EXPIRED', 'expired on 2025-06-30'],
       ['Name', 'PASS', 'ROSSI MARCO = Marco Rossi'], ['Date of birth', 'PASS', '1979-11-03 on both'], ['No tampering', 'PASS', 'nothing seen']]],
    [4, 'awaiting_document', 75, null, []],
    [5, 'approved', 55, { doc_type: 'passport', surname: 'BECKER', given_names: 'TOM', dob: '1983-02-14', doc_number: 'C01X00T47', expiry: '2029-09-09' },
      [['Readable', 'PASS', 'every field read'], ['Accepted type', 'PASS', 'passport'], ['Not expired', 'PASS', 'valid until 2029-09-09'],
       ['Name', 'PASS', 'BECKER TOM = Tom Becker'], ['Date of birth', 'PASS', '1983-02-14 on both'], ['No tampering', 'PASS', 'nothing seen']]],
  ];
  for (const [account, state, minutes, fields, checks] of cases) {
    const { lastInsertRowid: caseId } = db.prepare('INSERT INTO cases (account_id, state, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run(account, state, ago(minutes), ago(minutes - 10));
    if (!fields) continue;
    const { lastInsertRowid: subId } = db.prepare(`INSERT INTO submissions
      (case_id, doc_type, surname, given_names, dob, doc_number, expiry, read_by, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'assistant', ?)`)
      .run(caseId, fields.doc_type, fields.surname, fields.given_names, fields.dob, fields.doc_number, fields.expiry, ago(minutes - 2));
    checks.forEach(([name, code, evidence], i) =>
      db.prepare('INSERT INTO checks (submission_id, position, check_name, code, evidence) VALUES (?, ?, ?, ?, ?)').run(subId, i, name, code, evidence));
  }
  db.exec('COMMIT');
}
