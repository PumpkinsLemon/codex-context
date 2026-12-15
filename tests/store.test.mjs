import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, appendFile, mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { SessionStore, dayKey, responseSpeedOf } from '../server/store.mjs';
import { createToolHandler, threadIdFromMetadata } from '../server/tools.mjs';
import { createFixtureHome, ROOT_ID, CHILD_ID, EMPTY_ID, record, lines, usage, timeAt } from './fixtures.mjs';

const options = home => ({ home, timezone: 'Asia/Shanghai', now: () => new Date('2026-10-23T09:00:00Z') });
async function fixture(t, config) { const f = await createFixtureHome(config); t.after(f.cleanup); return f; }

test('response timing uses independent sample sizes, medians and nearest-rank P90', () => {
  const all = Array.from({ length: 11 }, (_, i) => ({
    status: 'completed', timeToFirstTokenMs: (10 - i) * 100, durationMs: 5000 + i,
    ...(i < 2 ? { finalAnswerTokensPerSecond: i ? 32.5 : 20 } : {}),
  }));
  assert.deepEqual(responseSpeedOf([...all, { status: 'completed' }, { status: 'aborted', durationMs: 90000 }, { durationMs: 300 }]), {
    completedTurns: 12,
    timeToFirstTokenMs: { count: 11, median: 500, p90: 900 },
    durationMs: { count: 11, median: 5005, p90: 5009 },
    finalAnswerTokensPerSecond: { count: 2, median: 26.25 },
  });
  assert.equal(responseSpeedOf(all.slice(0,9)).durationMs.p90, undefined);
  assert.equal(responseSpeedOf(all.slice(0,10)).durationMs.p90, 5008);
  assert.equal(responseSpeedOf([{status:'completed'}, {status:'aborted',durationMs:1}]), undefined);
});

test('thread panel and session tool deliver the same optional response timing', async t => {
  const f = await fixture(t);
  const tool = createToolHandler(new SessionStore(options(f.home)), { currentSessionId: ROOT_ID });
  const panel = await tool('context_panel', {});
  assert.deepEqual(panel.responseSpeed, { completedTurns: 1, durationMs: { count: 1, median: 12000 } });
  assert.deepEqual((await tool('context_session', {session_id: ROOT_ID})).responseSpeed, panel.responseSpeed);
  assert.equal(Object.hasOwn(await tool('context_session', {session_id: EMPTY_ID}), 'responseSpeed'), false);
});

