import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { cases, users } from './mock.ts';
import { casePage, casesPage, type Viewer } from './views.ts';

const app = new Hono({ strict: false }).basePath('/kyc');

// Mock-up only: the viewer comes from ?as=; HTTP basic auth replaces it.
const viewer = (as?: string): Viewer => {
  const name = as && users[as] ? as : 'sam';
  return { name, role: users[name] };
};

app.use('/public/*', serveStatic({ root: './', rewriteRequestPath: (p) => p.replace(/^\/kyc/, '') }));
app.use('/files/*', serveStatic({ root: '../demo-cards', rewriteRequestPath: (p) => p.replace(/^\/kyc\/files/, '') }));
app.get('/', (c) => c.html(casesPage(viewer(c.req.query('as')), cases)));
app.get('/cases/:id/:tab?', (c) => {
  const found = cases.find((k) => k.id === Number(c.req.param('id')));
  if (!found) return c.notFound();
  return c.html(casePage(viewer(c.req.query('as')), found, c.req.param('tab') === 'audit' ? 'audit' : 'case'));
});

const port = Number(process.env.PORT ?? 20041);
serve({ fetch: app.fetch, port }, () => console.log(`kyc on :${port}`));
