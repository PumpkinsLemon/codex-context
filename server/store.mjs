import { readdir, realpath, stat, open } from 'node:fs/promises';
import { withTextTokens } from './text-tokens.mjs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseRolloutFile, USAGE_FIELDS, sumUsage, clean } from './parser.mjs';

const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const MAX_SESSIONS = 2000;
export class ContextError extends Error {
  constructor(message, code = 'INVALID_ARGUMENT') { super(message); this.code = code; }
}

function calendarDayIn(timezone) {
  // Reuse the same local YYYY-MM-DD formatter for the entire overview.
  let formatter;
  try { formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }); }
  catch { throw new ContextError('Invalid timezone.'); }
  return timestamp => {
    const ms = Date.parse(timestamp);
    return Number.isFinite(ms) ? formatter.format(ms) : undefined;
  };
}

export function dayKey(timestamp, timezone) {
  return calendarDayIn(timezone)(timestamp);
}

const isTool = call => call.category !== 'orchestration' && call.name !== 'untrusted_input';
const callTime = call => call.startedAt ?? call.completedAt ?? call.recordedAt;

// Each metric has its own coverage. Missing measurements must not become
// zeros, or drop a turn that has valid measurements for another metric.
export function responseSpeedOf(turns) {
  const completed = turns.filter(t => t.status === 'completed' && !t.abortedAt);
  const result = { completedTurns: completed.length };
  let measured = false;
  for (const field of ['timeToFirstTokenMs', 'finalAnswerTokensPerSecond', 'durationMs']) {
    const values = completed.map(t => t[field]).filter(Number.isFinite).sort((a, b) => a - b);
    const n = values.length;
    if (!n) continue;
    const mid = Math.floor(n / 2);
    const median = n % 2 ? values[mid] : values[mid - 1] / 2 + values[mid] / 2;
    result[field] = { count: n, median };
    // Nearest rank for latency. With fewer than ten samples P90 is just the maximum.
    if (field !== 'finalAnswerTokensPerSecond' && n >= 10) result[field].p90 = values[Math.ceil(n * 0.9) - 1];
    measured = true;
  }
  return measured ? result : undefined;
}

function activityOf(sessions, inRange) {
  let toolCount = 0, skillReads = 0;
  const names = new Set();
  for (const s of sessions) for (const call of s.calls) {
    if (!isTool(call) || (inRange && !inRange(callTime(call)))) continue;
    toolCount++;
    // The parser already deduplicates reads of the same skill within one call.
    if (call.skills) for (const name of call.skills) {
      names.add(name);
      skillReads++;
    }
  }
  return clean({ toolCount: toolCount || undefined, skillCount: names.size || undefined, skillReads: skillReads || undefined });
}

export function summaryOf(s) {
  return clean({
    id: s.id, title: s.title, cwd: s.cwd, archived: s.archived,
    createdAt: s.createdAt, updatedAt: s.updatedAt, model: s.model,
    parentId: s.parentId, forkedFromId: s.forkedFromId,
    agentNickname: s.agentNickname, agentRole: s.agentRole,
    totals: s.totals, lastInputTokens: s.lastInputTokens, contextWindow: s.contextWindow,
    messageCount: s.composition.reduce((n, c) => n + c.count, 0),
    callCount: s.calls.length, turnCount: s.turns.length || undefined,
    ...activityOf([s]),
    compactionCount: s.events.filter(e => e.type === 'compaction').length,
    composition: s.composition,
  });
}

export function callSummary(call) {
  const { arguments: args, output, ...rest } = withTextTokens(call);
  return clean({ ...rest, hasArguments: args !== undefined ? true : undefined, hasOutput: output !== undefined ? true : undefined });
}

export class SessionStore {
  constructor({ home = process.env.CONTEXT_CODEX_HOME || process.env.CODEX_HOME || path.join(homedir(), '.codex'), includeArchived = true, timezone = process.env.CONTEXT_TIME_ZONE || Intl.DateTimeFormat().resolvedOptions().timeZone, now = () => new Date() } = {}) {
    this.home = path.resolve(home);
    this.includeArchived = includeArchived;
    this.timezone = timezone;
    this.now = now;
    this.entries = [];
    this.cache = new Map();
    this.scanAt = 0;
  }

  async scan(force = false) {
    if (!force && Date.now() - this.scanAt < 2000) return;
    if (this.scanning) return this.scanning;
    this.scanning = this.scanFiles();
    try { await this.scanning; this.scanAt = Date.now(); }
    finally { this.scanning = undefined; }
  }

