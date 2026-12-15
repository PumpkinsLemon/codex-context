import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRolloutText, usageOf, sumUsage, textOf } from '../server/parser.mjs';
import { modernRecords, record, lines, usage, timeAt, ROOT_ID } from './fixtures.mjs';

const parse = records => parseRolloutText(lines(records), { fallbackId: ROOT_ID });
test('modern request records take precedence over duplicate token_count snapshots', () => {
  const s = parse(modernRecords());
  assert.equal(s.usage.length, 2);
  assert.equal(s.totals.total_tokens, 2750);
  assert.equal(s.lastInputTokens, 1500);
  assert.equal(s.contextWindow, 100000);
  assert.equal(s.turns.length, 2);
});
test('deduplicates a modern response ID and repeated legacy totals without collapsing equal-sized requests', () => {
  const modern = modernRecords();
  modern.push(record('token_usage_record', { response_id: 'response-2', thread_id: ROOT_ID, usage: usage(1500, 150, 900), thread_token_usage: usage(2500, 250, 1400) }, 20));
  assert.equal(parse(modern).usage.length, 2);
  const step = n => record('event_msg', { type: 'token_count', info: { last_token_usage: usage(100), total_token_usage: usage(n * 100, n * 10) } }, n);
  const legacy = parse([step(1), step(1), step(2), record('event_msg', { type: 'token_count', info: null })]);
  assert.equal(legacy.usage.length, 2);
  assert.equal(legacy.totals.total_tokens, 220);
});
test('mixed-version sessions retain older legacy-only requests while deduplicating dual records', () => {
  const s = parse([
    record('event_msg', { type: 'token_count', info: { last_token_usage: usage(100), total_token_usage: usage(100) } }, 1),
    record('token_usage_record', { response_id: 'modern-2', usage: usage(200, 20), thread_token_usage: usage(300, 30) }, 2),
    record('event_msg', { type: 'token_count', info: { last_token_usage: usage(200, 20), total_token_usage: usage(300, 30) } }, 2),
  ]);
  assert.equal(s.usage.length, 2);
  assert.deepEqual(s.usage.map(u => u.total_tokens), [110, 220]);
  assert.equal(s.totals.total_tokens, 330);
});
test('missing fields are absent, including token totals, capacity, costs and encrypted reasoning', () => {
  const s = parse([
    record('session_meta', { id: ROOT_ID }),
    record('response_item', { type: 'message', id: 'm1', role: 'user', content: [{ text: '你好🌍' }] }),
    record('response_item', { type: 'reasoning', encrypted_content: 'secret', summary: [] }),
  ]);
  for (const key of ['totals', 'lastInputTokens', 'contextWindow', 'cost']) assert.equal(Object.hasOwn(s, key), false);
  assert.equal(s.composition.find(c => c.category === 'user').characters, 3);
  assert.equal(s.messages.length, 1);
  assert.equal(JSON.stringify(s).includes('secret'), false);
});
test('pairs interleaved outputs by call ID and retains only explicit parent links', () => {
  const s = parse(modernRecords());
  assert.equal(s.calls.length, 4);
  const a = s.calls.find(c => c.id === 'call-a'), b = s.calls.find(c => c.id === 'call-b'), c = s.calls.find(c => c.id === 'call-c');
  assert.equal(a.status, 'returned');
  assert.equal(b.status, 'error'); assert.equal(b.exitCode, 1);
  assert.equal(b.parentCallId, 'call-a');
  assert.equal(c.parentCallId, undefined);
  assert.equal(c.status, 'success'); assert.match(c.output, /File found/);
  assert.equal(b.durationMs, 3000); assert.equal(b.durationSource, 'execution');
  assert.equal(b.completedAt, '2026-10-23T08:00:07.000Z');
  assert.equal(a.durationMs, 7000); assert.equal(a.durationSource, 'record_interval');
});
test('a generated tool call without a result does not imply success or a duration', () => {
  const call = parse([record('response_item', { type: 'custom_tool_call', call_id: 'unfinished', name: 'inspect', input: '{}', status: 'completed' })]).calls[0];
  assert.equal(call.status, undefined); assert.equal(call.durationMs, undefined);
});
test('native execution timing, statuses, MCP outputs and typed file paths are recorded', () => {
  const s = parse([
    record('event_msg', { type: 'item_completed', started_at_ms: 1000, completed_at_ms: 1200, item: { type: 'McpToolCall', id: 'mcp-1', server: 'docs', tool: 'fetch', arguments: { query: 'x' }, result: { isError: true }, status: 'completed', duration: { secs: 0, nanos: 200000000 } } }),
    record('event_msg', { type: 'item_completed', item: { type: 'FileChange', id: 'edit-1', changes: { 'src/a.js': { type: 'update' } }, status: 'completed' } }),
  ]);
  assert.deepEqual(s.calls.map(c => c.name), ['docs/fetch', 'apply_patch']);
  assert.equal(s.calls[1].recordedAt, '2026-10-23T08:00:00.000Z');
  assert.equal(s.calls[1].startedAt, undefined);
  assert.equal(s.calls[1].completedAt, undefined);
  assert.equal(s.calls[1].durationMs, undefined);
  assert.equal(s.files[0].timestamp, s.calls[1].recordedAt);
  const mcp = s.calls.find(c => c.id === 'mcp-1');
  assert.equal(mcp.status, 'error'); assert.equal(mcp.durationMs, 200);
  assert.equal(s.files[0].path, 'src/a.js'); assert.equal(s.files[0].operation, 'update');
});
test('native web.search execution records appear as trace calls without inferred parents', () => {
  const s = parse([record('event_msg', { type: 'item_completed', item: { type: 'Extension', kind: 'web.search', id: 'web-1', action: { type: 'search', query: 'docs' }, results: [{ title: 'Result' }] } })]);
  assert.equal(s.calls[0].name, 'web.search'); assert.equal(s.calls[0].status, 'returned');
  assert.equal(s.calls[0].parentCallId, undefined); assert.match(s.calls[0].output, /Result/);
});
test('recorded time orders untimed calls and file events without implying start or completion times', () => {
  const s = parse([
    record('event_msg', { type: 'item_completed', item: { type: 'CommandExecution', id: 'untimed', command: ['cat', 'README.md'], parsed_cmd: [{ type: 'read', path: 'README.md' }] } }, 5),
    record('event_msg', { type: 'item_completed', completed_at_ms: Date.parse('2026-10-23T08:00:03.000Z'), item: { type: 'FileChange', id: 'timed', changes: { 'x.js': { type: 'update' } } } }, 6),
  ]);
  assert.deepEqual(s.calls.map(c => c.id), ['timed', 'untimed']);
  assert.deepEqual(s.files.map(file => file.callId), ['timed', 'untimed']);
  assert.equal(s.files[1].timestamp, '2026-10-23T08:00:05.000Z');
  assert.equal(s.calls[1].recordedAt, s.files[1].timestamp);
  assert.equal(s.calls[1].startedAt, undefined);
  assert.equal(s.calls[1].completedAt, undefined);
  assert.equal(s.calls[1].durationMs, undefined);
});
test('partial/corrupt lines do not prevent later valid records from loading', () => {
  const s = parse(['{"payload":', record('response_item', { type: 'message', role: 'assistant', content: [{ text: '<script>untrusted</script>' }] }), '[]']);
  assert.equal(s.diagnostics.malformedLines, 1);
  assert.equal(s.diagnostics.ignoredRecords, 1);
  assert.equal(s.messages[0].text, '<script>untrusted</script>');
});
test('records explicit compactions and model changes and ignores inherited usage of other threads', () => {
  const s = parse([
    record('session_meta', { id: ROOT_ID }),
    record('turn_context', { model: 'model-a' }), record('turn_context', { model: 'model-b' }, 1),
    record('compacted', { message: 'summary' }, 2),
    record('token_usage_record', { thread_id: 'other-thread', usage: usage(5000) }, 3),
  ]);
  assert.deepEqual(s.events.map(e => e.type), ['model_switch', 'compaction']);
  assert.equal(s.usage.length, 0); assert.equal(s.totals, undefined);
});
test('instruction snapshots replace prior world state instead of accumulating stale versions', () => {
  const s = parse([
    record('world_state', { full: true, state: { tools: { old: 'old tool schema' } } }),
    record('world_state', { full: true, state: { tools: { current: 'current tool schema' }, permissions: { instructions: 'policy' } } }, 1),
  ]);
  assert.equal(s.messages.some(m => m.text === 'old tool schema'), false);
  assert.equal(s.messages.some(m => m.text === 'current tool schema'), true);
});
test('usage validation preserves recorded zero, omits absent/invalid values and excludes reasoning subsets from totals', () => {
  assert.deepEqual(usageOf({ input_tokens: 0, output_tokens: -1, cached_input_tokens: NaN }), { input_tokens: 0 });
  assert.deepEqual(sumUsage([{ total_tokens: 10, reasoning_output_tokens: 2 }, { total_tokens: 15 }]), { total_tokens: 25 });
  assert.deepEqual(sumUsage([{ input_tokens: 100, cached_input_tokens: 40 }, { input_tokens: 200 }]), { input_tokens: 300 });
  assert.equal(textOf([{ type: 'input_image', image_url: 'secret' }, { text: 'visible' }]), 'visible');
});
test('deduplicates event-message copies while supporting event-only transcripts', () => {
  const s = parse([
    record('event_msg', { type: 'user_message', message: 'hello' }),
    record('response_item', { type: 'message', role: 'user', content: [{ text: 'hello' }] }),
  ]);
  assert.equal(s.messages.length, 1);
  assert.equal(parse([record('event_msg', { type: 'agent_message', message: 'answer' })]).messages[0].text, 'answer');
});