test('loads titles, filters archived sessions and projects, and paginates', async t => {
  const f = await fixture(t); const store = new SessionStore(options(f.home));
  const data = await store.overview({ days: 0, limit: 1 });
  assert.equal(data.totalSessions, 3); assert.equal(data.sessions.length, 1);
  assert.equal((await store.get(ROOT_ID)).title, '构建诊断');
  assert.equal((await store.overview({ days: 0, archived: true })).totalSessions, 4);
  assert.equal((await store.overview({ days: 0, cwd: '/workspace/atlas' })).totalSessions, 2);
  assert.equal((await store.overview({ days: 0, search: '诊断' })).totalSessions, 1);
});
test('daily and range totals follow request timestamps rather than session update time', async t => {
  const f = await fixture(t, { child: false, empty: false, archived: false });
  const old = record('token_usage_record', { thread_id: ROOT_ID, response_id: 'older', usage: usage(9000, 100), thread_token_usage: usage(11500, 350) });
  old.timestamp = '2026-09-01T08:00:00Z';
  await appendFile(f.filename(ROOT_ID), lines([old]));
  const store = new SessionStore(options(f.home));
  const recent = await store.overview({ days: 7 });
  assert.equal(recent.totals.total_tokens, 2750);
  assert.equal(recent.daily.length, 1); assert.equal(recent.daily[0].day, '2026-10-23');
  const all = await store.overview({ days: 0 });
  assert.equal(all.totals.total_tokens, 11850);
  assert.equal(all.daily.length, 2);
});
test('calendar-day attribution respects the selected timezone including UTC midnight boundaries', () => {
  assert.equal(dayKey('2026-10-22T17:01:00Z', 'Asia/Shanghai'), '2026-10-23');
  assert.equal(dayKey('2026-10-22T17:01:00Z', 'UTC'), '2026-10-22');
});
test('activity spans all matching sessions before pagination and counts distinct skill names', async t => {
  const f = await fixture(t);
  const read = (id, ...names) => record('event_msg', { type: 'item_completed', item: {
    type: 'CommandExecution', id, command: ['cat', ...names.map(n => `/skills/${n}/SKILL.md`)], exit_code: 0,
  } }, 21);
  await appendFile(f.filename(ROOT_ID), lines([
    read('a', 'context', 'imagegen', 'context'), read('b', 'context'),
    record('response_item', { type: 'function_call', name: 'untrusted_input', call_id: 'u' }),
    record('response_item', { type: 'function_call', name: 'wait', call_id: 'w' }),
  ]));
  await appendFile(f.filename(CHILD_ID), lines([read('c', 'imagegen', 'pdf')]));
  await appendFile(f.filename(EMPTY_ID), lines([read('d', 'other')]));
  const store = new SessionStore(options(f.home));
  const counts = d => [d.toolCount, d.skillCount, d.skillReads];
  const root = (await store.details(ROOT_ID)).session;
  assert.equal(root.callCount, 8);
  assert.deepEqual(counts(root), [5, 2, 3]); // Includes the failed build, excludes exec, wait and untrusted_input.
  const page = await store.overview({ days: 7, cwd: '/workspace/atlas', limit: 1 });
  assert.equal(page.totalSessions, 2);
  assert.equal(page.sessions.length, 1);
  assert.deepEqual(counts(page), [6, 3, 5]);
  assert.deepEqual(counts(await store.overview({ days: 7, search: '诊断' })), [5, 2, 3]);
  assert.deepEqual(counts(await store.overview({ days: 0 })), [7, 4, 6]);
});
test('activity uses the first available execution time and preserves full session counts', async t => {
  const f = await fixture(t, { child: false, archived: false, empty: false });
  const before = '2026-10-16T15:59:59Z', boundary = '2026-10-16T16:00:00Z';
  const read = (id, timestamp, timing = {}) => ({
    timestamp, type: 'event_msg', payload: { type: 'item_completed', ...timing,
      item: { type: 'CommandExecution', id, command: ['cat', `/skills/${id}/SKILL.md`], exit_code: 0 } },
  });
  await writeFile(f.filename(ROOT_ID), lines([
    record('session_meta', { id: ROOT_ID }),
    read('early', timeAt(2), { started_at_ms: Date.parse(before), completed_at_ms: Date.parse(timeAt(1)) }),
    read('completed', before, { completed_at_ms: Date.parse(timeAt(1)) }),
    read('recorded', boundary),
    read('undated'),
  ]));
  const store = new SessionStore(options(f.home));
  const counts = d => [d.toolCount, d.skillCount, d.skillReads];
  const recent = await store.overview({ days: 7 });
  assert.deepEqual(counts(recent), [2, 2, 2]);
  assert.deepEqual(counts(recent.sessions[0]), [4, 4, 4]);
  assert.deepEqual(counts(await store.overview({ days: 7, timezone: 'UTC' })), [1, 1, 1]);
  assert.deepEqual(counts(await store.overview({ days: 0 })), [4, 4, 4]);
});
test('missing metrics remain absent in details, overview and tool results', async t => {
  const f = await fixture(t); const store = new SessionStore(options(f.home));
  const data = await store.details(EMPTY_ID);
  for (const key of ['totals', 'lastInputTokens', 'contextWindow', 'turnCount']) assert.equal(Object.hasOwn(data.session, key), false);
  const overview = await store.overview({ days: 0, cwd: '/workspace/notes' });
  assert.deepEqual(overview.totals, {}); assert.deepEqual(overview.daily, []);
  for (const row of [data.session, overview, overview.sessions[0]]) {
    for (const key of ['toolCount', 'skillCount', 'skillReads']) assert.equal(Object.hasOwn(row, key), false);
  }
  const toolsOnly = await store.overview({ days: 7, search: '诊断' });
  assert.equal(toolsOnly.toolCount, 3);
  assert.equal(Object.hasOwn(toolsOnly, 'skillCount'), false);
  assert.equal(Object.hasOwn(toolsOnly, 'skillReads'), false);
  const tools = createToolHandler(store, { currentSessionId: undefined });
  assert.equal((await tools('context_panel', {})).view, 'overview');
  assert.equal((await tools('context_panel', { session_id: ROOT_ID })).view, 'session');
});
test('call trace filters, detail expansion and explicit edges preserve concurrent call pairing', async t => {
  const f = await fixture(t); const store = new SessionStore(options(f.home));
  const trace = await store.trace(ROOT_ID);
  assert.equal(trace.total, 4); assert.deepEqual(trace.edges, [{ from: 'call-a', to: 'call-b' }]);
  assert.equal(trace.calls[0].arguments, undefined);
  const errors = await store.trace(ROOT_ID, { status: 'error' }); assert.equal(errors.total, 1);
  const detail = await store.trace(ROOT_ID, { call_id: 'call-b' }); assert.equal(detail.call.status, 'error'); assert.match(detail.call.output, /Build failed/);
  assert.equal((await store.trace(ROOT_ID, { turn_id: 'turn-2' })).total, 1);
  assert.equal((await store.messages(ROOT_ID, { kind: 'tool_result', search: 'missing' })).total, 1);
});
test('fleet contains only logged parents and children, and unrelated sessions stay out', async t => {
  const f = await fixture(t); const store = new SessionStore(options(f.home));
  const fleet = await store.fleet(ROOT_ID);
  assert.deepEqual(fleet.edges, [{ from: ROOT_ID, to: CHILD_ID }]);
  assert.equal(fleet.agents.length, 2);
  assert.deepEqual((await store.fleet(EMPTY_ID)).agents, []);
});
test('thread tabs bind to per-request host metadata and explicit navigation takes precedence', async t => {
  const f = await fixture(t); const store = new SessionStore(options(f.home));
  const call = createToolHandler(store, { currentSessionId: ROOT_ID });
  const [child, root] = await Promise.all([
    call('context_panel', {}, { 'openai/threadId': CHILD_ID }),
    call('context_panel', {}, { 'x-codex-turn-metadata': JSON.stringify({ thread_id: ROOT_ID }) }),
  ]);
  assert.equal(child.session.id, CHILD_ID); assert.equal(root.session.id, ROOT_ID);
  assert.equal((await call('context_panel', { session_id: EMPTY_ID }, { 'openai/threadId': CHILD_ID })).session.id, EMPTY_ID);
  assert.equal((await call('context_panel', {})).session.id, ROOT_ID);
});
test('thread metadata parsing supports the host aliases and ignores malformed or path-like values', () => {
  for (const key of ['openai/threadId', 'openai/thread_id', 'codexThreadId', 'codex_thread_id', 'threadId', 'thread_id']) assert.equal(threadIdFromMetadata({ [key]: ROOT_ID }), ROOT_ID);
  assert.equal(threadIdFromMetadata({ 'x-codex-turn-metadata': { thread_id: CHILD_ID } }), CHILD_ID);
  assert.equal(threadIdFromMetadata({ thread: { id: ROOT_ID } }), ROOT_ID);
  assert.equal(threadIdFromMetadata({ 'x-codex-turn-metadata': '{bad' }), undefined);
  assert.equal(threadIdFromMetadata({ thread_id: '../../auth.json' }), undefined);
  assert.equal(threadIdFromMetadata(null), undefined);
});
test('rejects traversal and invalid tool inputs without opening arbitrary paths', async t => {
  const f = await fixture(t); const store = new SessionStore(options(f.home)); const call = createToolHandler(store);
  await assert.rejects(store.get('../../auth.json'), /Invalid session_id/);
  await assert.rejects(call('context_overview', { limit: -1 }), /Invalid value/);
  await assert.rejects(call('context_overview', { home: '/etc' }), /Unknown argument/);
  await assert.rejects(call('context_session', {}), /Missing required/);
  await assert.rejects(call('context_trace', { session_id: ROOT_ID, status: 'imagined' }), /Invalid value/);
  await assert.rejects(store.overview({ timezone: 'imaginary/zone' }), /Invalid timezone/);
});
test('ignores symlinks and unrelated JSON files, and tolerates missing log directories', async t => {
  const f = await fixture(t); const secret = path.join(f.home, 'auth.json');
  await writeFile(secret, 'SECRET');
  await symlink(secret, path.join(f.home, 'sessions', 'rollout-linked.jsonl'));
  await writeFile(path.join(f.home, 'sessions', 'not-a-rollout.jsonl'), lines([record('session_meta', { id: 'wrong' })]));
  const store = new SessionStore(options(f.home));
  assert.equal((await store.all()).length, 4);
  const empty = new SessionStore(options(path.join(f.home, 'missing')));
  assert.deepEqual((await empty.overview()).sessions, []);
});
test('refreshes an appended session without duplicating requests', async t => {
  const f = await fixture(t); const store = new SessionStore(options(f.home));
  assert.equal((await store.get(ROOT_ID)).usage.length, 2);
  await appendFile(f.filename(ROOT_ID), lines([record('token_usage_record', { thread_id: ROOT_ID, response_id: 'response-3', usage: usage(2000), thread_token_usage: usage(4500, 260) }, 22)]));
  await store.scan(true);
  assert.equal((await store.get(ROOT_ID)).usage.length, 3);
  assert.equal((await store.get(ROOT_ID)).totals.total_tokens, 4760);
});

