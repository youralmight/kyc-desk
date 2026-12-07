import { html, raw } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { Conversation, Proposal } from './actions.ts';

type H = HtmlEscapedString | Promise<HtmlEscapedString>;

export type Summary = { system: string; account_name: string; title: string; state: string; detail: string; url: string };
export type Message = {
  id: number; kind: 'in' | 'out' | 'note' | 'event'; channel: string | null; address: string | null; author: string;
  text: string; attachment: string | null; meta: string | null; delivery_state: string | null; last_error: string | null; created_at: string;
};
export type ListItem = Conversation & { name: string; last: string | null; failed: number };
export type Section = { code: string; system: string; title: string; body: string; updated_by: string; updated_at: string };
export type HandoffRule = { code: string; when_text: string; why: string; action: string; say: string; updated_by: string; updated_at: string };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-CA', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Vancouver' });
const ownerLabel = (o: string) =>
  o === 'unassigned' ? html`<span class="owner unassigned">Unassigned</span>`
  : o === 'assistant' ? html`<span class="owner bot">Assistant</span>`
  : html`<span class="owner">${cap(o)}</span>`;

// Reload when anything changed, unless the person is typing.
const poll = (state: string) => raw(`<script>
for (const t of document.querySelectorAll('.thread')) t.scrollTop = t.scrollHeight;
const state = ${JSON.stringify(state)};
setInterval(async () => {
  const a = document.activeElement;
  if (a && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT') && a.value) return;
  const r = await fetch('/state'); if (r.ok && (await r.text()) !== state) location.reload();
}, 2000);
</script>`);