test('native command reads identify only concrete skill names and deduplicate within each call', () => {
  const path = '/plugins/cache/acme/demo/2.1.0/skills/context/SKILL.md';
  const item = {
    type: 'CommandExecution', id: 'c', status: 'completed',
    command: ['/bin/zsh', '-lc', `cat "${path}"; sed -n '1,25p' ~/.codex/skills/.system/openai-docs/SKILL.md`],
    parsed_cmd: [{ type: 'read', path }, { type: 'search', path: '/skills/ignored/SKILL.md' }],
  };
  const s = parse([
    record('event_msg', { type: 'item_completed', item }, 2),
    record('event_msg', { type: 'item_completed', item }, 3),
    record('event_msg', { type: 'item_completed', item: { ...item, id: 'd', command: ['cat', path] } }, 4),
  ]);
  assert.deepEqual(s.calls.map(c => c.skills), [['context', 'openai-docs'], ['context']]);
  assert.equal(s.calls[0].category, 'command');
  assert.equal(s.calls[0].recordedAt, '2026-10-23T08:00:02.000Z');
  assert.equal(s.calls[0].startedAt, undefined);
  assert.equal(s.calls[0].durationMs, undefined);
  assert.equal(s.calls[0].preview, 'cat');
});

test('direct command and file-read calls are evidence, exec source and outputs are not', () => {
  const path = '/home/example/.agents/skills/design/SKILL.md';
  const calls = [
    ['shell', { command: ['bash', '-lc', `cat '${path}'`] }],
    ['exec_command', { cmd: `cat ${path} ${path}` }],
    ['read_file', { path }],
    ['functions.exec', { code: `await tools.exec_command({cmd:"cat ${path}"})` }],
    ['shell_command', { command: `echo "cat ${path}"` }],
    ['exec_command', { cmd: `ls ${path}; rg "design" ${path}` }],
    ['exec_command', { cmd: `cat ${path}.bak /skills/*/SKILL.md /skills/$skill/SKILL.md /notskills/design/SKILL.md` }],
    ['exec_command', { cmd: `cat '${path}'.bak` }],
    ['exec_command', { cmd: 'cat https://example.org/skills/design/SKILL.md --option=/skills/secret/SKILL.md' }],
    ['exec_command', { cmd: `echo 'example; cat ${path}'` }],
    ['exec_command', { cmd: `cat <<'EOF'\ncat ${path}\nEOF` }],
    ['exec_command', { cmd: `cat ${path}` }, { exit_code: 2 }],
    ['exec_command', { cmd: `cat ${path}` }, null],
  ];
  const s = parse(calls.flatMap(([name, args, output = { exit_code: 0, result: path }], i) => [
    record('response_item', { type: 'function_call', call_id: String(i), name, arguments: JSON.stringify(args) }),
    ...(output ? [record('response_item', { type: 'function_call_output', call_id: String(i), output })] : []),
  ]));
  assert.deepEqual(s.calls.filter(c => c.skills).map(c => [c.id, c.skills]), [
    ['0', ['design']], ['1', ['design']], ['2', ['design']],
  ]);
  assert.equal(s.calls[3].category, 'orchestration');
  assert.equal(s.calls[3].preview, undefined);
});