test('session and trace share private-by-default previews and expose details only on expansion', async t => {
  const f = await fixture(t);
  const items = [
    { type: 'Extension', id: 'w', kind: 'web.search', action: { type: 'openPage', url: 'https://example.com/?key=SECRET' } },
    { type: 'McpToolCall', id: 'm', server: 'codex_apps', tool: 'github.fetch_file', arguments: { path: 'SECRET' }, result: { content: 'SECRET' } },
    { type: 'FileChange', id: 'p', changes: { 'src/index.js': { type: 'update', patch: 'SECRET' } } },
    { type: 'CommandExecution', id: 's', command: ['zsh', '-lc', 'cat /skills/context/SKILL.md; echo SECRET'], exit_code: 0, aggregated_output: 'SECRET' },
  ];
  await appendFile(f.filename(ROOT_ID), lines(items.map(item => record('event_msg', { type: 'item_completed', item }, 22))));
  const store = new SessionStore(options(f.home));
  const { calls } = await store.details(ROOT_ID);
  assert.deepEqual((await store.trace(ROOT_ID)).calls, calls);
  const byId = Object.fromEntries(calls.map(c => [c.id, c]));
  assert.deepEqual(['call-a', 'call-c', 'w', 'm', 'p', 's'].map(id => byId[id].category), ['orchestration', 'other', 'search', 'mcp', 'edit', 'command']);
  assert.deepEqual(byId.s.skills, ['context']);
  assert.equal(byId.m.preview, '读取文件');
  assert.equal(byId.w.preview, '打开网页');
  assert.doesNotMatch(JSON.stringify(calls), /SECRET|await Promise/);
  assert.match((await store.trace(ROOT_ID, { call_id: 's' })).call.output, /SECRET/);
});
