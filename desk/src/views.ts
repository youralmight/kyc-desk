import { html, raw } from 'hono/html';
import type { HtmlEscapedString } from 'hono/utils/html';
import type { Conversation } from './actions.ts';

type H = HtmlEscapedString | Promise<HtmlEscapedString>;

export type Summary = { system: string; account_name: string; title: string; state: string; detail: string; url: string };
export type Message = {
  id: number; kind: 'in' | 'out' | 'note' | 'event'; channel: string | null; address: string | null; author: string;
  text: string; attachment: string | null; delivery_state: string | null; last_error: string | null; created_at: string;
};
export type ListItem = Conversation & { name: string; last: string | null; failed: number };
export type Pattern = { system: string; pattern: string; looks_like: string; what_to_do: string; added_by: string; added_at: string };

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

function page(me: string, title: string, active: string, state: string, body: H) {
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Maple Wallet Support</title><link rel="stylesheet" href="/public/style.css"></head>
<body>
<header class="top">
  <div class="brand">Maple Wallet <span>· Support desk</span></div>
  <nav>
    <a href="/" class="${active === 'inbox' ? 'on' : ''}">Inbox</a>
    <a href="/playbook" class="${active === 'playbook' ? 'on' : ''}">Playbook</a>
  </nav>
  <div class="me">${cap(me)}</div>
</header>
${body}
${poll(state)}
</body></html>`;
}

function bubble(m: Message, customer: string, conversationId: number) {
  if (m.kind === 'event') return html`<div class="event">${time(m.created_at)} · ${m.text}</div>`;
  const who = m.author === 'customer' ? customer : cap(m.author);
  const bot = m.author.startsWith('assistant');
  return html`<div class="msg ${m.kind} ${bot ? 'bot' : ''}">
    <div class="meta">${m.kind === 'note' ? 'Internal note · ' : ''}${who} · ${time(m.created_at)}${m.channel ? html` · ${m.channel}` : ''}
      ${m.delivery_state ? html`<span class="dl ${m.delivery_state}" title="${m.last_error ?? ''}">${m.delivery_state}</span>` : ''}
      ${m.delivery_state === 'failed' ? html`<form method="post" action="/c/${conversationId}/resend/${m.id}" class="resend"><button class="btn small">Resend</button></form>` : ''}</div>
    ${m.attachment ? html`<a href="/files/${m.attachment}" target="_blank"><img class="att" src="/files/${m.attachment}" alt="attachment"></a>` : ''}
    ${m.text ? html`<div class="text">${m.text}</div>` : ''}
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
        ${open.handoff_reason ? html`<a class="addpat" href="/playbook">Add as playbook pattern →</a>` : ''}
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

export function playbookPage(me: string, state: string, rows: Pattern[], systems: string[], error?: string) {
  return page(me, 'Playbook', 'playbook', state, html`<main>
    <h1>Playbook <span class="muted">what the gate and the assistant treat as known; anything else goes to a person</span></h1>
    ${error ? html`<div class="error">${error}</div>` : ''}
    <table class="list"><thead><tr><th>System</th><th>Pattern</th><th>What it looks like</th><th>What to do</th><th>Added by</th></tr></thead><tbody>
    ${rows.map((p) => html`<tr class="${p.added_by !== '—' ? 'new' : ''}"><td><span class="badge">${p.system}</span></td><td><b>${p.pattern}</b></td>
      <td>${p.looks_like}</td><td>${p.what_to_do}</td><td>${p.added_by === '—' ? '—' : html`${cap(p.added_by)}, ${time(p.added_at)}`}</td></tr>`)}
    </tbody></table>
    <section class="card add"><h2>Add a pattern</h2>
      <form method="post" action="/playbook" class="addform">
        <select name="system">${systems.map((s) => html`<option>${s}</option>`)}</select>
        <input name="pattern" placeholder="Pattern"><input name="looks_like" placeholder="What it looks like">
        <input name="what_to_do" placeholder="What to do"><button class="btn primary">Add</button></form></section></main>`);
}