test('skill output counts Unicode code points before truncation, excluding objects and empty results', () => {
  const path = '/skills/context/SKILL.md';
  const outputs = ['读🌍' + 'x'.repeat(80000), '', { text: 'structured' }, { exit_code: 1 }];
  const s = parse(outputs.flatMap((output, i) => [
    record('response_item', { type: 'function_call', name: 'read_file', call_id: String(i), arguments: { path } }),
    record('response_item', { type: 'function_call_output', call_id: String(i), output }),
  ]));
  assert.equal(s.calls[0].dedicatedSkillRead, true);
  assert.equal(s.calls[0].outputCharacters, 80002);
  assert.equal(s.calls[0].outputTruncated, true);
  assert.equal(s.calls[0].output.length, 80000);
  for (const c of s.calls.slice(1)) assert.equal(Object.hasOwn(c, 'outputCharacters'), false);
  assert.equal(s.calls[2].output, JSON.stringify(outputs[2], null, 2));
  assert.equal(Object.hasOwn(s.calls[3], 'dedicatedSkillRead'), false);
});

test('only single-file skill reads qualify for individual output attribution', () => {
  const path = '/plugins/demo/skills/context/SKILL.md';
  const commands = [
    ['cat', path], ['zsh', '-lc', `cat "${path}"`], `sed -n '1,10p' ${path}`,
    `cat ${path}; echo OK`, `ls && cat ${path}`, `cat ${path} | head`, `cat ${path};`,
    `cat ${path} ${path}`, `cat ${path} README.md`, `cat ${path} /skills/other/SKILL.md`,
    `cat ${path}\npwd`, ['cat', path], ['cat', 'README.md'],
  ];
  const s = parse(commands.map((command, i) => record('event_msg', { type: 'item_completed', item: {
    type: 'CommandExecution', id: String(i), exit_code: 0, command, aggregated_output: '读🌱',
    parsed_cmd: i === 11 ? [{ type: 'read', path }, { type: 'read', path: 'README.md' }] : undefined,
  } })));
  assert.deepEqual(s.calls.filter(c => c.dedicatedSkillRead).map(c => c.id), ['0', '1', '2']);
  for (const c of s.calls.slice(3)) assert.equal(Object.hasOwn(c, 'dedicatedSkillRead'), false);
  assert.deepEqual(s.calls[9].skills, ['context', 'other']);
  for (const c of s.calls.slice(0, -1)) assert.equal(c.outputCharacters, 2);
  assert.equal(Object.hasOwn(s.calls.at(-1), 'outputCharacters'), false);
});

