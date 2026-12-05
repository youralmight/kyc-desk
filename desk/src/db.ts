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
CREATE TABLE IF NOT EXISTS playbook (
  id INTEGER PRIMARY KEY, system TEXT NOT NULL, pattern TEXT NOT NULL, looks_like TEXT NOT NULL,
  what_to_do TEXT NOT NULL, added_by TEXT NOT NULL, added_at TEXT NOT NULL);
`);

// 'inbound' (conversationId, messageId) after an inbound message is stored;
// 'outbox' () after an outbound message is queued.
export const bus = new EventEmitter();

export const now = () => new Date().toISOString();
