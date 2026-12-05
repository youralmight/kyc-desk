import { html, raw } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { Case, Role, State } from './mock.ts';

type H = HtmlEscapedString | Promise<HtmlEscapedString>;
export type Viewer = { name: string; role: Role };

const deskUrl = 'http://127.0.0.1:20040';

const stateLabel: Record<State, string> = {
  awaiting_document: 'Awaiting document',
  checking: 'Checking',
  awaiting_fix: 'Awaiting fix',
  ready_for_review: 'Ready for review',
  approved: 'Approved',
  rejected: 'Rejected',
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const badge = (state: State) => html`<span class="badge s-${state}">${stateLabel[state]}</span>`;

function page(v: Viewer, title: string, body: H) {
  const other = v.name === 'sam' ? 'rita' : 'sam';
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Maple Wallet KYC</title><link rel="stylesheet" href="/kyc/public/style.css"></head>
<body>
<header class="top">
  <div class="brand">Maple Wallet <span>· Identity verification</span></div>
  <nav><a href="/kyc/?as=${v.name}" class="on">Cases</a></nav>
  <div class="me">${cap(v.name)} <span class="role">${v.role}</span>
    <a class="switch" href="?as=${other}">switch to ${cap(other)}</a></div>
</header>
<main>${body}</main>
</body></html>`;
}

export function casesPage(v: Viewer, cases: Case[]) {
  const order = (c: Case) => (c.state === 'ready_for_review' ? 0 : c.state === 'approved' || c.state === 'rejected' ? 2 : 1);
  const sorted = [...cases].sort((a, b) => order(a) - order(b));
  return page(v, 'Cases', html`
    <h1>Verification cases</h1>
    <table class="list">
      <thead><tr><th>Case</th><th>Account</th><th>State</th><th>Latest checks</th><th>Flags</th><th>Updated</th></tr></thead>
      <tbody>${sorted.map((c) => html`<tr onclick="location='/kyc/cases/${c.id}?as=${v.name}'">
        <td class="num">#${c.id}</td><td><b>${c.account.name}</b></td><td>${badge(c.state)}</td>
        <td><code class="${c.latest && c.latest !== 'all pass' ? 'fail' : ''}">${c.latest}</code></td>
        <td>${c.nameChangedDuringCase ? html`<span class="flagchip">name changed</span>` : ''}</td>
        <td class="muted">${c.updated}</td></tr>`)}</tbody>
    </table>`);
}

const fieldNames: [keyof Case['submissions'][number]['fields'], string][] = [
  ['doc_type', 'Document type'], ['surname', 'Surname'], ['given_names', 'Given names'],
  ['dob', 'Date of birth'], ['doc_number', 'Document number'], ['expiry', 'Expiry'],
];

export function casePage(v: Viewer, c: Case, tab: 'case' | 'audit') {
  const a = c.account;
  const reviewer = v.role === 'reviewer';
  const review = reviewer && c.state === 'ready_for_review';
  const b = (label: string, on = true, cls = '') =>
    html`<button class="btn ${cls}" ${on ? '' : raw('disabled')}>${label}</button>`;

  const left = html`
    <section class="card">
      <div class="row"><h2>${a.name}</h2><span class="badge acct-${a.status}">${a.status}</span></div>
      <dl class="kv"><dt>Account</dt><dd>#${a.id}</dd><dt>Date of birth</dt><dd>${a.dob}</dd></dl>
      ${c.nameChangedDuringCase ? html`<div class="flag">Account name changed during this case</div>` : ''}
      <a class="out" href="${deskUrl}/?account=${a.id}" target="desk">Conversation in Support desk →</a>
    </section>
    <section class="card">
      <h3>Account name</h3>
      <form class="inline" onsubmit="return false"><input value="${a.name}">${b('Rename')}</form>
      <p class="hint">Only after the customer confirmed it in the conversation. Reruns the checks and flags the case for the reviewer.</p>
    </section>
    <section class="card">
      <h3>Case</h3>
      <div class="actions">${b('Ask for document')}${b('Run checks')}${b('Send fix request', c.state === 'awaiting_fix')}</div>
      <div class="actions decide">
        ${b('Approve', review, 'ok')}${b('Send back', review)}${b('Reject', review, 'bad')}
        ${reviewer ? '' : html`<span class="muted">Only a reviewer decides.</span>`}
      </div>
    </section>
    <section class="card">
      <h3>Images from the conversation</h3>
      <div class="thumbs">${c.conversationImages.map((i) => html`<figure><img src="${i.image}" alt="image from conversation">
        <figcaption>${i.at} · ${i.submission ? `submission ${i.submission}` : html`<button class="btn small">Add as submission</button>`}</figcaption></figure>`)}</div>
    </section>`;

  const right = html`${c.submissions.map((s) => html`<section class="card">
      <h3>Submission ${s.id} <span class="muted">received ${s.receivedAt} · read by ${s.readBy}</span></h3>
      <img class="doc" src="${s.image}" alt="document">
      <dl class="kv fields">${fieldNames.map(([k, label]) => html`<dt>${label}</dt><dd><input value="${s.fields[k]}"></dd>`)}</dl>
      <table class="checks"><thead><tr><th>Check</th><th>Result</th><th>Evidence</th></tr></thead><tbody>
        ${s.checks.map((k) => html`<tr class="${k.code === 'PASS' ? 'pass' : 'fail'}"><td>${k.check}</td><td class="code">${k.code}</td><td>${k.evidence}</td></tr>`)}
      </tbody></table>
    </section>`)}`;

  const audit = html`<section class="card"><table class="list"><thead><tr><th>At</th><th>Who</th><th>Action</th><th>Change</th></tr></thead><tbody>
    ${c.audit.map((r) => html`<tr><td class="muted">${r.at}</td><td>${cap(r.actor)} <span class="role">${r.role}</span></td>
      <td><code>${r.action}</code></td><td>${r.detail}</td></tr>`)}</tbody></table></section>`;

  return page(v, `Case #${c.id}`, html`
    <div class="casehead">
      <a href="/kyc/?as=${v.name}" class="muted">← Cases</a>
      <h1>Case #${c.id}</h1>${badge(c.state)}
      <div class="tabs"><a href="/kyc/cases/${c.id}?as=${v.name}" class="${tab === 'case' ? 'on' : ''}">Case</a>
        <a href="/kyc/cases/${c.id}/audit?as=${v.name}" class="${tab === 'audit' ? 'on' : ''}">Audit</a></div>
    </div>
    ${tab === 'case' ? html`<div class="cols"><div>${left}</div><div>${right}</div></div>` : audit}`);
}
