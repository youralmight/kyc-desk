import { html } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { Conversation, Message } from './mock.ts';
import { playbook } from './mock.ts';

type H = HtmlEscapedString | Promise<HtmlEscapedString>;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const ownerLabel = (o: string) =>
  o === 'unassigned' ? html`<span class="owner unassigned">Unassigned</span>`
  : o === 'assistant' ? html`<span class="owner bot">Assistant</span>`
  : html`<span class="owner">${cap(o)}</span>`;

function page(me: string, title: string, active: string, body: H) {
  const other = me === 'sam' ? 'rita' : 'sam';
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Maple Wallet Support</title><link rel="stylesheet" href="/public/style.css"></head>
<body>
<header class="top">
  <div class="brand">Maple Wallet <span>· Support desk</span></div>
  <nav>
    <a href="/?as=${me}" class="${active === 'inbox' ? 'on' : ''}">Inbox</a>
    <a href="/playbook?as=${me}" class="${active === 'playbook' ? 'on' : ''}">Playbook</a>
  </nav>
  <div class="me">${cap(me)} <a class="switch" href="?as=${other}">switch to ${cap(other)}</a></div>
</header>
${body}
<script>for (const t of document.querySelectorAll('.thread')) t.scrollTop = t.scrollHeight;</script>
</body></html>`;
}

function bubble(m: Message) {
  if (m.kind === 'event') return html`<div class="event">${m.at} · ${m.text}</div>`;
  const who = m.kind === 'in' ? m.author : cap(m.author);
  const bot = m.author.startsWith('assistant');
  return html`<div class="msg ${m.kind} ${bot ? 'bot' : ''}">
    <div class="meta">${m.kind === 'note' ? 'Internal note · ' : ''}${who} · ${m.at}${m.channel ? html` · ${m.channel}` : ''}
      ${m.delivery ? html`<span class="dl ${m.delivery}">${m.delivery}</span>` : ''}</div>
    ${m.image ? html`<img class="att" src="${m.image}" alt="attachment">` : ''}
    ${m.text ? html`<div class="text">${m.text}</div>` : ''}
  </div>`;
}

export function inboxPage(me: string, list: Conversation[], open: Conversation) {
  const needs = list.filter((c) => c.owner === 'unassigned' || c.failed);
  const rest = list.filter((c) => !needs.includes(c));
  const item = (c: Conversation) => html`<a class="conv ${c.id === open.id ? 'sel' : ''}" href="/c/${c.id}?as=${me}">
    <div class="line1"><b>${c.name}</b><span class="muted">${c.updated}</span></div>
    <div class="snippet">${c.last}</div>
    <div class="line3">${c.handoffReason ? html`<span class="why">${c.handoffReason}</span>`
      : c.failed ? html`<span class="why">Delivery failed</span>` : ownerLabel(c.owner)}</div></a>`;
  const mine = open.owner === me;

  return page(me, open.name, 'inbox', html`<div class="inbox">
    <aside class="convs">
      <div class="sect">Needs a person <span class="count">${needs.length}</span></div>${needs.map(item)}
      <div class="sect">Others</div>${rest.map(item)}
    </aside>

    <section class="chat">
      <div class="chathead"><b>${open.name}</b> ${ownerLabel(open.owner)}</div>
      <div class="thread">${open.messages.map(bubble)}</div>
      <form class="composer" onsubmit="return false">
        <textarea rows="2" placeholder="Reply to ${open.name}… (sending makes you the owner)"></textarea>
        <div class="send"><button class="btn primary">Send</button><button class="btn">Note</button></div>
      </form>
    </section>

    <aside class="side">
      <section class="card">
        <h3>Customer</h3>
        ${open.known ? html`<div class="big">${open.name}</div>` : html`<div class="warn">No account for this handle</div>`}
        <dl class="kv">${open.handles.map((h) => html`<dt>${h.channel}</dt><dd>${h.address}</dd>`)}</dl>
      </section>
      <section class="card">
        <h3>Owner</h3>
        <div class="big">${ownerLabel(open.owner)}</div>
        ${open.handoffReason ? html`<div class="reason">${open.handoffReason}</div>` : ''}
        <div class="actions">
          ${mine ? '' : html`<button class="btn">Take over</button>`}
          ${open.owner === 'assistant' ? '' : html`<button class="btn">Hand back to assistant</button>`}
        </div>
        ${open.handoffReason ? html`<a class="addpat" href="/playbook?as=${me}">Add as playbook pattern →</a>` : ''}
      </section>
      ${open.summaries.map((s) => html`<section class="card sys">
        <h3>${s.system}</h3>
        <div class="row"><b>${s.title}</b><span class="badge">${s.state}</span></div>
        ${s.detail ? html`<div class="detail">${s.detail}</div>` : ''}
        <a class="openlink" href="${s.url}" target="kyc">Open in ${s.system} →</a>
      </section>`)}
    </aside>
  </div>`);
}

export function playbookPage(me: string) {
  return page(me, 'Playbook', 'playbook', html`<main>
    <h1>Playbook <span class="muted">what the gate and the assistant treat as known; anything else goes to a person</span></h1>
    <table class="list"><thead><tr><th>System</th><th>Pattern</th><th>What it looks like</th><th>What to do</th><th>Added by</th></tr></thead><tbody>
    ${playbook.map((p) => html`<tr class="${p.addedBy !== '—' ? 'new' : ''}"><td><span class="badge">${p.system}</span></td><td><b>${p.pattern}</b></td>
      <td>${p.looksLike}</td><td>${p.whatToDo}</td><td>${p.addedBy}</td></tr>`)}
    </tbody></table>
    <section class="card add"><h2>Add a pattern</h2>
      <form onsubmit="return false" class="addform">
        <select><option>KYC</option></select><input placeholder="Pattern"><input placeholder="What it looks like"><input placeholder="What to do">
        <button class="btn primary">Add</button></form></section></main>`);
}