test('skill reads link only to the first strictly later request in the same turn', () => {
  const read = (id, turn_id, second, timing = {}) => record('event_msg', {
    type: 'item_completed', turn_id, ...timing,
    item: { type: 'CommandExecution', id, command: ['cat', '/skills/context/SKILL.md'], exit_code: 0, aggregated_output: 'read' },
  }, second);
  const request = (response_id, turn_id, second) => record('token_usage_record', { response_id, turn_id, usage: usage(100) }, second);
  const s = parse([
    read('earlier', 't1', 8, { completed_at_ms: Date.parse(timeAt(2)) }),
    read('same-time', 't1', 3), read('shared', 't1', 4),
    read('other-turn', 't2', 1), read('missing-turn', undefined, 1),
    read('last', 't1', 9), { ...read('no-time', 't1', 1, { started_at_ms: Date.parse(timeAt(1)) }), timestamp: undefined },
    request('last-request', 't1', 9), request('other', 't3', 4),
    request('no-turn', undefined, 2), request('second', 't1', 5), request('first', 't1', 3),
    { ...request('missing-time', 't1', 3), timestamp: undefined },
  ]);
  const calls = Object.fromEntries(s.calls.map(c => [c.id, c]));
  assert.equal(calls.earlier.nextUsageId, 'first');
  assert.equal(calls['same-time'].nextUsageId, 'second');
  assert.equal(calls.shared.nextUsageId, 'second');
  for (const id of ['other-turn', 'missing-turn', 'last', 'no-time']) {
    assert.equal(Object.hasOwn(calls[id], 'nextUsageId'), false);
  }
  assert.equal(s.totals.total_tokens, 660);
});

