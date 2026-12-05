// Runs tests/cases.json against a fresh local stack per scenario: desk and kyc from source,
// the assistant image on :20042 (rebuild it first), started by tests/start-local.sh (needs OPENROUTER_API_KEY).
//   docker build -t kyc-assistant:latest -f assistant/Dockerfile . && node tests/run.mjs [scenario-name-substring]
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const RUN = process.env.RUN ?? '/tmp/kyc-desk-test';
const HERE = new URL('.', import.meta.url).pathname;
const DESK_DIR = new URL('../desk', import.meta.url).pathname;
const LOG = `${RUN}/logs/policy/run-${new Date().toISOString().replace(/[:.]/g, '-')}.log`;
mkdirSync(`${RUN}/logs/policy`, { recursive: true });
const DESK = 'http://127.0.0.1:20040';
const KYC = 'http://127.0.0.1:20041/kyc';
const ACCOUNT = 1;
const HANDLE = 'justice@icloud.example';
const env = { ...process.env, DATA_DIR: `${RUN}/data/desk`, ASSISTANT_URL: 'http://127.0.0.1:20042/eve/v1', ASSISTANT_TOKEN: 'asst' };

const log = (...a) => {
  const line = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
  console.log(line);
  appendFileSync(LOG, `${line}\n`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const desk = () => new DatabaseSync(`${RUN}/data/desk/desk.db`, { readOnly: true });
const kyc = () => new DatabaseSync(`${RUN}/data/kyc/kyc.db`, { readOnly: true });
const conversation = () => desk().prepare('SELECT * FROM conversations WHERE account_id = ?').get(ACCOUNT);
const caseId = () => kyc().prepare('SELECT max(id) AS id FROM cases WHERE account_id = ?').get(ACCOUNT).id;
const maxId = () => desk().prepare('SELECT coalesce(max(id), 0) AS id FROM messages').get().id;
const since = (id) => desk().prepare('SELECT * FROM messages WHERE id > ? ORDER BY id').all(id);

async function post(url, user, form = {}, retried = false) {
  // A keep-alive socket to the previous scenario's (killed) server fails once; retry on a fresh one.
  const res = await fetch(url, {
    method: 'POST', redirect: 'manual', body: new URLSearchParams(form),
    headers: { authorization: `Basic ${Buffer.from(`${user}:pw`).toString('base64')}` },
  }).catch((e) => {
    if (retried) throw e;
    return null;
  });
  if (!res) return post(url, user, form, true);
  if (res.status !== 303) throw new Error(`${url} → ${res.status} ${(await res.text()).match(/class="error">([^<]*)/)?.[1] ?? ''}`);
}

// The handback run is not awaited by desk; wait until the assistant has said something or a minute passed.
async function waitForOut(before) {
  for (let i = 0; i < 60; i++) {
    if (since(before).some((m) => m.kind === 'out')) return;
    await sleep(1000);
  }
}

const pendingProposal = () => desk().prepare("SELECT * FROM proposals WHERE state = 'pending' ORDER BY id DESC").get();
let accepted = null; // the code of the last proposal staff accepted; "$accepted" in an expectation stands for it

async function step(s, n) {
  const before = maxId();
  if (s.staff === 'answer') await post(`${DESK}/c/${conversation().id}/send`, 'sam', { text: s.text, as: 'message' });
  else if (s.staff === 'accept') {
    const p = pendingProposal();
    if (!p) throw new Error('no pending proposal to accept');
    await post(`${DESK}/policy/proposals/${p.id}/accept`, 'sam', { code: p.code, title: p.title, body: p.body, system: 'KYC' });
    accepted = p.code;
  } else if (s.staff === 'rename') await post(`${KYC}/cases/${caseId()}/rename`, 'sam', { name: s.name });
  else if (s.staff === 'handback') {
    await post(`${DESK}/c/${conversation().id}/handback`, 'sam');
    if (s.expect?.proposal) {
      // The proposal run follows the hand-back run; it ends in a proposal or a "no policy proposal" line.
      for (let i = 0; i < 120 && !pendingProposal() && !since(before).some((m) => m.text.startsWith('no policy proposal')); i++) await sleep(1000);
    } else if (s.expect) await waitForOut(before);
    else await sleep(2000);
  } else if (s.staff === 'approve') await post(`${KYC}/cases/${caseId()}/approve`, 'rita');
  else if (s.staff === 'reject') await post(`${KYC}/cases/${caseId()}/reject`, 'rita', { reason: s.reason });
  else {
    const args = [`${HERE}inject.ts`, 'imessage', HANDLE, `t-${Date.now()}-${n}`, s.say];
    if (s.image) args.push(s.image);
    execFileSync('node', args, { cwd: DESK_DIR, env, stdio: 'pipe', timeout: 240_000 });
  }
  if (!s.expect) return { ok: true, got: s.staff };

  const out = since(before).filter((m) => m.kind === 'out');
  const conv = conversation();
  const cites = (m) => (m.meta ? JSON.parse(m.meta).cites ?? [] : []);
  const got = { out: out.map((m) => ({ author: m.author, text: m.text.slice(0, 160), cites: cites(m) })), owner: conv.owner, reason: conv.handoff_reason };
  const e = s.expect;
  // Seconds from the customer's message to the first message the customer got back.
  const inbound = since(before).find((m) => m.kind === 'in');
  if (inbound && out[0]) got.seconds = Math.round((Date.parse(out[0].created_at) - Date.parse(inbound.created_at)) / 100) / 10;
  // The assistant's step lines (staff-only events) must appear in this order.
  const steps = since(before).filter((m) => m.kind === 'event' && m.author === 'assistant').map((m) => m.text);
  if (e.steps) got.steps = steps;
  const stepsOk = !e.steps || e.steps.every((p, i) => {
    const at = steps.findIndex((t) => t.startsWith(p));
    const prev = i ? steps.findIndex((t) => t.startsWith(e.steps[i - 1])) : -1;
    return at > prev;
  });
  let ok;
  if (e.proposal) {
    const p = pendingProposal();
    got.proposal = p && { code: p.code, title: p.title, body: p.body.slice(0, 160) };
    return { ok: !!p && stepsOk, got };
  }
  if (e.reply) e.reply = e.reply.map((c) => (c === '$accepted' ? accepted : c));
  if (e.fix) ok = out.some((m) => m.author.endsWith('via KYC') && m.text.includes(e.fix));
  else if (e.reviewer) ok = out.some((m) => m.author === 'assistant' && m.text.includes('with a reviewer'));
  else if (e.reply) ok = conv.owner === 'assistant' && out.some((m) => m.author === 'assistant' && cites(m).some((c) => e.reply.includes(c)));
  else if (e.handoff) ok = conv.owner === 'unassigned' && (conv.handoff_reason ?? '').startsWith(e.handoff);
  else if (e.decline) ok = conv.owner === 'assistant' && out.some((m) => m.author === 'assistant' && cites(m).includes(e.decline));
  return { ok: ok && stepsOk, got };
}

const only = process.argv[2];
const { scenarios } = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url)));
const results = [];
for (const sc of scenarios.filter((x) => !only || x.name.includes(only))) {
  log(`\n=== ${sc.name}`);
  execFileSync(`${HERE}start-local.sh`, { stdio: 'pipe', env: { ...process.env, RUN } });
  for (const [n, s] of sc.steps.entries()) {
    const label = s.say !== undefined ? `say ${JSON.stringify(s.say)}${s.image ? ` + ${s.image}` : ''}` : `staff ${s.staff}`;
    let r;
    try {
      r = await step(s, n);
    } catch (e) {
      r = { ok: false, got: String(e.message).slice(0, 300) };
    }
    log(`${r.ok ? 'PASS' : 'FAIL'} ${label} expect ${JSON.stringify(s.expect ?? null)}`, r.got);
    if (s.expect) results.push({ scenario: sc.name, step: label, ok: r.ok });
    // A wrong hand-off would silence the assistant for the rest of the scenario: hand it back.
    const next = sc.steps[n + 1];
    if (!r.ok && conversation()?.owner === 'unassigned' && next && next.staff !== 'handback') {
      await post(`${DESK}/c/${conversation().id}/handback`, 'sam').catch(() => undefined);
      await sleep(2000);
      log('  (handed back after the failure)');
    }
  }
}
log(`\n${results.filter((r) => r.ok).length}/${results.length} passed; log ${LOG}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
