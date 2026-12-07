import { html, raw } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { Actor, Case, State } from './actions.ts';
import { unreadableList } from './checks.ts';

type H = HtmlEscapedString | Promise<HtmlEscapedString>;
export type ListRow = { id: number; account_id: number; name: string; state: State; name_changed_during_case: number; latest: string | null; updated_at: string };
export type AuditRow = { at: string; actor: string; role: string; action: string; args: string; before: string; after: string };

const base = '/kyc';
const stateLabel: Record<State, string> = {
  awaiting_document: 'Awaiting document', checking: 'Checking', awaiting_fix: 'Awaiting fix',
  ready_for_review: 'Ready for review', approved: 'Approved', rejected: 'Rejected',
};
export const stateText = (s: State) => stateLabel[s];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-CA', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Vancouver' });
const badge = (state: State) => html`<span class="badge s-${state}">${stateLabel[state]}</span>`;

const poll = (state: string) => raw(`<script>
const state = ${JSON.stringify(state)};
setInterval(async () => {
  const a = document.activeElement;
  if (a && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT') && a.value !== a.defaultValue) return;
  const r = await fetch('${base}/state'); if (r.ok && (await r.text()) !== state) location.reload();
}, 2000);
</script>`);

function page(me: Actor, title: string, state: string, body: H) {
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Maple Wallet KYC</title><link rel="stylesheet" href="${base}/public/style.css"></head>
<body>
<header class="top">
  <div class="brand">Maple Wallet <span>· Identity verification</span></div>
  <nav><a href="${base}/" class="on">Cases</a></nav>
  <div class="me">${cap(me.name)} <span class="role">${me.role}</span></div>
</header>
<main>${body}</main>
${poll(state)}
</body></html>`;
}

export function casesPage(me: Actor, state: string, rows: ListRow[], openable: { id: number; name: string }[], error?: string) {
  return page(me, 'Cases', state, html`
    <div class="row"><h1>Verification cases</h1>
      <form method="post" action="${base}/cases" class="inline open">
        <select name="account">${openable.map((a) => html`<option value="${a.id}">${a.name}</option>`)}</select>
        <button class="btn">Open case</button></form></div>
    ${error ? html`<div class="error">${error}</div>` : ''}
    <table class="list">
      <thead><tr><th>Case</th><th>Account</th><th>State</th><th>Latest checks</th><th>Flags</th><th>Updated</th></tr></thead>
      <tbody>${rows.map((c) => html`<tr onclick="location='${base}/cases/${c.id}'">
        <td class="num">#${c.id}</td><td><b>${c.name}</b></td><td>${badge(c.state)}</td>
        <td><code class="${c.latest && c.latest !== 'all pass' ? 'fail' : ''}">${c.latest ?? ''}</code></td>
        <td>${c.name_changed_during_case ? html`<span class="flagchip">name changed</span>` : ''}</td>
        <td class="muted">${time(c.updated_at)}</td></tr>`)}</tbody>
    </table>`);
}

const fieldNames = [
  ['doc_type', 'Document type'], ['surname', 'Surname'], ['given_names', 'Given names'],
  ['dob', 'Date of birth'], ['doc_number', 'Document number'], ['expiry', 'Expiry'],
] as const;

export function casePage(me: Actor, state: string, c: Case, images: { message_id: number; created_at: string }[], deskLink: string, error?: string) {
  const a = c.account;
  const closed = c.state === 'approved' || c.state === 'rejected';
  const review = me.role === 'reviewer' && c.state === 'ready_for_review';
  const used = new Set(c.submissions.map((s) => s.source_message_id));
  const act = (path: string, label: string, on = true, cls = '') =>
    html`<form method="post" action="${base}/cases/${c.id}/${path}"><button class="btn ${cls}" ${on ? '' : raw('disabled')}>${label}</button></form>`;

  const left = html`
    <section class="card">
      <div class="row"><h2>${a.name}</h2><span class="badge acct-${a.status}">${a.status}</span></div>
      <dl class="kv"><dt>Account</dt><dd>#${a.id}</dd><dt>Date of birth</dt><dd>${a.dob}</dd></dl>
      ${c.name_changed_during_case ? html`<div class="flag">Account name changed during this case</div>` : ''}
      <a class="out" href="${deskLink}" target="desk">Conversation in Support desk →</a>
    </section>
    <section class="card">
      <h3>Account name</h3>
      <form class="inline" method="post" action="${base}/cases/${c.id}/rename"><input name="name" value="${a.name}" ${closed ? raw('disabled') : ''}>
        <button class="btn" ${closed ? raw('disabled') : ''}>Rename</button></form>
      <p class="hint">Only after the customer confirmed it in the conversation. Reruns the checks and flags the case for the reviewer.</p>
    </section>
    <section class="card">
      <h3>Case</h3>
      <div class="actions">${act('request-document', 'Ask for document', !closed)}${act('run-checks', 'Run checks', !closed && c.submissions.length > 0)}
        ${act('request-fix', 'Send fix request', c.state === 'awaiting_fix')}</div>
      <div class="actions decide">
        ${act('approve', 'Approve', review, 'ok')}
        <form method="post" action="${base}/cases/${c.id}/send-back" class="inline reason"><input name="reason" placeholder="Reason" ${review ? '' : raw('disabled')}>
          <button class="btn" ${review ? '' : raw('disabled')}>Send back</button></form>
        <form method="post" action="${base}/cases/${c.id}/reject" class="inline reason"><input name="reason" placeholder="Reason" ${review ? '' : raw('disabled')}>
          <label class="muted"><input type="checkbox" name="fraud" ${review ? '' : raw('disabled')}> fraud</label>
          <button class="btn bad" ${review ? '' : raw('disabled')}>Reject</button></form>
        ${me.role === 'reviewer' ? '' : html`<span class="muted">Only a reviewer decides.</span>`}
      </div>
    </section>
    <section class="card">
      <h3>Images from the conversation</h3>
      ${images.length ? '' : html`<p class="muted">None yet.</p>`}
      <div class="thumbs">${images.map((i) => html`<figure><img src="${base}/desk-images/${i.message_id}" alt="image from conversation">
        <figcaption>${time(i.created_at)} · ${used.has(i.message_id) ? 'submitted'
          : html`<form method="post" action="${base}/cases/${c.id}/submissions"><input type="hidden" name="message" value="${i.message_id}">
            <button class="btn small" ${closed ? raw('disabled') : ''}>Add as submission</button></form>`}</figcaption></figure>`)}</div>
    </section>`;

  const right = c.submissions.length ? [...c.submissions].reverse().map((s, i) => html`<section class="card ${i ? 'older' : ''}">
      <h3>Submission ${s.id} <span class="muted">received ${time(s.received_at)} · ${s.read_by ? `read by ${s.read_by}` : 'not read yet'}${i ? ' · older' : ''}</span></h3>
      ${s.image ? html`<img class="doc" src="${base}/files/${s.image}" alt="document">` : ''}
      <form method="post" action="${base}/submissions/${s.id}/fields">
        <dl class="kv fields">${fieldNames.map(([k, label]) => html`<dt>${label}</dt><dd><input name="${k}" value="${s[k] ?? ''}"></dd>`)}
          <dt>Unreadable</dt><dd><input name="unreadable" value="${unreadableList(s).map((u) => `${u.field}: ${u.why}`).join('; ')}" placeholder="field: why; …"></dd>
          <dt>Tampering</dt><dd><input name="tampering" value="${s.tampering ?? ''}" placeholder="what looked wrong"></dd></dl>
        ${i || closed ? '' : html`<button class="btn small">Save fields</button>`}
      </form>
      ${s.checks.length ? html`<table class="checks"><thead><tr><th>Check</th><th>Result</th><th>Evidence</th></tr></thead><tbody>
        ${s.checks.map((k) => html`<tr class="${k.code === 'PASS' ? 'pass' : 'fail'}"><td>${k.check}</td><td class="code">${k.code}</td><td>${k.evidence}</td></tr>`)}
      </tbody></table>` : ''}
    </section>`) : html`<section class="card"><p class="muted">No document yet.</p></section>`;

  return page(me, `Case #${c.id}`, state, html`
    <div class="casehead">
      <a href="${base}/" class="muted">← Cases</a>
      <h1>Case #${c.id}</h1>${badge(c.state)}
      <div class="tabs"><a href="${base}/cases/${c.id}" class="on">Case</a><a href="${base}/cases/${c.id}/audit">Audit</a></div>
    </div>
    ${error ? html`<div class="error">${error}</div>` : ''}
    <div class="cols"><div>${left}</div><div>${right}</div></div>`);
}

export function auditPage(me: Actor, state: string, c: Case, rows: AuditRow[]) {
  // Arguments, then only the values that changed: "state: checking → ready_for_review".
  const change = (r: AuditRow) => {
    const args = JSON.parse(r.args) ?? {};
    const before = JSON.parse(r.before) ?? {};
    const after = JSON.parse(r.after) ?? {};
    const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));
    return [
      ...Object.entries(args).map(([k, v]) => `${k}: ${show(v)}`),
      ...Object.keys(after).filter((k) => show(before[k]) !== show(after[k]))
        .map((k) => (k in before ? `${k}: ${show(before[k])} → ${show(after[k])}` : `${k}: ${show(after[k])}`)),
    ];
  };
  return page(me, `Audit #${c.id}`, state, html`
    <div class="casehead">
      <a href="${base}/" class="muted">← Cases</a>
      <h1>Case #${c.id}</h1>${badge(c.state)}
      <div class="tabs"><a href="${base}/cases/${c.id}">Case</a><a href="${base}/cases/${c.id}/audit" class="on">Audit</a></div>
    </div>
    <section class="card"><table class="list audit"><thead><tr><th>At</th><th>Who</th><th>Action</th><th>Change</th></tr></thead><tbody>
    ${rows.map((r) => html`<tr><td class="muted">${time(r.at)}</td><td>${cap(r.actor)} <span class="role">${r.role}</span></td>
      <td><code>${r.action}</code></td><td>${change(r).map((l) => html`<div>${l}</div>`)}</td></tr>`)}
    </tbody></table></section>`);
}