test('aborted turns retain their end event and reported duration separately from completion', () => {
  const s = parse([
    record('event_msg', { type: 'task_started', turn_id: 't1' }, 1),
    record('event_msg', { type: 'turn_aborted', turn_id: 't1', reason: 'interrupted', duration_ms: 1825 }, 3),
    record('event_msg', { type: 'task_started', turn_id: 't2' }, 4),
    record('event_msg', { type: 'task_complete', turn_id: 't2' }, 5),
  ]);
  assert.deepEqual(s.turns[0], {
    id: 't1', startedAt: '2026-10-23T08:00:01.000Z', status: 'aborted',
    abortedAt: '2026-10-23T08:00:03.000Z', durationMs: 1825,
  });
  assert.equal(s.turns[1].status, 'completed');
  assert.equal(s.turns[1].durationMs, undefined);
});

const finalAnswer = (fields = {}, item = {}) => record('event_msg', {
  type: 'item_completed', turn_id: 't1', thread_id: ROOT_ID,
  started_at_ms: Date.parse(timeAt(3)), completed_at_ms: Date.parse(timeAt(6)),
  content_token_count: 100, ...fields,
  item: { type: 'AgentMessage', id: 'answer-1', phase: 'final_answer', ...item },
}, 6);
const completed = (fields = {}) => record('event_msg', {
  type: 'task_complete', turn_id: 't1', duration_ms: 6000, time_to_first_token_ms: 750, ...fields,
}, 7);
function noRate(turn) {
  for (const key of ['finalAnswerTokens', 'finalAnswerDurationMs', 'finalAnswerTokensPerSecond']) {
    assert.equal(Object.hasOwn(turn, key), false, key);
  }
}

test('response timing uses reported TTFT and the final message measurement only', () => {
  const s = parse([
    record('event_msg', { type: 'task_started', turn_id: 't1' }, 1),
    finalAnswer({ content_token_count: 9 }, { id: 'progress', phase: 'commentary' }),
    finalAnswer({ content_token_count: undefined }),
    finalAnswer({}, { text: 'do not copy message text to timing fields' }),
    completed(),
    finalAnswer(),
    finalAnswer({ content_token_count: undefined }, { id: 'unmeasured' }),
    finalAnswer({ thread_id: 'another-thread', content_token_count: 22 }),
    completed({ thread_id: 'another-thread', time_to_first_token_ms: 10 }),
  ]);
  assert.deepEqual(s.turns, [{
    id: 't1', startedAt: timeAt(1), completedAt: timeAt(7), status: 'completed', durationMs: 6000,
    timeToFirstTokenMs: 750, finalAnswerTokens: 100, finalAnswerDurationMs: 3000, finalAnswerTokensPerSecond: 100 / 3,
  }]);
  assert.deepEqual(s.calls, []);
  assert.deepEqual(s.messages, []);
  assert.deepEqual(s.usage, []);
});