  async scanFiles() {
    const entries = [];
    let inaccessible = 0;
    const walk = async (directory, root, archived, depth = 0) => {
      if (depth > 6) return;
      let children;
      try { children = await readdir(directory, { withFileTypes: true }); }
      catch (e) { if (e.code !== 'ENOENT') inaccessible++; return; }
      for (const child of children) {
        const file = path.join(directory, child.name);
        if (child.isDirectory()) await walk(file, root, archived, depth + 1);
        else if (child.isFile() && /^rollout-.*\.jsonl$/.test(child.name)) {
          try {
            const resolved = await realpath(file);
            if (!resolved.startsWith(root + path.sep)) continue;
            const info = await stat(file);
            const fallbackId = child.name.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i)?.[1];
            entries.push({ file, archived, fallbackId, mtime: info.mtimeMs, size: info.size });
          } catch { inaccessible++; }
        }
      }
    };
    for (const [folder, archived] of [['sessions', false], ['archived_sessions', true]]) {
      if (archived && !this.includeArchived) continue;
      const directory = path.join(this.home, folder);
      // Do not follow a redirected sessions directory outside CODEX_HOME.
      try {
        const home = await realpath(this.home);
        const root = await realpath(directory);
        if (!root.startsWith(home + path.sep)) continue;
        await walk(directory, root, archived);
      } catch (e) { if (e.code !== 'ENOENT') inaccessible++; }
    }
    entries.sort((a, b) => b.mtime - a.mtime);
    this.entries = entries.slice(0, MAX_SESSIONS);
    this.scanDiagnostics = clean({ files: entries.length, inaccessible: inaccessible || undefined, limited: entries.length > MAX_SESSIONS ? MAX_SESSIONS : undefined });
    const present = new Set(this.entries.map(e => e.file));
    for (const file of this.cache.keys()) if (!present.has(file)) this.cache.delete(file);
    await this.readTitles();
  }

  async readTitles() {
    this.titles = new Map();
    // Index names only. Never open auth.json, configuration, databases, or arbitrary paths.
    const file = path.join(this.home, 'session_index.jsonl');
    let handle;
    try {
      const home = await realpath(this.home);
      if (!(await realpath(file)).startsWith(home + path.sep)) return;
      handle = await open(file, 'r');
      const info = await handle.stat();
      // Recent entries suffice; skip an incomplete first line in a tail read.
      const start = Math.max(0, info.size - 4 * 1024 * 1024);
      const buffer = Buffer.alloc(Math.min(info.size, 4 * 1024 * 1024));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
      const lines = buffer.subarray(0, bytesRead).toString('utf8').split('\n');
      if (start) lines.shift();
      for (const line of lines) {
        try {
          const row = JSON.parse(line);
          if (typeof row.id === 'string' && typeof row.thread_name === 'string' && row.thread_name.trim()) this.titles.set(row.id, row.thread_name);
        } catch { /* Concurrent append or an older index format. */ }
      }
    } catch { /* The index is optional. */ }
    finally { await handle?.close(); }
  }

  async read(entry) {
    const cached = this.cache.get(entry.file);
    if (cached?.mtime === entry.mtime && cached.size === entry.size) {
      const s = await cached.value;
      if (this.titles?.has(s.id)) s.title = this.titles.get(s.id);
      return s;
    }
    const value = parseRolloutFile(entry.file, entry).then(s => {
      if (this.titles?.has(s.id)) s.title = this.titles.get(s.id);
      return s;
    });
    this.cache.delete(entry.file);
    this.cache.set(entry.file, { mtime: entry.mtime, size: entry.size, value });
    while (this.cache.size > 64) this.cache.delete(this.cache.keys().next().value);
    try { return await value; }
    catch (error) { this.cache.delete(entry.file); throw error; }
  }

  async all() {
    await this.scan();
    const sessions = [];
    // Limit simultaneous file descriptors, and ignore files removed during a scan.
    for (let i = 0; i < this.entries.length; i += 8) {
      const results = await Promise.allSettled(this.entries.slice(i, i + 8).map(e => this.read(e)));
      for (const result of results) if (result.status === 'fulfilled' && ID.test(result.value.id ?? '')) sessions.push(result.value);
    }
    const unique = new Map();
    for (const s of sessions) if (!unique.has(s.id)) unique.set(s.id, s);
    return [...unique.values()];
  }

  async get(id) {
    if (typeof id !== 'string' || !ID.test(id)) throw new ContextError('Invalid session_id.');
    await this.scan();
    const direct = this.entries.find(e => e.fallbackId === id);
    if (direct) {
      const s = await this.read(direct);
      if (s.id === id) return s;
    }
    const session = (await this.all()).find(s => s.id === id);
    if (!session) throw new ContextError('Session was not found in local Codex logs.', 'NOT_FOUND');
    return session;
  }

  async overview({ days = 7, search = '', cwd, archived = false, timezone = this.timezone, offset = 0, limit = 100 } = {}) {
    const calendarDay = calendarDayIn(timezone);
    const now = this.now();
    const endDay = calendarDay(now.toISOString());
    // Date arithmetic here is on calendar day keys, independent of DST.
    const begin = new Date(`${endDay}T12:00:00Z`);
    begin.setUTCDate(begin.getUTCDate() - Math.max(0, days - 1));
    const startDay = days ? begin.toISOString().slice(0, 10) : undefined;
    const dayInRange = time => {
      const day = calendarDay(time);
      return day && (!startDay || day >= startDay) && day <= endDay ? day : undefined;
    };
    const query = search.toLocaleLowerCase();
    const all = await this.all();
    const selected = all.filter(s => (archived || !s.archived) && (!cwd || s.cwd === cwd)
      && (!query || [s.title, s.cwd, s.id, s.model].some(v => v?.toLocaleLowerCase().includes(query)))
      && (!days || dayInRange(s.updatedAt) || s.usage.some(u => dayInRange(u.timestamp))
        || s.calls.some(c => isTool(c) && dayInRange(callTime(c)))));
    selected.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    const daily = new Map();
    const usage = [];
    for (const s of selected) for (const u of s.usage) {
      const key = dayInRange(u.timestamp);
      if (!key) continue;
      usage.push(u);
      const day = daily.get(key) ?? { day: key, samples: [] };
      day.samples.push(u); daily.set(key, day);
    }
    const totals = days ? sumUsage(usage) : sumUsage(selected.map(s => s.totals));
    const categories = new Map();
    // Composition is a measurement of recorded text, never a token estimate.
    for (const s of selected) for (const c of s.composition) {
      const row = categories.get(c.category) ?? { category: c.category, characters: 0, count: 0 };
      row.characters += c.characters; row.count += c.count; categories.set(c.category, row);
    }
    return {
      view: 'overview', generatedAt: now.toISOString(), timezone, days,
      sessions: selected.slice(offset, offset + limit).map(summaryOf), totalSessions: selected.length, offset, limit,
      ...activityOf(selected, days ? dayInRange : undefined),
      totals, daily: [...daily.values()].sort((a, b) => a.day.localeCompare(b.day)).map(d => ({ day: d.day, ...sumUsage(d.samples), requests: d.samples.length })),
      composition: [...categories.values()],
      projects: [...new Set(all.map(s => s.cwd).filter(Boolean))].sort(),
      diagnostics: this.scanDiagnostics,
    };
  }

  async details(id) {
    const s = await this.get(id);
    const responseSpeed = responseSpeedOf(s.turns);
    return {
      view: 'session', session: summaryOf(s), usage: s.usage, turns: s.turns, events: s.events,
      ...(responseSpeed ? { responseSpeed } : {}),
      files: s.files, calls: s.calls.map(callSummary), diagnostics: s.diagnostics,
      ...(s.messagesTruncated ? { messagesTruncated: true } : {}),
    };
  }

  async messages(id, { kind, search = '', offset = 0, limit = 50 } = {}) {
    const s = await this.get(id);
    const query = search.toLocaleLowerCase();
    const rows = s.messages.filter(m => (!kind || m.kind === kind) && (!query || m.text.toLocaleLowerCase().includes(query)));
    return { sessionId: id, total: rows.length, offset, limit, messages: rows.slice(offset, offset + limit) };
  }

  async trace(id, { call_id, status, tool, turn_id, offset = 0, limit = 100 } = {}) {
    const s = await this.get(id);
    if (call_id) {
      const call = s.calls.find(c => c.id === call_id);
      if (!call) throw new ContextError('Call was not found.', 'NOT_FOUND');
      return { sessionId: id, call: withTextTokens(call) };
    }
    const rows = s.calls.filter(c => (!status || c.status === status) && (!tool || c.name?.toLocaleLowerCase().includes(tool.toLocaleLowerCase())) && (!turn_id || c.turnId === turn_id));
    const knownIds = new Set(s.calls.map(c => c.id));
    return {
      sessionId: id, total: rows.length, offset, limit,
      calls: rows.slice(offset, offset + limit).map(callSummary),
      edges: s.calls.filter(c => c.parentCallId && knownIds.has(c.parentCallId) && c.parentCallId !== c.id).map(c => ({ from: c.parentCallId, to: c.id })),
      turns: s.turns,
    };
  }

  async fleet(id) {
    const all = await this.all();
    if (id && !all.some(s => s.id === id)) throw new ContextError('Session was not found.', 'NOT_FOUND');
    const byId = new Map(all.map(s => [s.id, s]));
    const edges = all.filter(s => s.parentId && byId.has(s.parentId) && s.parentId !== s.id).map(s => ({ from: s.parentId, to: s.id }));
    let selected = new Set(edges.flatMap(e => [e.from, e.to]));
    if (id) {
      const family = new Set([id]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const e of edges) if (family.has(e.from) || family.has(e.to)) for (const node of [e.from, e.to]) if (!family.has(node)) { family.add(node); changed = true; }
      }
      selected = new Set([...selected].filter(node => family.has(node)));
    }
    return { agents: all.filter(s => selected.has(s.id)).map(summaryOf), edges: edges.filter(e => selected.has(e.from) && selected.has(e.to)) };
  }
}

export { USAGE_FIELDS };
