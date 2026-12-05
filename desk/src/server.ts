import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { conversations, users } from './mock.ts';
import { inboxPage, playbookPage } from './views.ts';

const app = new Hono();

// Mock-up only: the viewer comes from ?as=; HTTP basic auth replaces it.
const me = (as?: string) => (as && users.includes(as) ? as : 'sam');

app.use('/public/*', serveStatic({ root: './' }));
app.use('/files/*', serveStatic({ root: '../demo-cards', rewriteRequestPath: (p) => p.replace(/^\/files/, '') }));
app.get('/', (c) => c.html(inboxPage(me(c.req.query('as')), conversations, conversations[0])));
app.get('/c/:id', (c) => {
  const open = conversations.find((k) => k.id === Number(c.req.param('id')));
  if (!open) return c.notFound();
  return c.html(inboxPage(me(c.req.query('as')), conversations, open));
});
app.get('/playbook', (c) => c.html(playbookPage(me(c.req.query('as')))));

const port = Number(process.env.PORT ?? 20040);
serve({ fetch: app.fetch, port }, () => console.log(`desk on :${port}`));