function page(me: string, title: string, active: string, state: string, body: H, live = true) {
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Maple Wallet Support</title><link rel="stylesheet" href="/public/style.css"></head>
<body>
<header class="top">
  <div class="brand">Maple Wallet <span>· Support desk</span></div>
  <nav>
    <a href="/" class="${active === 'inbox' ? 'on' : ''}">Inbox</a>
    <a href="/policy" class="${active === 'policy' ? 'on' : ''}">Policy</a>
  </nav>
  <div class="me">${cap(me)}</div>
</header>
${body}
${live ? poll(state) : ''}
</body></html>`;
}

function bubble(m: Message, customer: string, conversationId: number) {
  if (m.kind === 'event' && m.author === 'assistant') return html`<div class="event step">${time(m.created_at)} · assistant · ${m.text}</div>`;
  if (m.kind === 'event') return html`<div class="event">${time(m.created_at)} · ${m.text}</div>`;
  const who = m.author === 'customer' ? customer : cap(m.author);
  const bot = m.author.startsWith('assistant');
  const cites = (JSON.parse(m.meta ?? '{}') as { cites?: string[] }).cites ?? [];
  return html`<div class="msg ${m.kind} ${bot ? 'bot' : ''}">
    <div class="meta">${m.kind === 'note' ? 'Internal note · ' : ''}${who} · ${time(m.created_at)}${m.channel ? html` · ${m.channel}` : ''}
      ${m.delivery_state ? html`<span class="dl ${m.delivery_state}" title="${m.last_error ?? ''}">${m.delivery_state}</span>` : ''}
      ${m.delivery_state === 'failed' ? html`<form method="post" action="/c/${conversationId}/resend/${m.id}" class="resend"><button class="btn small">Resend</button></form>` : ''}</div>
    ${m.attachment ? html`<a href="/files/${m.attachment}" target="_blank"><img class="att" src="/files/${m.attachment}" alt="attachment"></a>` : ''}
    ${m.text ? html`<div class="text">${m.text}</div>` : ''}
    ${cites.length ? html`<div class="cites">${cites.map((k) => k === 'CASE' ? html`<span class="cite">CASE</span>` : html`<a class="cite" href="/policy#${k}">${k}</a>`)}</div>` : ''}
  </div>`;
}

export function inboxPage(me: string, state: string, list: ListItem[], open: ListItem | undefined, messages: Message[],
  handles: { channel: string; address: string }[], summaries: Summary[], error?: string) {
  const needs = list.filter((c) => c.owner === 'unassigned' || c.failed);
  const rest = list.filter((c) => !needs.includes(c));
  const item = (c: ListItem) => html`<a class="conv ${c.id === open?.id ? 'sel' : ''}" href="/c/${c.id}">
    <div class="line1"><b>${c.name}</b><span class="muted">${time(c.updated_at)}</span></div>
    <div class="snippet">${c.last ?? ''}</div>
    <div class="line3">${c.handoff_reason ? html`<span class="why">${c.handoff_reason}</span>`
      : c.failed ? html`<span class="why">Delivery failed</span>` : ownerLabel(c.owner)}</div></a>`;

  const chat = open ? html`<section class="chat">
      <div class="chathead"><b>${open.name}</b> ${ownerLabel(open.owner)}</div>
      ${error ? html`<div class="error">${error}</div>` : ''}
      <div class="thread">${messages.map((m) => bubble(m, open.name, open.id))}</div>
      <form class="composer" method="post" action="/c/${open.id}/send">
        <textarea name="text" rows="2" placeholder="Reply to ${open.name}… (sending makes you the owner)"></textarea>
        <div class="send"><button class="btn primary" name="as" value="message">Send</button><button class="btn" name="as" value="note">Note</button></div>
      </form>
    </section>` : html`<section class="chat"><div class="empty">No conversations yet.</div></section>`;

  const side = open ? html`<aside class="side">
      <section class="card">
        <h3>Customer</h3>
        ${open.account_id ? html`<div class="big">${open.name}</div>` : html`<div class="warn">No account for this handle</div>`}
        <dl class="kv">${handles.map((h) => html`<dt>${h.channel}</dt><dd>${h.address}</dd>`)}</dl>
      </section>
      <section class="card">
        <h3>Owner</h3>
        <div class="big">${ownerLabel(open.owner)}</div>
        ${open.handoff_reason ? html`<div class="reason">${open.handoff_reason}</div>` : ''}
        <div class="actions">
          ${open.owner === me ? '' : html`<form method="post" action="/c/${open.id}/take"><button class="btn">Take over</button></form>`}
          ${open.owner === 'assistant' || !open.account_id ? '' : html`<form method="post" action="/c/${open.id}/handback"><button class="btn">Hand back to assistant</button></form>`}
        </div>
        <a class="addpat" href="/c/${open.id}/teach">Teach the assistant from feedback →</a>
        ${open.handoff_reason ? html`<a class="addpat" href="/policy">Edit policy manually →</a>` : ''}
      </section>
      ${summaries.map((s) => html`<section class="card sys">
        <h3>${s.system}</h3>
        <div class="row"><b>${s.title}</b>${s.state ? html`<span class="badge">${s.state}</span>` : ''}</div>
        ${s.detail ? html`<div class="detail">${s.detail}</div>` : ''}
        <a class="openlink" href="${s.url}" target="${s.system}">Open in ${s.system} →</a>
      </section>`)}
    </aside>` : html`<aside class="side"></aside>`;

  return page(me, open?.name ?? 'Inbox', 'inbox', state, html`<div class="inbox">
    <aside class="convs">
      <div class="sect">Needs a person <span class="count">${needs.length}</span></div>${needs.map(item)}
      <div class="sect">Others</div>${rest.map(item)}
    </aside>
    ${chat}
    ${side}
  </div>`);
}

const when = (by: string, at: string) => (by === '—' ? 'from POLICY.md' : html`${cap(by)}, ${time(at)}`);

export function policyPage(me: string, state: string, proposals: Proposal[], sections: Section[], rules: HandoffRule[], systems: string[], error?: string) {
  const sectionForm = (p?: Section) => html`<form method="post" action="/policy/section" class="secform">
    <div class="row"><input name="code" value="${p?.code ?? ''}" placeholder="P-XXX-1" ${p ? raw('readonly') : ''} class="code">
      <input name="title" value="${p?.title ?? ''}" placeholder="Title" class="title">
      <select name="system">${systems.map((s) => html`<option ${s === p?.system ? raw('selected') : ''}>${s}</option>`)}</select></div>
    <textarea name="body" rows="3" placeholder="What the assistant may tell the customer">${p?.body ?? ''}</textarea>
    <button class="btn small">${p ? 'Save' : 'Add section'}</button></form>`;
  return page(me, 'Policy', 'policy', state, html`<main class="policy">
    <h1>Policy <span class="muted">one rule set: the assistant works by it, the watcher checks every reply against it</span></h1>
    ${error ? html`<div class="error">${error}</div>` : ''}
    ${proposals.length ? html`<section class="proposals">
      <h2>Proposed by the assistant <span class="muted">from hand-offs a person resolved; nothing changes until someone accepts</span></h2>
      ${proposals.map((p) => html`<div class="card sec proposal" id="proposal-${p.id}">
        <div class="why">From <a href="/c/${p.conversation_id}">this conversation</a>: ${p.why}</div>
        <form method="post" action="/policy/proposals/${p.id}/accept" class="secform">
          <div class="row"><input name="code" value="${p.code}" class="code">
            <input name="title" value="${p.title}" class="title">
            <select name="system">${systems.map((s) => html`<option>${s}</option>`)}</select></div>
          <textarea name="body" rows="3">${p.body}</textarea>
          <div class="row"><button class="btn primary small">Accept</button>
            <button class="btn small" formaction="/policy/proposals/${p.id}/dismiss">Dismiss</button></div></form></div>`)}
    </section>` : ''}
    <div class="pcols">
    <section>
      <h2>What the assistant may say</h2>
      <p class="muted">Every reply cites the sections it rests on (or CASE for the customer's own case). A reply nothing here supports is not sent: H-6.</p>
      ${sections.map((p) => html`<details class="card sec ${p.updated_by !== '—' ? 'new' : ''}" id="${p.code}">
        <summary><code>${p.code}</code> <b>${p.title}</b> <span class="badge">${p.system}</span> <span class="muted">${when(p.updated_by, p.updated_at)}</span>
          <div class="body">${p.body}</div></summary>
        ${sectionForm(p)}</details>`)}
      <details class="card"><summary><b>+ Add a section</b></summary>${sectionForm()}</details>
    </section>
    <section>
      <h2>When it hands off, and when it declines</h2>
      <p class="muted">Checked before the assistant works on a message. A safety risk (H-7) wins, then any hand-off, then a decline.</p>
      <table class="list"><thead><tr><th>Code</th><th>When</th><th>Why</th><th>Then</th><th>Changed</th></tr></thead><tbody>
      ${rules.map((r) => html`<tr id="${r.code}" class="${r.updated_by !== '—' ? 'new' : ''} ${r.action === 'decline' ? 'decline' : ''}"><td><code>${r.code}</code></td><td>${r.when_text}</td><td>${r.why}</td>
        <td>${r.action === 'decline' ? html`<b>declines</b>: “${r.say}”` : html`<b>hands off</b>${r.say === 'nothing' ? ', says nothing' : ''}`}</td>
        <td class="muted">${when(r.updated_by, r.updated_at)}</td></tr>`)}
      </tbody></table>
      <details class="card"><summary><b>+ Add or change a rule</b></summary>
        <form method="post" action="/policy/handoff" class="secform">
          <div class="row"><input name="code" placeholder="H-8 or D-3" class="code">
            <select name="action"><option value="hand off">hand off to a person</option><option value="decline">decline with a fixed reply</option></select>
            <select name="say"><option value="sentence">hand-off sentence</option><option value="nothing">say nothing</option></select></div>
          <input name="when_text" placeholder="When"><input name="why" placeholder="Why">
          <textarea name="decline_text" rows="2" placeholder="For a decline: the exact reply the customer gets"></textarea>
          <button class="btn small">Save rule</button></form></details>
    </section>
    </div></main>`);
}

// A proposal is editable and has no effect until staff explicitly approve it.
export function teachPage(me: string, conversationId: number, fixedReply: string, feedback = '',
  draft?: { token: string; when_text: string; why: string }, error?: string) {
  return page(me, 'Teach the assistant', 'inbox', '', html`<main class="policy">
    <h1>Teach the assistant <span class="muted">Human feedback → AI proposal → human approval</span></h1>
    <p><a href="/c/${conversationId}">← Back to conversation</a></p>
    ${error ? html`<div class="error">${error}</div>` : ''}
    <section class="card">
      <h2>1. Staff feedback</h2>
      <p class="muted">Describe a repeatable, harmless off-topic behavior and how it should be handled.
        Do not include names, account details, documents or other personal data. Existing safety and verification rules stay in force.</p>
      <form class="secform" method="post" action="/c/${conversationId}/teach">
        <textarea name="feedback" rows="4" maxlength="1500" required
          placeholder="Example: A user is joking about being a fictional character, without any genuine verification question. Redirect them to KYC rather than sending the joke to a human.">${feedback}</textarea>
        <button class="btn primary">Generate candidate rule</button>
      </form>
    </section>
    ${draft ? html`<section class="card">
      <h2>2. Review candidate <span class="badge">Not active</span></h2>
      <p class="muted">Check that this is narrow, not already covered, and never blocks legitimate requests or safety hand-offs.</p>
      <form class="secform" method="post" action="/c/${conversationId}/teach/approve">
        <input type="hidden" name="token" value="${draft.token}">
        <label>When to decline</label>
        <textarea name="when_text" rows="3" maxlength="600" required>${draft.when_text}</textarea>
        <label>Why</label>
        <textarea name="why" rows="2" maxlength="600" required>${draft.why}</textarea>
        <p><b>Fixed reply:</b> ${fixedReply}</p>
        <button class="btn primary">Approve &amp; add new decline rule</button>
        <a href="/c/${conversationId}">Discard</a>
      </form>
    </section>` : ''}
  </main>`, false);
}
