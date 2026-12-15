import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

export const USAGE_FIELDS = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'output_tokens', 'reasoning_output_tokens', 'total_tokens'];
const MAX_TEXT = 80_000;
const numeric = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const stringOf = v => typeof v === 'string' && v.length ? v : undefined;
export const validTime = v => typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : undefined;
const millisTime = v => numeric(v) ? new Date(v).toISOString() : undefined;
const characterCount = text => { let n = 0; for (const _ of text) n++; return n; };
export const clean = value => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));

export function usageOf(value) {
  if (!object(value)) return undefined;
  const usage = Object.fromEntries(USAGE_FIELDS.filter(k => numeric(value[k])).map(k => [k, value[k]]));
  return Object.keys(usage).length ? usage : undefined;
}

export function sumUsage(values) {
  const rows = values.filter(value => USAGE_FIELDS.some(key => numeric(value?.[key])));
  const result = {};
  // An aggregate field with incomplete coverage is unknown, rather than zero.
  for (const key of USAGE_FIELDS) if (rows.length && rows.every(value => numeric(value[key]))) result[key] = rows.reduce((n, value) => n + value[key], 0);
  return result;
}

export function textOf(value) {
  if (typeof value === 'string') return value;
  if (!value) return '';
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join('\n');
  if (object(value)) {
    // Deliberately exclude encrypted reasoning, images and binary data.
    if (typeof value.text === 'string') return value.text;
    if (value.content !== undefined) return textOf(value.content);
    if (value.summary !== undefined) return textOf(value.summary);
  }
  return '';
}

function printable(value) {
  if (value === undefined || value === null) return undefined;
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

function outputStatus(value) {
  let parsed = value;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value); } catch { /* Tool outputs can be plain text. */ }
    const match = value.match(/(?:Process exited with code|Process exit code:)\s*(-?\d+)/);
    if (match) return { status: Number(match[1]) === 0 ? 'success' : 'error', exitCode: Number(match[1]) };
  }
  if (object(parsed) && typeof parsed.isError === 'boolean') return { status: parsed.isError ? 'error' : 'success' };
  if (object(parsed) && Number.isInteger(parsed.exit_code)) return { status: parsed.exit_code === 0 ? 'success' : 'error', exitCode: parsed.exit_code };
  return { status: 'returned' };
}

function statusOf(status) {
  return ({ completed: 'success', success: 'success', succeeded: 'success', failed: 'error', error: 'error', errored: 'error', in_progress: 'running', running: 'running', cancelled: 'cancelled', canceled: 'cancelled' })[status];
}

function categoryOf(name, item) {
  if (item?.type === 'McpToolCall' || /^mcp__/.test(name)) return 'mcp';
  if (item?.type === 'CommandExecution' || /^(?:exec_command|shell_command|shell|bash|read_file)$/.test(name)) return 'command';
  if (item?.type === 'FileChange' || name === 'apply_patch') return 'edit';
  if (item?.type === 'WebSearch' || /^(?:web[._]search|WebSearch)$/.test(name)) return 'search';
  if (item?.type === 'CollabAgentToolCall' || /^(?:exec|wait|spawn_agent|send_message|wait_agent|close_agent|resume_agent|list_agents|interrupt_agent|followup_task)$/.test(name)) return 'orchestration';
  return 'other';
}