test('timing tolerates missing thread IDs and keeps zero TTFT and fractional rates', () => {
  const [one, two] = parse([
    completed({ type: 'task_completed', duration_ms: undefined, time_to_first_token_ms: 0 }),
    completed({ turn_id: 't2', time_to_first_token_ms: 6000 }),
    finalAnswer({ thread_id: undefined, content_token_count: 1 }),
  ]).turns;
  assert.equal(one.timeToFirstTokenMs, 0);
  assert.equal(one.finalAnswerTokensPerSecond, 1 / 3);
  assert.equal(one.durationMs, undefined);
  assert.equal(two.timeToFirstTokenMs, 6000);
  noRate(two);
});

test('missing, impossible or conflicting TTFT is omitted independently of answer timing', () => {
  for (const ttft of [undefined, null, -1, '250', 6001, Number.MAX_VALUE]) {
    const [turn] = parse([finalAnswer(), completed({ time_to_first_token_ms: ttft })]).turns;
    assert.equal(Object.hasOwn(turn, 'timeToFirstTokenMs'), false);
    assert.equal(turn.finalAnswerDurationMs, 3000);
  }
  const [turn] = parse([completed(), completed({ time_to_first_token_ms: 100 }), completed()]).turns;
  assert.equal(Object.hasOwn(turn, 'timeToFirstTokenMs'), false);
});

test('answer speed requires a unique measured final message for this thread and turn', () => {
  const start = record('event_msg', { type: 'task_started', turn_id: 't1' }, 1);
  for (const invalid of [
    finalAnswer({ turn_id: undefined }), finalAnswer({ turn_id: 'other' }), finalAnswer({ thread_id: 'other' }),
    finalAnswer({}, { id: undefined }), finalAnswer({}, { phase: 'commentary' }), finalAnswer({}, { phase: undefined }),
    finalAnswer({ started_at_ms: undefined }), finalAnswer({ started_at_ms: -1 }), finalAnswer({ completed_at_ms: undefined }),
    finalAnswer({ completed_at_ms: Date.parse(timeAt(2)) }), finalAnswer({ completed_at_ms: Date.parse(timeAt(3)) }),
    finalAnswer({ completed_at_ms: Date.parse(timeAt(10)) }), finalAnswer({ completed_at_ms: Number.MAX_VALUE }),
    ...[undefined, 0, -5, 1.5, '10', Number.MAX_SAFE_INTEGER + 1].map(content_token_count => finalAnswer({ content_token_count })),
  ]) {
    const [turn] = parse([start, invalid, completed()]).turns;
    noRate(turn);
    assert.equal(turn.timeToFirstTokenMs, 750);
  }
  for (const conflict of [finalAnswer({}, { id: 'second' }), finalAnswer({ content_token_count: 101 }), finalAnswer({ started_at_ms: Date.parse(timeAt(4)) })]) {
    noRate(parse([finalAnswer(), conflict, finalAnswer(), completed()]).turns[0]);
  }
});

test('running and interrupted turns never expose response speed', () => {
  const start = record('event_msg', { type: 'task_started', turn_id: 't1' }, 1);
  for (const records of [[start, finalAnswer()], [start, finalAnswer(), completed({ type: 'turn_aborted' })]]) {
    const [turn] = parse(records).turns;
    noRate(turn);
    assert.equal(Object.hasOwn(turn, 'timeToFirstTokenMs'), false);
  }
  const fixture = parse(modernRecords());
  for (const turn of fixture.turns) {
    noRate(turn);
    assert.equal(Object.hasOwn(turn, 'timeToFirstTokenMs'), false);
  }
});
