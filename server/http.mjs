import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { appDocument } from './view.mjs';
import { createToolHandler } from './tools.mjs';
import { ContextError } from './store.mjs';

export async function startDashboard(store, { port = 0 } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ContextError('Port must be an integer from 0 to 65535.');
  const token = randomBytes(32).toString('hex');
  const callTool = createToolHandler(store);
  const { html, csp } = await appDocument();
  let origin;
  const authorized = value => {
    const candidate = Buffer.from(value ?? '', 'utf8');
    const expected = Buffer.from(token, 'utf8');
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  };
  const server = createServer(async (req, res) => {
    const reply = (status, value, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': csp });
      res.end(type.startsWith('application/json') ? JSON.stringify(value) : value);
    };
    try {
      if (req.headers.host !== new URL(origin).host || req.headers.origin && req.headers.origin !== origin) return reply(403, { error: 'Origin denied.' });
      const url = new URL(req.url, origin);
      if (req.method === 'GET' && url.pathname === '/') {
        if (!authorized(url.searchParams.get('token'))) return reply(401, { error: 'Use the complete dashboard URL printed by the CLI.' });
        return reply(200, html, 'text/html; charset=utf-8');
      }
      if (url.pathname !== '/api/tool') return reply(404, { error: 'Not found.' });
      if (req.method !== 'POST') return reply(405, { error: 'Use POST.' });
      if (!authorized(req.headers.authorization?.replace(/^Bearer /, ''))) return reply(401, { error: 'Unauthorized.' });
      if (!req.headers['content-type']?.startsWith('application/json')) return reply(415, { error: 'Use application/json.' });
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 64 * 1024) return reply(413, { error: 'Request is too large.' });
        chunks.push(chunk);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return reply(400, { error: 'Invalid JSON.' }); }
      if (!body || typeof body !== 'object' || typeof body.name !== 'string') return reply(400, { error: 'Missing tool name.' });
      const data = await callTool(body.name, body.arguments);
      return reply(200, data);
    } catch (error) {
      if (error instanceof ContextError) return reply(error.code === 'NOT_FOUND' ? 404 : 400, { error: error.message });
      console.error(`Dashboard request failed: ${error.code ?? error.name}`);
      return reply(500, { error: 'Could not read local Codex session logs.' });
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  return { server, url: `${origin}/?token=${token}`, token, origin, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}