// Record only concrete skill paths. Installed skill lists and mentions in arbitrary
// text (including exec scripts or tool results) are not evidence of a read.
function skillFromPath(path) {
  if (typeof path !== 'string' || /[*?`{}\[\]\n\r]|^-|:\/\//.test(path)) return;
  const normalized = path.replaceAll('\\', '/');
  return normalized.match(/(?:^|\/)skills\/(?:\.system\/)?([\p{L}\p{N}][\p{L}\p{N}_.-]{0,95})\/SKILL\.md$/u)?.[1];
}

// A deliberately small shell subset. The sticky matcher stops at unsupported
// shell syntax rather than looking ahead for words inside scripts or strings.
// Return true only when the whole input is a single simple command.
function inspectShell(source, inspect) {
  if (source.length > 16_384 || /\$\(|`|<<|\\[;'"]/.test(source)) return;
  const token = /[ \t\r]*(?:('([^'\n]*)'|"([^"\n]*)"|[^\s'"|&;<>]+)(?=[\s|&;<>]|$)|(&&|[;\n]|\|(?!\|)))/y;
  let words = [], single = true;
  source = source.trim();
  while (token.lastIndex < source.length) {
    const match = token.exec(source);
    if (!match) return;
    const [, word, singleQuoted, doubleQuoted, separator] = match;
    if (separator) {
      single = false;
      if (words.length) inspect(words);
      words = [];
      if (separator === '|') return;
    } else {
      if (word.startsWith('#')) { single = false; break; }
      words.push(singleQuoted ?? doubleQuoted ?? word);
    }
  }
  if (words.length) inspect(words);
  return single && words.length > 0;
}

function commandInfo(command, parsed) {
  const skills = new Set();
  const add = path => { const skill = skillFromPath(path); if (skill) skills.add(skill); };
  if (Array.isArray(parsed)) for (const cmd of parsed) if (cmd?.type === 'read') add(cmd.path);
  let preview, single = false, singleRead;
  function inspect(argv) {
    const [program, ...args] = argv;
    const name = program?.split(/[\\/]/).at(-1)?.toLowerCase();
    // Never expose command lines, source, arbitrary filenames or query strings.
    if (!preview && /^(?:cat|head|tail|bat|less|more|sed|get-content|git|ls|pwd|rg|grep|find|node|python3?|npm|pnpm|yarn|go|cargo|curl|jq|wc)$/.test(name)) {
      preview = name;
      if (name === 'git' && /^(?:diff|log|show|status|branch|add|commit)$/.test(args[0])) preview = 'git ' + args[0];
      if (/^(?:npm|pnpm|yarn)$/.test(name) && /^(?:test|install|ci|run)$/.test(args[0])) preview = name + ' ' + args[0];
    }
    if (name === 'sed' && args[0] === '-n' && /^\d+(?:,(?:\d+|\$))?p$/.test(args[1])) {
      args.slice(2).forEach(add);
      if (args.length === 3) singleRead = skillFromPath(args[2]);
    }
    if (/^(?:cat|head|tail|bat|less|more|get-content)$/.test(name)) {
      args.forEach(add);
      if (args.length === 1 || (args.length === 2 && args[0] === '--')) singleRead = skillFromPath(args.at(-1));
      if (/^(?:head|tail)$/.test(name) && args.length === 3 && args[0] === '-n' && /^\d+$/.test(args[1])) singleRead = skillFromPath(args[2]);
    }
  }
  if (Array.isArray(command) && command.every(arg => typeof arg === 'string')) {
    if (/^(?:bash|zsh|sh|fish|pwsh|powershell)(?:\.exe)?$/i.test(command[0]?.split(/[\\/]/).at(-1)) && /^-(?:[il]*c|command)$/i.test(command[1])) {
      if (typeof command[2] === 'string') single = inspectShell(command[2], inspect) && command.length === 3;
    } else { inspect(command); single = true; }
  }
  if (typeof command === 'string') single = inspectShell(command, inspect);
  const dedicatedSkillRead = Boolean(single && singleRead && skills.size === 1 &&
    (!parsed?.length || (parsed.length === 1 && parsed[0]?.type === 'read' && skillFromPath(parsed[0].path) === singleRead)));
  return clean({ preview, skills: skills.size ? [...skills] : undefined, dedicatedSkillRead });
}

function callInfo(tool, input, item) {
  const name = typeof tool === 'string' ? tool.replace(/^(?:functions|collaboration)\./, '') : '';
  const category = categoryOf(name, item);
  if (category === 'command' || category === 'search') {
    if (typeof input === 'string' && /^\s*[\[{]/.test(input)) {
      try { input = JSON.parse(input); } catch { return { category }; }
    }
  }
  if (category === 'command') {
    if (name === 'read_file') {
      const skill = skillFromPath(input?.path ?? input?.file_path);
      const dedicatedSkillRead = Boolean(skill && !input.paths && !input.files && !input.file_paths && !(input.path && input.file_path));
      return clean({ category, preview: '读取文件', skills: skill ? [skill] : undefined, dedicatedSkillRead });
    }
    return { category, ...commandInfo(input?.cmd ?? input?.command ?? input, item?.parsed_cmd) };
  }
  // Only project known operation labels, never raw MCP parameters or URLs.
  let preview;
  if (category === 'search') {
    const action = input?.type;
    if (action === 'openPage' || action === 'open_page') preview = '打开网页';
    if (action === 'findInPage' || action === 'find_in_page') preview = '页内查找';
    if (action === 'search' || !action && input?.query) preview = '网页搜索';
  } else if (category === 'mcp') {
    if (/(?:^|[./_])fetch_file$/.test(name)) preview = '读取文件';
    if (/(?:^|[./_])search$/.test(name)) preview = '搜索';
    if (/(?:^|[./_])search_repositories$/.test(name)) preview = '搜索仓库';
    if (/(?:^|[./_])context_panel$/.test(name)) preview = '打开会话面板';
  }
  return clean({ category, preview });
}

// Walk the time-sorted usage rows backwards once. This records chronology only.
// A request may follow multiple reads, and none owns its token usage.
function linkSkillReads(calls, usage) {
  const end = call => call.completedAt ?? call.recordedAt;
  const reads = calls.filter(c => c.skills && stringOf(c.turnId) && end(c))
    .sort((a, b) => end(b).localeCompare(end(a)));
  const nextByTurn = new Map();
  let i = usage.length;
  for (const call of reads) {
    while (i && usage[i - 1].timestamp > end(call)) {
      const row = usage[--i];
      if (row.turnId) nextByTurn.set(row.turnId, row.id);
    }
    const id = nextByTurn.get(call.turnId);
    if (id) call.nextUsageId = id;
  }
}

export class RolloutParser {
  constructor({ fallbackId, archived = false, maxMessages = 20_000 } = {}) {
    this.session = { id: fallbackId, archived, messages: [], calls: [], events: [], usage: [], turns: [], files: [], composition: [] };
    this.maxMessages = maxMessages;
    this.line = 0;
    this.malformedLines = 0;
    this.ignoredRecords = 0;
    this.turnId = undefined;
    this.model = undefined;
    this.calls = new Map();
    this.turns = new Map();
    this.firstTokenTimes = new Map();
    this.finalAnswers = new Map();
    this.modernUsage = new Map();
    this.legacyUsage = new Map();
    this.modernSnapshots = new Map();
    this.legacySnapshots = new Map();
    this.categories = new Map();
    this.instructions = new Map();
    this.seenMessages = new Set();
    this.fallbackMessages = [];
    this.seenCompletions = new Set();
  }

  addMessage(kind, text, extra = {}) {
    if (typeof text !== 'string' || text.length === 0) return;
    const id = extra.id ?? `line-${this.line}`;
    if (this.seenMessages.has(id)) return;
    this.seenMessages.add(id);
    const characters = characterCount(text);
    const category = this.categories.get(kind) ?? { category: kind, characters: 0, count: 0 };
    category.characters += characters;
    category.count++;
    this.categories.set(kind, category);
    if (this.session.messages.length < this.maxMessages) {
      this.session.messages.push(clean({ id, kind, text: text.slice(0, MAX_TEXT), characters, truncated: text.length > MAX_TEXT ? true : undefined, timestamp: this.timestamp, turnId: this.turnId, ...extra }));
    } else this.session.messagesTruncated = true;
  }

  getCall(id, values = {}) {
    if (!id) id = `call-line-${this.line}`;
    const call = this.calls.get(id) ?? { id };
    for (const [key, value] of Object.entries(values)) if (value !== undefined) call[key] = value;
    this.calls.set(id, call);
    return call;
  }

  setInstruction(id, text) {
    if (typeof text === 'string' && text.trim()) this.instructions.set(id, { id, text, timestamp: this.timestamp });
  }

  push(line) {
    this.line++;
    if (!line.trim()) return;
    let record;
    try { record = JSON.parse(line); } catch { this.malformedLines++; return; }
    if (!object(record) || !object(record.payload)) { this.ignoredRecords++; return; }
    this.accept(record);
  }

  accept(record) {
    const p = record.payload;
    const s = this.session;
    this.timestamp = validTime(record.timestamp);
    if (this.timestamp && (!s.updatedAt || this.timestamp > s.updatedAt)) s.updatedAt = this.timestamp;

    if (record.type === 'session_meta') {
      Object.assign(s, clean({
        id: stringOf(p.id) ?? stringOf(p.session_id) ?? s.id, cwd: stringOf(p.cwd),
        createdAt: validTime(p.timestamp) ?? this.timestamp,
        originator: stringOf(p.originator), cliVersion: stringOf(p.cli_version),
        parentId: stringOf(p.parent_thread_id) ?? stringOf(p.source?.subagent?.thread_spawn?.parent_thread_id),
        forkedFromId: stringOf(p.forked_from_id),
        agentNickname: stringOf(p.agent_nickname) ?? stringOf(p.source?.subagent?.thread_spawn?.agent_nickname),
        agentRole: stringOf(p.agent_role) ?? stringOf(p.source?.subagent?.thread_spawn?.agent_role),
      }));
      this.setInstruction('base-instructions', typeof p.base_instructions === 'string' ? p.base_instructions : p.base_instructions?.text);
      this.setInstruction('instructions', typeof p.instructions === 'string' ? p.instructions : p.instructions?.text);
      return;
    }

    if (record.type === 'turn_context') {
      this.turnId = p.turn_id ?? this.turnId;
      if (stringOf(p.cwd)) s.cwd = p.cwd;
      if (typeof p.model === 'string' && p.model) {
        if (this.model && this.model !== p.model) s.events.push(clean({ type: 'model_switch', timestamp: this.timestamp, turnId: this.turnId, from: this.model, to: p.model }));
        this.model = p.model; s.model = p.model;
      }
      this.setInstruction('developer-instructions', p.developer_instructions);
      this.setInstruction('user-instructions', p.user_instructions);
      return;
    }

    if (record.type === 'world_state') {
      const state = p.state;
      if (object(state)) {
        if (p.full) for (const key of this.instructions.keys()) if (key.startsWith('world:')) this.instructions.delete(key);
        const visit = (v, path, depth = 0) => {
          if (typeof v === 'string') this.setInstruction(`world:${path}`, v);
          else if (depth < 6 && object(v)) for (const [k, child] of Object.entries(v)) visit(child, `${path}.${k}`, depth + 1);
          else if (depth < 6 && Array.isArray(v)) v.forEach((child, i) => visit(child, `${path}.${i}`, depth + 1));
        };
        for (const key of ['agents_md', 'managed_developer_instructions', 'host_skills', 'skills', 'tools', 'permissions', 'collaboration_mode', 'context_window_guidance', 'multi_agent_usage_hint']) {
          if (key in state) {
            for (const id of this.instructions.keys()) if (id === `world:${key}` || id.startsWith(`world:${key}.`)) this.instructions.delete(id);
            visit(state[key], key);
          }
        }
      }
      return;
    }

    if (record.type === 'token_usage_record') {
      if (p.thread_id && s.id && p.thread_id !== s.id) return;
      const usage = usageOf(p.usage);
      const total = usageOf(p.thread_token_usage);
      if (total) { this.modernTotal = total; this.latestTotal = total; }
      if (usage) {
        const id = p.response_id ?? `usage-line-${this.line}`;
        this.modernUsage.set(id, clean({ id, timestamp: this.timestamp, turnId: p.turn_id ?? this.turnId, model: this.model, ...usage }));
        if (total) this.modernSnapshots.set(id, total);
      }
      return;
    }

    if (record.type === 'response_item') {
      const id = p.id ?? p.call_id ?? `line-${this.line}`;
      if (p.type === 'message') {
        const role = p.role;
        const kind = ['system', 'developer'].includes(role) ? 'instructions' : role;
        if (['instructions', 'user', 'assistant'].includes(kind)) {
          const text = textOf(p.content);
          this.addMessage(kind, text, { id });
          if (role === 'user' && !s.title && !/^\s*<(?:environment_context|external_codex|permissions)/.test(text)) s.title = text.replace(/\s+/g, ' ').trim().slice(0, 100);
        }
      } else if (p.type === 'reasoning') {
        this.addMessage('reasoning', textOf(p.summary), { id });
      } else if (['function_call', 'custom_tool_call', 'web_search_call'].includes(p.type)) {
        const callId = p.call_id ?? id;
        const name = p.name ?? (p.type === 'web_search_call' ? 'web_search' : undefined);
        const args = printable(p.arguments ?? p.input ?? p.action);
        const existing = this.calls.get(callId);
        const info = existing?.recordedAt ? {} : callInfo(name, p.arguments ?? p.input ?? p.action);
        this.getCall(callId, { ...info, name, arguments: args, startedAt: existing?.timingSource === 'execution' ? existing.startedAt : this.timestamp, turnId: p.turn_id ?? existing?.turnId ?? this.turnId, parentCallId: p.parent_call_id, origin: 'response' });
        this.addMessage('tool_call', args, { id: `call:${callId}`, callId, toolName: name });
      } else if (['function_call_output', 'custom_tool_call_output'].includes(p.type)) {
        const callId = p.call_id ?? id;
        const output = p.output ?? undefined;
        const existing = this.calls.get(callId);
        const result = outputStatus(p.output);
        if (existing?.recordedAt && existing.status && result.status === 'returned') result.status = existing.status;
        if (existing?.timingSource === 'execution') {
          if (existing.status) result.status = existing.status;
          this.getCall(callId, { output, completedAt: existing.completedAt, ...result });
        } else this.getCall(callId, { output, completedAt: this.timestamp, ...result });
        this.addMessage('tool_result', printable(output), { id: `output:${callId}`, callId });
      }
      return;
    }

    if (record.type === 'compacted') {
      s.events.push(clean({ type: 'compaction', timestamp: this.timestamp, turnId: this.turnId, message: textOf(p.message) || undefined }));
      this.addMessage('summary', textOf(p.message), { id: `compaction-${this.line}` });
      return;
    }

    if (record.type !== 'event_msg') return;
    if (p.type === 'task_started') {
      if (p.thread_id != null && p.thread_id !== s.id) return;
      this.turnId = p.turn_id ?? this.turnId;
      if (this.turnId) this.turns.set(this.turnId, clean({ id: this.turnId, startedAt: validTime(p.started_at) ?? this.timestamp }));
      if (numeric(p.model_context_window) && p.model_context_window > 0) s.contextWindow = p.model_context_window;
    } else if (p.type === 'task_complete' || p.type === 'task_completed' || p.type === 'turn_aborted') {
      if (p.thread_id != null && p.thread_id !== s.id) return;
      const id = p.turn_id ?? this.turnId;
      if (id) {
        const turn = this.turns.get(id) ?? { id };
        const aborted = p.type === 'turn_aborted';
        Object.assign(turn, clean({
          startedAt: validTime(p.started_at) ?? turn.startedAt,
          status: aborted ? 'aborted' : 'completed',
          [aborted ? 'abortedAt' : 'completedAt']: validTime(p.completed_at) ?? this.timestamp,
          durationMs: numeric(p.duration_ms) ? p.duration_ms : undefined,
        }));
        this.turns.set(id, turn);
        const ttft = p.time_to_first_token_ms;
        if (!aborted && numeric(ttft) && ttft <= Number.MAX_SAFE_INTEGER) {
          const previous = this.firstTokenTimes.get(id);
          this.firstTokenTimes.set(id, previous === undefined || previous === ttft ? ttft : null);
        }
      }
    } else if (p.type === 'token_count' && object(p.info)) {
      const total = usageOf(p.info.total_token_usage);
      const last = usageOf(p.info.last_token_usage);
      if (total) {
        this.legacyTotal = total;
        this.latestTotal = this.sameSnapshot(total, this.modernTotal) ? this.modernTotal : total;
      }
      if (last) {
        const key = total ? JSON.stringify(total) : `line-${this.line}`;
        if (!this.legacyUsage.has(key)) {
          this.legacyUsage.set(key, clean({ id: `usage-${this.line}`, timestamp: this.timestamp, turnId: p.turn_id ?? this.turnId, model: this.model, ...last }));
          if (total) this.legacySnapshots.set(key, total);
        }
      }
      if (numeric(p.info.model_context_window) && p.info.model_context_window > 0) s.contextWindow = p.info.model_context_window;
    } else if (p.type === 'context_compacted') {
      // Some releases emit this instead of a compacted rollout item.
      s.events.push(clean({ type: 'compaction', timestamp: this.timestamp, turnId: this.turnId, message: textOf(p.message) || undefined }));
    } else if (p.type === 'item_completed' && object(p.item)) {
      this.completedItem(p);
    } else if (p.type === 'user_message' || p.type === 'agent_message') {
      this.fallbackMessages.push({ kind: p.type === 'user_message' ? 'user' : 'assistant', text: textOf(p.message), timestamp: this.timestamp, turnId: this.turnId, id: `event-${this.line}` });
    }
  }

  recordFinalAnswer(event) {
    const { item, turn_id: turnId, thread_id: threadId, started_at_ms: start, completed_at_ms: end, content_token_count: tokens } = event;
    if (item.phase !== 'final_answer' || !stringOf(item.id) || !stringOf(turnId)) return;
    if (threadId != null && threadId !== this.session.id) return;
    if (!Number.isSafeInteger(tokens) || tokens <= 0) return;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > 8.64e15) return;

    // Some logs repeat a message without its measurements. Keep one complete
    // observation, and suppress the rate if valid observations disagree.
    const previous = this.finalAnswers.get(turnId);
    if (previous === undefined) this.finalAnswers.set(turnId, { id: item.id, start, end, tokens });
    else if (previous && (previous.id !== item.id || previous.start !== start || previous.end !== end || previous.tokens !== tokens)) {
      this.finalAnswers.set(turnId, null);
    }
  }

  completedItem(event) {
    const item = event.item;
    if (item.type === 'AgentMessage') return this.recordFinalAnswer(event);
    if (this.seenCompletions.has(item.id)) return;
    if (item.id) this.seenCompletions.add(item.id);
    const supported = ['CommandExecution', 'McpToolCall', 'FileChange', 'WebSearch', 'CollabAgentToolCall'];
    if (item.type === 'Extension' && ['WebSearch', 'web.search', 'web_search'].includes(item.kind)) supported.push('Extension');
    if (!supported.includes(item.type)) return;
    const id = item.call_id ?? item.id ?? `execution-${this.line}`;
    const duration = item.duration;
    const durationMs = numeric(item.duration_ms) ? item.duration_ms : numeric(duration?.secs) && numeric(duration?.nanos) ? duration.secs * 1000 + duration.nanos / 1e6 : undefined;
    const startedAt = millisTime(event.started_at_ms);
    const completedAt = millisTime(event.completed_at_ms);
    const existing = this.calls.get(id);
    const name = item.type === 'McpToolCall' ? `${item.server}/${item.tool}` : item.type === 'CommandExecution' ? 'exec_command' : item.type === 'FileChange' ? 'apply_patch' : item.type === 'CollabAgentToolCall' ? item.tool : item.kind ?? 'web_search';
    const input = item.arguments ?? item.command ?? item.changes ?? item.action;
    const values = {
      name, arguments: printable(input), recordedAt: this.timestamp,
      ...callInfo(name, input, item),
      output: item.result ?? item.aggregated_output ?? item.stdout ?? item.results ?? undefined,
      status: statusOf(item.status) ?? (Array.isArray(item.results) ? 'returned' : undefined), startedAt, completedAt, durationMs,
      durationSource: durationMs !== undefined ? 'execution' : undefined,
      timingSource: startedAt || completedAt ? 'execution' : undefined,
      turnId: event.turn_id ?? item.turn_id ?? existing?.turnId ?? this.turnId,
      parentCallId: item.parent_call_id ?? event.parent_call_id,
      origin: existing?.origin ?? 'execution',
      exitCode: Number.isInteger(item.exit_code) ? item.exit_code : undefined,
    };
    if (Number.isInteger(item.exit_code)) values.status = item.exit_code === 0 ? 'success' : 'error';
    if (typeof item.result?.isError === 'boolean') values.status = item.result.isError ? 'error' : 'success';
    this.getCall(id, values);
    if (item.type === 'FileChange' && object(item.changes)) {
      const timestamp = completedAt ?? startedAt ?? values.recordedAt;
      for (const [path, change] of Object.entries(item.changes)) this.session.files.push(clean({ path, operation: change?.type, callId: id, timestamp, status: values.status }));
    }
    if (item.type === 'CommandExecution' && Array.isArray(item.parsed_cmd)) {
      const timestamp = startedAt ?? completedAt ?? values.recordedAt;
      for (const cmd of item.parsed_cmd) if (typeof cmd?.path === 'string') this.session.files.push(clean({ path: cmd.path, operation: cmd.type, callId: id, timestamp }));
    }
  }

  sameSnapshot(a, b) {
    if (!a || !b) return false;
    const common = ['input_tokens', 'output_tokens', 'total_tokens'].filter(key => a[key] !== undefined && b[key] !== undefined);
    return common.length > 0 && common.every(key => a[key] === b[key]);
  }

  finish() {
    const s = this.session;
    for (const value of this.instructions.values()) this.addMessage('instructions', value.text, { id: value.id, timestamp: value.timestamp, turnId: undefined });
    const recordedKinds = new Set(s.messages.map(m => m.kind));
    for (const message of this.fallbackMessages) if (!recordedKinds.has(message.kind)) this.addMessage(message.kind, message.text, message);
    s.messages.sort((a, b) => (a.timestamp ?? '').localeCompare(b.timestamp ?? ''));
    s.usage = [...this.modernUsage.values()];
    const signature = value => ['input_tokens', 'output_tokens', 'total_tokens'].every(k => value?.[k] !== undefined) ? `${value.input_tokens}/${value.output_tokens}/${value.total_tokens}` : undefined;
    const snapshots = [...this.modernSnapshots.values()];
    const exactSnapshots = new Set(snapshots.map(signature).filter(Boolean));
    const partialSnapshots = snapshots.filter(value => !signature(value));
    const modernValues = [...this.modernUsage.values()];
    for (const [key, value] of this.legacyUsage) {
      const snapshot = this.legacySnapshots.get(key);
      const exact = signature(snapshot);
      const duplicated = snapshot
        ? exact ? exactSnapshots.has(exact) || partialSnapshots.some(modern => this.sameSnapshot(snapshot, modern)) : snapshots.some(modern => this.sameSnapshot(snapshot, modern))
        : modernValues.some(modern => value.timestamp && value.timestamp === modern.timestamp && this.sameSnapshot(value, modern));
      if (!duplicated) s.usage.push(value);
    }
    s.usage.sort((a, b) => (a.timestamp ?? '').localeCompare(b.timestamp ?? ''));
    const totals = this.latestTotal ?? (s.usage.length ? sumUsage(s.usage) : undefined);
    if (totals) s.totals = totals;
    const last = s.usage.at(-1);
    if (last?.input_tokens !== undefined) s.lastInputTokens = last.input_tokens;
    // A rollout line timestamp can order events but cannot establish a duration.
    const callTime = call => call.startedAt ?? call.completedAt ?? call.recordedAt ?? '';
    s.calls = [...this.calls.values()].map(call => {
      call.category ??= 'other';
      if (call.skills && !['success', 'returned'].includes(call.status)) delete call.skills;
      if (!call.dedicatedSkillRead || call.skills?.length !== 1) delete call.dedicatedSkillRead;
      // Measure the actual text before truncation, excluding stringified objects.
      if (call.skills && stringOf(call.output)) call.outputCharacters = characterCount(call.output);
      if (call.output !== undefined) call.output = printable(call.output);
      if (call.durationMs === undefined && call.startedAt && call.completedAt) {
        const ms = Date.parse(call.completedAt) - Date.parse(call.startedAt);
        if (ms >= 0) { call.durationMs = ms; call.durationSource = 'record_interval'; }
      }
      for (const key of ['arguments', 'output']) if (typeof call[key] === 'string' && call[key].length > MAX_TEXT) { call[key] = call[key].slice(0, MAX_TEXT); call[`${key}Truncated`] = true; }
      return call;
    }).sort((a, b) => callTime(a).localeCompare(callTime(b)));
    linkSkillReads(s.calls, s.usage);
    s.files.sort((a, b) => (a.timestamp ?? '').localeCompare(b.timestamp ?? ''));
    s.turns = [...this.turns.values()];
    for (const turn of s.turns) {
      if (turn.status !== 'completed' || turn.abortedAt) continue;
      const limit = turn.durationMs ?? Infinity;
      const ttft = this.firstTokenTimes.get(turn.id);
      if (numeric(ttft) && ttft <= limit) turn.timeToFirstTokenMs = ttft;
      const answer = this.finalAnswers.get(turn.id);
      if (answer && answer.end - answer.start <= limit) {
        turn.finalAnswerTokens = answer.tokens;
        turn.finalAnswerDurationMs = answer.end - answer.start;
        turn.finalAnswerTokensPerSecond = answer.tokens * 1000 / turn.finalAnswerDurationMs;
      }
    }
    s.composition = [...this.categories.values()];
    if (!s.title) s.title = s.agentNickname ?? s.id;
    s.diagnostics = { malformedLines: this.malformedLines, ignoredRecords: this.ignoredRecords, lines: this.line };
    return s;
  }
}

export function parseRolloutText(text, options) {
  const parser = new RolloutParser(options);
  for (const line of text.split(/\r?\n/)) parser.push(line);
  return parser.finish();
}

export async function parseRolloutFile(file, options) {
  const parser = new RolloutParser(options);
  const stream = createReadStream(file, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try { for await (const line of lines) parser.push(line); }
  finally { lines.close(); stream.destroy(); }
  return parser.finish();
}
