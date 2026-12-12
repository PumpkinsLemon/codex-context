import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { request as httpRequest } from 'node:http';
import { SessionStore } from '../server/store.mjs';
import { startDashboard } from '../server/http.mjs';
import { RESOURCE_URI, TOOLS } from '../server/tools.mjs';
import { createFixtureHome, ROOT_ID, CHILD_ID, EMPTY_ID } from './fixtures.mjs';

test('stdio MCP initialization, discovery, calls, resource, prompts and error responses', async t => {
  const f = await createFixtureHome(); t.after(f.cleanup);
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server/index.mjs', import.meta.url))], { env: { ...process.env, CONTEXT_CODEX_HOME: f.home, CODEX_THREAD_ID: ROOT_ID } });
  t.after(() => { child.stdin.end(); child.kill(); });
  const output = createInterface({ input: child.stdout });
  const pending = new Map(); let seq = 0;
  output.on('line', line => {
    const value = JSON.parse(line);
    const entry = pending.get(value.id);
    if (entry) { clearTimeout(entry.timer); pending.delete(value.id); entry.resolve(value); }
  });
  const raw = message => new Promise((resolve, reject) => {
    const id = message.id ?? null;
    const timer = setTimeout(() => reject(new Error(`MCP response timed out: ${message.method}`)), 5000);
    pending.set(id, { resolve, timer });
    child.stdin.write(`${typeof message === 'string' ? message : JSON.stringify(message)}\n`);
  });
  const request = (method, params) => raw({ jsonrpc: '2.0', id: ++seq, method, params });
  const init = await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(init.result.serverInfo.name, 'codex-context');
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const listed = await request('tools/list'); assert.equal(listed.result.tools.length, TOOLS.length);
  assert.equal(listed.result.tools.find(t => t.name === 'context_dashboard')._meta['openai/ui'].entrypoints[0].type, 'global');
  const panel = await request('tools/call', { name: 'context_panel', arguments: {} });
  assert.equal(panel.result.structuredContent.session.id, ROOT_ID);
  const panels = await Promise.all([
    request('tools/call', { name: 'context_panel', arguments: {}, _meta: { 'openai/threadId': CHILD_ID } }),
    request('tools/call', { name: 'context_panel', arguments: {}, _meta: { 'x-codex-turn-metadata': JSON.stringify({ thread_id: ROOT_ID, turn_id: 'turn-1' }) } }),
  ]);
  assert.equal(panels[0].result.structuredContent.session.id, CHILD_ID);
  assert.equal(panels[1].result.structuredContent.session.id, ROOT_ID);
  const trace = await request('tools/call', { name: 'context_trace', arguments: { session_id: ROOT_ID, status: 'error' } });
  assert.equal(trace.result.structuredContent.total, 1);
  const missing = await request('tools/call', { name: 'context_session', arguments: { session_id: EMPTY_ID } });
  assert.equal(Object.hasOwn(missing.result.structuredContent.session, 'totals'), false);
  const invalid = await request('tools/call', { name: 'context_session', arguments: {} }); assert.equal(invalid.result.isError, true);
  const resource = await request('resources/read', { uri: RESOURCE_URI });
  assert.equal(resource.result.contents[0].mimeType, 'text/html;profile=mcp-app');
  assert.match(resource.result.contents[0].text, /ui\/initialize/);
  assert.doesNotMatch(resource.result.contents[0].text, /APP_SCRIPT|APP_STYLES|<script[^>]+src=/);
  const prompt = await request('prompts/get', { name: 'context', arguments: { session_id: ROOT_ID } }); assert.match(prompt.result.messages[0].content.text, /context_trace/);
  assert.equal((await request('unknown')).error.code, -32601);
  assert.equal((await raw('{bad json')).error.code, -32700);
});

test('localhost dashboard requires its token, enforces origin/host and serves the same tools', async t => {
  const f = await createFixtureHome(); t.after(f.cleanup);
  const dashboard = await startDashboard(new SessionStore({ home: f.home })); t.after(dashboard.close);
  const html = await fetch(dashboard.url);
  assert.equal(html.status, 200); assert.match(await html.text(), /Codex Context/);
  assert.match(html.headers.get('content-security-policy'), /sha256-/);
  assert.equal((await fetch(dashboard.origin)).status, 401);
  const options = { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dashboard.token}` }, body: JSON.stringify({ name: 'context_session', arguments: { session_id: ROOT_ID } }) };
  assert.equal((await fetch(`${dashboard.origin}/api/tool`, { ...options, headers: { 'Content-Type': 'application/json' } })).status, 401);
  assert.equal((await fetch(`${dashboard.origin}/api/tool`, { ...options, headers: { ...options.headers, Origin: 'https://example.com' } })).status, 403);
  // Fetch normalizes Host; use the HTTP client to actually send a forged Host.
  const forgedHostStatus = await new Promise((resolve, reject) => {
    const request = httpRequest(`${dashboard.origin}/api/tool`, { method: 'POST', headers: { ...options.headers, Host: 'evil.example' } }, response => { response.resume(); resolve(response.statusCode); });
    request.once('error', reject); request.end(options.body);
  });
  assert.equal(forgedHostStatus, 403);
  const data = await (await fetch(`${dashboard.origin}/api/tool`, options)).json();
  assert.equal(data.session.id, ROOT_ID); assert.equal(data.session.totals.total_tokens, 2750);
  assert.equal((await fetch(`${dashboard.origin}/api/tool`, { ...options, body: '{bad' })).status, 400);
  assert.equal((await fetch(`${dashboard.origin}/api/tool`, { ...options, body: JSON.stringify({ name: 'context_session', arguments: { session_id: '../../auth.json' } }) })).status, 400);
  assert.equal((await fetch(`${dashboard.origin}/api/tool`)).status, 405);
  assert.equal((await fetch(`${dashboard.origin}/auth.json`)).status, 404);
});
