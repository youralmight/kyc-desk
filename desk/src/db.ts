import { EventEmitter } from 'node:events';
import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export const dataDir = process.env.DATA_DIR ?? './volumes/desk';
export const filesDir = `${dataDir}/files`;
mkdirSync(filesDir, { recursive: true });

export const db = new DatabaseSync(`${dataDir}/desk.db`);
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS contacts (
  channel TEXT NOT NULL, address TEXT NOT NULL, account_id INTEGER,
  PRIMARY KEY (channel, address));
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY,
  account_id INTEGER UNIQUE,          -- known customer
  handle TEXT UNIQUE,                 -- 'channel:address' of an unknown sender
  owner TEXT NOT NULL,                -- 'assistant', a staff user, or 'unassigned'
  handoff_reason TEXT,
  updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id),
  kind TEXT NOT NULL,                 -- in / out / note / event
  channel TEXT, address TEXT,         -- in: where it came from; out: where it goes
  external_id TEXT UNIQUE,            -- dedupes Keiki redeliveries and mail polls
  author TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  attachment TEXT,                    -- file name under files/
  meta TEXT,                          -- JSON, channel specifics (email Message-ID, subject, ...)
  delivery_state TEXT,                -- out only: queued / sent / failed
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS outbox (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  last_error TEXT);
-- The rules the assistant works by and the watcher checks against (POLICY.md, HANDOFF.md).
CREATE TABLE IF NOT EXISTS policy (
  code TEXT PRIMARY KEY, system TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
  updated_by TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS handoff_rules (
  code TEXT PRIMARY KEY, when_text TEXT NOT NULL, why TEXT NOT NULL,
  action TEXT NOT NULL DEFAULT 'hand off',  -- 'hand off' or 'decline'
  say TEXT NOT NULL,                        -- hand off: 'sentence' or 'nothing'; decline: the reply itself
  updated_by TEXT NOT NULL, updated_at TEXT NOT NULL);
-- Policy sections the assistant proposes after staff resolved a hand-off; a person accepts or dismisses each.
CREATE TABLE IF NOT EXISTS proposals (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id),
  code TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
  why TEXT NOT NULL,                  -- what in the resolved conversation it rests on
  state TEXT NOT NULL DEFAULT 'pending',  -- pending / accepted / dismissed
  proposed_at TEXT NOT NULL, decided_by TEXT, decided_at TEXT);
`);

// Databases made before decline rules existed get the column.
if (!(db.prepare("SELECT 1 FROM pragma_table_info('handoff_rules') WHERE name = 'action'").get()))
  db.exec("ALTER TABLE handoff_rules ADD COLUMN action TEXT NOT NULL DEFAULT 'hand off'");

// 'inbound' (conversationId, messageId) after an inbound message is stored;
// 'outbox' () after an outbound message is queued.
export const bus = new EventEmitter();

export const now = () => new Date().toISOString();
