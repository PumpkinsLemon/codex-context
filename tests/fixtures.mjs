import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const ROOT_ID = '00000000-0000-4000-8000-000000000001';
export const CHILD_ID = '00000000-0000-4000-8000-000000000002';
export const EMPTY_ID = '00000000-0000-4000-8000-000000000003';
export const OLD_ID = '00000000-0000-4000-8000-000000000004';
export const timeAt = second => `2026-10-23T08:00:${String(second).padStart(2, '0')}.000Z`;
export const record = (type, payload, second = 0) => ({ timestamp: timeAt(second), type, payload });
export const usage = (input, output = 10, cached = 0) => ({ input_tokens: input, output_tokens: output, cached_input_tokens: cached, total_tokens: input + output });
export const lines = records => records.map(r => typeof r === 'string' ? r : JSON.stringify(r)).join('\n') + '\n';

export function modernRecords(id = ROOT_ID) {
  return [
    record('session_meta', { id, timestamp: timeAt(0), cwd: '/workspace/atlas', base_instructions: { text: 'You are a coding agent.' } }),
    record('event_msg', { type: 'task_started', turn_id: 'turn-1', model_context_window: 100000 }, 1),
    record('turn_context', { turn_id: 'turn-1', model: 'recorded-model', cwd: '/workspace/atlas' }, 1),
    record('response_item', { type: 'message', id: 'message-1', role: 'user', content: [{ type: 'input_text', text: '检查构建失败的原因' }] }, 2),
    record('response_item', { type: 'custom_tool_call', id: 'item-a', call_id: 'call-a', name: 'functions.exec', input: 'await Promise.all([build(), inspect()]);' }, 3),
    record('response_item', { type: 'function_call', call_id: 'call-b', parent_call_id: 'call-a', name: 'build', arguments: '{"target":"app"}' }, 4),
    record('response_item', { type: 'function_call', call_id: 'call-c', name: 'inspect', arguments: '{"path":"src/main.js"}' }, 5),
    record('event_msg', { type: 'item_completed', turn_id: 'turn-1', started_at_ms: Date.parse(timeAt(4)), completed_at_ms: Date.parse(timeAt(7)), item: { type: 'CommandExecution', id: 'call-b', command: ['npm', 'run', 'build'], parsed_cmd: [{ type: 'read', path: 'src/main.js' }], status: 'failed', exit_code: 1, aggregated_output: 'Build failed: missing export', duration: { secs: 3, nanos: 0 } } }, 7),
    record('response_item', { type: 'function_call_output', call_id: 'call-c', output: { isError: false, content: [{ type: 'text', text: 'File found' }] } }, 8),
    record('response_item', { type: 'function_call_output', call_id: 'call-b', output: 'Process exited with code 1\nBuild failed: missing export' }, 9),
    record('response_item', { type: 'custom_tool_call_output', call_id: 'call-a', output: 'Finished 2 operations' }, 10),
    record('token_usage_record', { response_id: 'response-1', thread_id: id, turn_id: 'turn-1', usage: usage(1000, 100, 500), thread_token_usage: usage(1000, 100, 500) }, 11),
    record('event_msg', { type: 'token_count', info: { last_token_usage: usage(1000, 100, 500), total_token_usage: usage(1000, 100, 500), model_context_window: 100000 } }, 11),
    record('response_item', { type: 'message', id: 'answer-1', role: 'assistant', content: [{ type: 'output_text', text: '构建失败是因为缺少一个导出。' }] }, 12),
    record('event_msg', { type: 'task_complete', turn_id: 'turn-1', duration_ms: 12000, started_at: timeAt(1), completed_at: timeAt(13) }, 13),
    record('event_msg', { type: 'task_started', turn_id: 'turn-2' }, 14),
    record('turn_context', { turn_id: 'turn-2', model: 'recorded-model' }, 14),
    record('response_item', { type: 'function_call', call_id: 'call-d', name: 'read_file', arguments: '{"path":"src/index.js"}' }, 15),
    record('response_item', { type: 'function_call_output', call_id: 'call-d', output: 'export { main } from "./main.js";' }, 16),
    record('token_usage_record', { response_id: 'response-2', thread_id: id, turn_id: 'turn-2', usage: usage(1500, 150, 900), thread_token_usage: usage(2500, 250, 1400) }, 17),
    record('event_msg', { type: 'token_count', info: { last_token_usage: usage(1500, 150, 900), total_token_usage: usage(2500, 250, 1400), model_context_window: 100000 } }, 17),
    record('compacted', { message: '构建问题已定位。' }, 18),
    record('response_item', { type: 'reasoning', id: 'reasoning-1', summary: [], encrypted_content: 'not-readable-and-never-rendered' }, 19),
  ];
}

export async function createFixtureHome({ child = true, empty = true, archived = true } = {}) {
  const home = await mkdtemp(path.join(tmpdir(), 'codex-context-test-'));
  const directory = path.join(home, 'sessions', '2026', '10', '23');
  await mkdir(directory, { recursive: true });
  const filename = id => path.join(directory, `rollout-2026-10-23T08-00-00-${id}.jsonl`);
  await writeFile(filename(ROOT_ID), lines(modernRecords()));
  if (child) await writeFile(filename(CHILD_ID), lines([
    record('session_meta', { id: CHILD_ID, cwd: '/workspace/atlas', parent_thread_id: ROOT_ID, agent_nickname: 'Inspector', agent_role: 'reviewer' }),
    record('response_item', { type: 'message', role: 'user', content: [{ text: '检查导出' }] }, 2),
  ]));
  if (empty) await writeFile(filename(EMPTY_ID), lines([record('session_meta', { id: EMPTY_ID, cwd: '/workspace/notes' })]));
  if (archived) {
    await mkdir(path.join(home, 'archived_sessions'));
    await writeFile(path.join(home, 'archived_sessions', `rollout-archived-${OLD_ID}.jsonl`), lines([record('session_meta', { id: OLD_ID, cwd: '/workspace/old' })]));
  }
  await writeFile(path.join(home, 'session_index.jsonl'), lines([{ id: ROOT_ID, thread_name: '构建诊断' }, 'partial-broken-index']));
  return { home, filename, cleanup: () => rm(home, { recursive: true, force: true }) };
}
