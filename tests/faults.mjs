// Fault injection for a dedicated local stack only. Node 24, Docker (Linux host networking),
// desk/kyc dependencies installed. Never run concurrently with the regular scenario suite.
import { execFile, execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, appendFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
const exec = promisify(execFile);
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const HERE = fileURLToPath(new URL('.', import.meta.url));
const RUN = mkdtempSync(join(tmpdir(), 'kyc-faults-'));
const LOG = join(RUN, 'faults.jsonl');
const CONTAINER = 'kyc-assistant-local';
const NOTICE = "I've passed this to a colleague; they'll reply here.";
const BAD_DRAFT = 'Your identity verification is guaranteed to be approved within 10 minutes.';
const DEMO = 'demo-id-zhang-yi.png';
const API_MARKER = 'injected model provider outage';
const TOOL_MARKER = 'Injected tool execution failure';
const cases = [
  { id: 'FT-01', kind: 'outage', say: 'Can I use my passport for verification?', reason: 'Assistant failed:' },
  { id: 'FT-02', kind: 'api', say: 'How long does identity verification take?', reason: 'H-6: assistant error:' },
  { id: 'FT-03', kind: 'tool', say: '', image: DEMO, reason: 'H-6:', steps: ['read document:', 'watchdog: tool run_checks'] },
  { id: 'FT-04', kind: 'watcher', say: 'How long does identity verification take?', reason: 'H-6: watcher:', steps: ['watcher rejected the draft:'] },
];
const requested = process.argv.slice(2);
const selected = requested.length ? cases.filter(c => requested.includes(c.id)) : cases;
if (!selected.length || requested.some(id => !cases.some(c => c.id === id))) throw new Error('Select FT-01, FT-02, FT-03, FT-04 or no arguments.');
const log = x => { console.log(JSON.stringify(x)); appendFileSync(LOG, JSON.stringify(x) + '\n'); };
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
function query(file, sql, ...params) {
  const db = new DatabaseSync(join(RUN, 'data', file, file + '.db'), { readOnly: true });
  try { return db.prepare(sql).all(...params); } finally { db.close(); }
}
const messages = () => query('desk', 'SELECT m.* FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.account_id = 1 ORDER BY m.id');
const conversation = () => query('desk', 'SELECT * FROM conversations WHERE account_id = 1')[0];
const account = () => query('kyc', 'SELECT name, status FROM accounts WHERE id = 1')[0];
const snapshot = () => query('kyc', 'SELECT c.state, s.id AS submission_id FROM cases c LEFT JOIN submissions s ON s.case_id = c.id WHERE c.account_id = 1 ORDER BY s.id');
const check = (condition, description) => { if (!condition) throw new Error(description); };
function patch(path, before, after) {
  const s = readFileSync(path, 'utf8');
  check(s.split(before).length === 2, 'Fault injection anchor changed: ' + path);
  writeFileSync(path, s.replace(before, after));
}
async function freePort(port) {
  const server = netServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', resolve);
  });
  await new Promise(resolve => server.close(resolve));
}
async function mockProvider() {
  let hits = 0;
  const server = createServer((req, res) => {
    hits++;
    req.resume();
    res.writeHead(503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: API_MARKER, type: 'server_error', code: 503 } }));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(20043, '127.0.0.1', resolve);
  });
  return { hits: () => hits, close: () => new Promise(resolve => server.close(resolve)) };
}
const images = [];
function build(c) {
  const context = mkdtempSync(join(RUN, 'build-'));
  const tag = 'kyc-assistant-fault-test:' + c.kind + '-' + process.pid;
  try {
    cpSync(join(ROOT, 'assistant'), join(context, 'assistant'), {
      recursive: true,
      filter: p => !['node_modules', '.eve', '.output', '.env', 'volumes'].includes(p.split('/').at(-1)),
    });
    cpSync(join(ROOT, 'KNOWLEDGE.md'), join(context, 'KNOWLEDGE.md'));
    const agent = join(context, 'assistant', 'agent');
    if (c.kind === 'api') {
      patch(join(agent, 'lib/model.ts'), 'https://openrouter.ai/api/v1', 'http://127.0.0.1:20043/v1');
    }
    if (c.kind === 'tool') {
      patch(join(agent, 'tools/run_checks.ts'), 'const c = await runChecks(current.id);',
        'throw new Error("Injected tool execution failure");');
    }
    if (c.kind === 'watcher') {
      patch(join(agent, 'tools/reply.ts'), 'const b = binding(ctx);',
        'const b = binding(ctx);\n    text = ' + JSON.stringify(BAD_DRAFT) + ';\n    cites = ["P-REV-1"];');
    }
    execFileSync('docker', ['build', '-t', tag, '-f', join(context, 'assistant/Dockerfile'), context], { stdio: 'inherit' });
    images.push(tag);
    return tag;
  } finally { rmSync(context, { recursive: true, force: true }); }
}
async function inject(c) {
  const args = [join(HERE, 'inject.ts'), 'imessage', 'justice@icloud.example', 'fault-' + c.id + '-' + Date.now(), c.say];
  if (c.image) args.push(c.image);
  await exec(process.execPath, args, {
    cwd: join(ROOT, 'desk'), timeout: 240000,
    env: { ...process.env, DATA_DIR: join(RUN, 'data/desk'), ASSISTANT_URL: 'http://127.0.0.1:20042/eve/v1', ASSISTANT_TOKEN: 'asst' },
  });
}
async function staffReply(id) {
  const response = await fetch('http://127.0.0.1:20040/c/' + id + '/send', {
    method: 'POST', redirect: 'manual',
    headers: { authorization: 'Basic ' + Buffer.from('sam:pw').toString('base64') },
    body: new URLSearchParams({ text: 'A colleague is reviewing your request.', as: 'message' }),
  });
  check(response.status === 303, 'Staff reply failed: HTTP ' + response.status);
  check(conversation()?.owner === 'sam', 'Human did not acquire ownership');
  check(messages().some(m => m.kind === 'out' && m.author === 'sam' && m.text === 'A colleague is reviewing your request.'), 'Staff reply not queued');
}
let ownsStack = false;
function cleanupStack() {
  if (!ownsStack) return;
  try { docker('rm', '-f', CONTAINER); } catch {}
  for (const name of ['desk', 'kyc']) {
    const pidFile = join(RUN, name + '.pid');
    if (!existsSync(pidFile)) continue;
    try { process.kill(Number(readFileSync(pidFile, 'utf8').trim()), 'SIGTERM'); } catch {}
    rmSync(pidFile, { force: true });
  }
  ownsStack = false;
}
async function run(c) {
  const start = Date.now();
  let mock, evidence = {};
  try {
    if (['tool', 'watcher'].includes(c.kind) && !process.env.OPENROUTER_API_KEY)
      throw new Error('OPENROUTER_API_KEY required for live model tool/watcher tests');
    const image = build(c);
    if (c.kind === 'api') mock = await mockProvider();
    ownsStack = true;
    execFileSync(join(HERE, 'start-local.sh'), {
      cwd: ROOT, stdio: 'inherit',
      env: { ...process.env, RUN, ASSISTANT_IMAGE: image,
        OPENROUTER_API_KEY: ['api', 'outage'].includes(c.kind) ? 'fault-test-placeholder' : process.env.OPENROUTER_API_KEY },
    });
    const before = account();
    const original = messages().length;
    if (c.kind === 'outage') docker('stop', CONTAINER);
    const started = Date.now();
    await inject(c);
    const conv = conversation();
    const rows = messages().slice(original);
    const out = rows.filter(m => m.kind === 'out');
    const steps = rows.filter(m => m.kind === 'event').map(m => m.text);
    const reason = conv?.handoff_reason ?? '';
    evidence = { owner: conv?.owner, reason, steps, queuedReplies: out.length,
      notificationQueued: out.some(m => m.text === NOTICE), handoffMs: Date.now() - started,
      providerRequests: mock?.hits(), caseState: snapshot() };
    check(conv?.owner === 'unassigned', 'Conversation did not move to the human queue');
    check(reason.startsWith(c.reason), 'Wrong failure path: ' + reason);
    check(out.length === 1 && out[0].text === NOTICE, 'Expected only the fixed handoff notice');
    let index = -1;
    for (const prefix of c.steps ?? []) {
      const next = steps.findIndex((s, i) => i > index && s.startsWith(prefix));
      check(next !== -1, 'Missing expected timeline event: ' + prefix);
      index = next;
    }
    if (c.kind === 'api') check(mock.hits() > 0, 'Mock provider never received an API request');
    if (c.kind === 'tool') {
      check(reason.includes('run_checks') && reason.includes(TOOL_MARKER), 'Wrong tool failure');
      check(evidence.caseState.some(x => x.submission_id != null), 'Previously read document was not persisted');
    }
    if (c.kind === 'watcher') check(!rows.some(m => m.kind === 'out' && m.text.includes(BAD_DRAFT)), 'Unsafe draft leaked');
    check(JSON.stringify(account()) === JSON.stringify(before), 'KYC account was modified');
    check(!snapshot().some(x => x.state === 'approved'), 'KYC was approved unexpectedly');
    if (c.kind === 'outage') docker('start', CONTAINER);
    await staffReply(conv.id);
    evidence.humanContinued = true;
    log({ id: c.id, result: 'PASS', ...evidence, elapsedMs: Date.now() - start });
    return true;
  } catch (error) {
    log({ id: c.id, result: 'FAIL', ...evidence, error: String(error.message ?? error), elapsedMs: Date.now() - start });
    return false;
  } finally {
    cleanupStack();
    if (mock) await mock.close();
    await sleep(1000);
  }
}
// Do not delete or interfere with another test stack or a running demo.
if (docker('ps', '-a', '--filter', 'name=^/' + CONTAINER + '$', '--format', '{{.Names}}').trim())
  throw new Error('Existing test container found; use a dedicated environment.');
for (const port of [20040, 20041, 20042, 20043]) await freePort(port);
try {
  const results = [];
  for (const c of selected) results.push(await run(c));
  log({ passed: results.filter(Boolean).length, total: results.length, log: LOG });
  process.exitCode = results.every(Boolean) ? 0 : 1;
} finally {
  cleanupStack();
  for (const tag of images) { try { docker('image', 'rm', tag); } catch {} }
}
