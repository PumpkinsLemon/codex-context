const root = document.querySelector('#app');
const embedded = window.parent !== window;
const $ = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
// The host can change its locale while a panel is open. Keep the user's
// preference separate from the language used for this render.
const languageKey = 'codex-context.language';
function readLanguage() {
  try {
    const saved = localStorage.getItem(languageKey);
    if (saved === 'en' || saved === 'zh-CN') return saved;
  } catch { /* Some embedded views block storage. */ }
  return 'auto';
}
let languagePreference = readLanguage();
let language, fmt, clock, briefClock, calendar, dayLabel, categories, usageLabels, statuses;
function tr(en, zh) { return language === 'zh-CN' ? zh : en; }
function syncLanguage() {
  const locale = hostContext.locale || navigator.language || navigator.languages?.[0] || 'en';
  const system = /^zh(?:[-_]|$)/i.test(locale) ? 'zh-CN' : 'en';
  const next = languagePreference === 'auto' ? system : languagePreference;
  if (next === language) return false;
  language = document.documentElement.lang = next;
  fmt = new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format;
  const hhmm = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  clock = new Intl.DateTimeFormat(language, { ...hhmm, second: '2-digit' }).format;
  briefClock = new Intl.DateTimeFormat(language, hhmm).format;
  calendar = new Intl.DateTimeFormat(language, { month: tr('short', '2-digit'), day: '2-digit', ...hhmm }).format;
  dayLabel = new Intl.DateTimeFormat(language, { month: tr('short', 'numeric'), day: 'numeric', timeZone: 'UTC' }).format;
  categories = {
    instructions: tr('Instructions and tools', '指令与工具定义'), user: tr('User', '用户消息'),
    assistant: tr('Assistant', '助手回复'), reasoning: tr('Reasoning summary', '可见摘要'),
    tool_call: tr('Tool arguments', '工具参数'), tool_result: tr('Tool result', '工具结果'), summary: tr('Compaction summary', '压缩摘要'),
  };
  usageLabels = {
    total_tokens: tr('Total tokens', '已记录 Token'), input_tokens: tr('Input tokens', '输入 Token'),
    cached_input_tokens: tr('Cached input', '缓存输入'), cache_write_input_tokens: tr('Cache writes', '缓存写入'),
    output_tokens: tr('Output tokens', '输出 Token'), reasoning_output_tokens: tr('Reasoning tokens', '思考 Token'),
  };
  statuses = {
    success: tr('Success', '成功'), returned: tr('Returned', '已返回'), error: tr('Failed', '失败'),
    running: tr('Running', '执行中'), cancelled: tr('Cancelled', '已取消'),
  };
  return true;
}
function languagePicker() {
  const title = tr('Language', '语言');
  return `<label class="language" title="${title}">${icon('Globe',17)}<span aria-hidden="true">${tr('EN', '中文')}</span>
    <select id="language" aria-label="${title}">
      ${option('auto',tr('System', '跟随系统'),languagePreference)}
      ${option('en','English',languagePreference)}
      ${option('zh-CN','简体中文',languagePreference)}
    </select></label>`;
}
const countText = (n, singular, plural, unit) => fmt(n) + ' ' + tr(n === 1 ? singular : plural, unit);
const turnText = n => tr(`Turn ${n}`, `第 ${n} 轮`);
const tokenText = n => countText(n, 'token', 'tokens', 'Token');
const compact = n => n >= 1e9 ? +(n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? +(n / 1e6).toFixed(2) + 'M' : n >= 1e4 ? +(n / 1e3).toFixed(1) + 'k' : fmt(n);
const time = value => value ? clock(new Date(value)) : '';
const shortTime = value => value ? briefClock(new Date(value)) : '';
const date = value => value ? calendar(new Date(value)) : '';
const duration = ms => ms > 0 && ms < 1 ? tr('Under 1 ms', '不足 1 ms') : ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(2)} s` : `${(ms / 60_000).toFixed(1)} min`;

// Translate known UI diagnostics at render time. Preserve unknown host errors.
const errorMessages = new Map([
  ['The host timed out. Refresh the panel to reconnect.', '宿主连接超时，请刷新面板。'],
  ['Request failed.', '请求失败。'],
  ['Tool call failed.', '工具调用失败。'],
  ['The host returned no structured data.', '宿主没有返回结构化数据。'],
  ['Could not load the session.', '读取会话失败。'],
  ['Update Codex Desktop to access all panel features. You can still use the browser view.', '此桌面版本较早，更新客户端后可使用完整面板入口。浏览器模式仍可使用。'],
  ['No data received yet. Refresh the panel to try again.', '尚未收到面板数据，请使用刷新按钮重试。'],
  ['Failed to fetch', '无法连接本地服务。'],
  ['Unauthorized.', '授权失败，请使用命令行输出的完整地址。'],
  ['Could not read local Codex session logs.', '无法读取本机 Codex 会话日志。'],
  ['Session was not found in local Codex logs.', '在本机 Codex 日志中找不到该会话。'],
  ['Session was not found.', '找不到该会话。'],
  ['Call was not found.', '找不到该调用。'],
  ['Invalid session_id.', '会话 ID 无效。'],
  ['Invalid timezone.', '时区无效。'],
  ['search is too long.', '搜索内容过长。'],
]);
function localizeError(message) { return tr(message, errorMessages.get(message) ?? message); }

const state = {
  view: 'overview', days: 7, search: '', cwd: '', archived: false,
  collapsed: false, scope: '', traceSkill: '', traceName: '', metric: 'total_tokens', speedMetric: 'ttft',
  tab: 'overview', traceStatus: '', traceTool: '', traceTurn: '', traceLimit: 100,
  messageKind: '', messageSearch: '', messages: undefined,
  expanded: new Set(), callDetails: new Map(), callErrors: new Map(), busy: false,
};
let revision = 0;
// Minimal MCP Apps bridge. Only the direct parent can send host messages.
let nextRequest = 1;
const pending = new Map();
let hostOrigin = '*';
let hostContext = {};
let hostCapabilities = {};
let stopped = false;
let initialResultReceived = !embedded;
syncLanguage();
window.addEventListener('languagechange', () => { if (syncLanguage()) render(); });
window.addEventListener('storage', event => {
  if (event.key !== languageKey && event.key !== null) return;
  languagePreference = readLanguage();
  syncLanguage();
  render();
});
function send(message) { window.parent.postMessage(message, hostOrigin); }
function hostRequest(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = `codex-context-ui-${nextRequest++}`;
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error('The host timed out. Refresh the panel to reconnect.')); }, 15_000);
    pending.set(id, { resolve, reject, timeout });
    send({ jsonrpc: '2.0', id, method, params });
  });
}
const compactPanel = matchMedia('(max-width: 680px)');
compactPanel.addEventListener('change', () => {
  if (state.view === 'session' && state.tab === 'overview' && state.detail) render();
});
const media = matchMedia('(prefers-color-scheme: dark)');
function syncTheme() {
  document.documentElement.dataset.theme = ['light','dark'].includes(hostContext.theme) ? hostContext.theme : media.matches ? 'dark' : 'light';
}
media.addEventListener('change', syncTheme);
syncTheme();
function applyHostContext(context) {
  hostContext = { ...hostContext, ...context };
  syncTheme();
  if (syncLanguage()) render();
  const inset = hostContext.safeAreaInsets;
  if (inset) for (const side of ['top','right','bottom','left']) {
    if (Number.isFinite(inset[side])) document.documentElement.style.setProperty('--host-'+side,Math.max(0,inset[side])+'px');
  }
}
function applyInitial(data) {
  if (data?.view === 'session') {
    state.boundSession = state.sessionId = data.session.id; state.view = 'session'; state.detail = data; state.tab = 'overview';
    state.fleet = undefined; state.error = undefined; state.busy = false;
    render();
  } else if (data?.view === 'overview') {
    state.view = 'overview'; state.overview = data; state.error = undefined; state.busy = false;
    state.days = data.days; render();
  }
}
if (embedded) window.addEventListener('message', event => {
  if (event.source !== window.parent || hostOrigin !== '*' && event.origin !== hostOrigin) return;
  const message = event.data;
  if (!message || message.jsonrpc !== '2.0') return;
  if (message.id !== undefined && !message.method) {
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id); clearTimeout(item.timeout);
    if (message.error) item.reject(new Error(message.error.message ?? 'Request failed.'));
    else {
      if (hostOrigin === '*' && event.origin && event.origin !== 'null') hostOrigin = event.origin;
      item.resolve(message.result);
    }
  } else if (message.method === 'ui/notifications/tool-result') {
    const data = message.params?.structuredContent;
    if (!initialResultReceived && ['session', 'overview'].includes(data?.view)) {
      initialResultReceived = true; applyInitial(data);
    }
  } else if (message.method === 'ui/notifications/host-context-changed') {
    applyHostContext(message.params ?? {});
  } else if (message.method === 'ping' || message.method === 'ui/resource-teardown') {
    if (message.method === 'ui/resource-teardown') { stopped = true; clearInterval(poll); }
    if (message.id !== undefined) send({ jsonrpc: '2.0', id: message.id, result: {} });
  }
});

async function api(name, args = {}) {
  if (embedded) {
    const result = await hostRequest('tools/call', { name, arguments: args });
    if (result?.isError) throw new Error(result.content?.find(c => c.type === 'text')?.text ?? 'Tool call failed.');
    if (!result?.structuredContent) throw new Error('The host returned no structured data.');
    return result.structuredContent;
  }
  const token = new URLSearchParams(location.search).get('token');
  const result = await fetch('/api/tool', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token ?? ''}` }, body: JSON.stringify({ name, arguments: args }), credentials: 'omit' });
  const body = await result.json();
  if (!result.ok) throw new Error(body.error ?? 'Could not load the session.');
  return body;
}

function statusBadge(status) {
  return status && Object.hasOwn(statuses,status) ? `<span class="status ${status}">${statuses[status]}</span>` : '';
}
function option(value, title, current) { return `<option value="${escape(value)}"${value === current ? ' selected' : ''}>${escape(title)}</option>`; }
function searchInput(id, placeholder, value) { return `<div class="search-wrap">${icon('Search',16)}<input type="search" id="${id}" aria-label="${placeholder}" placeholder="${placeholder}" value="${escape(value)}" autocomplete="off"></div>`; }
function callBody(callId) {
  const error = state.callErrors.get(callId);
  if (error) return `<div class="error-inline">${escape(localizeError(error))}</div>`;
  const call = state.callDetails.get(callId);
  if (!call) return `<div class="skeleton">${tr('Loading call details…', '正在读取调用详情…')}</div>`;
  const payload = (label, content, truncated) => content === undefined ? '' :
    `<div class="payload"><h3>${label}${truncated ? tr(' · Truncated', ' · 已截断') : ''}</h3><pre>${escape(content)}</pre></div>`;
  return `<div class="mono">${escape(call.id)}${call.startedAt ? ` · ${time(call.startedAt)}` : ''}${call.completedAt ? ` → ${time(call.completedAt)}` : ''}${call.exitCode !== undefined ? ` · ${tr('Exit code', '退出码')} ${escape(call.exitCode)}` : ''}</div>
    ${payload(tr('Arguments', '调用参数'), call.arguments, call.argumentsTruncated)}
    ${payload(tr('Output', '返回结果'), call.output, call.outputTruncated)}`;
}


function render() {
  const focus = document.activeElement;
  const caret = focus instanceof HTMLInputElement ? [focus.selectionStart, focus.selectionEnd] : null;
  const side = root.querySelector('.side-scroll')?.scrollTop || 0;
  const open = [...root.querySelectorAll('details')].map(el => el.open && el.className);
  const speedScroll = root.querySelector('.speed-rows')?.scrollTop;
  const wasDialog = $('session-info')?.open;
  root.innerHTML = layout();
  document.body.classList.toggle('refreshing', state.busy);
  root.querySelector('.side-scroll').scrollTop = side;
  root.querySelectorAll('details').forEach((el, i) => { el.open = open[i] === el.className; });
  const speedRows = root.querySelector('.speed-rows');
  if (speedRows && speedScroll) speedRows.scrollTop = speedScroll;
  if (wasDialog) $('session-info')?.showModal();
  mountPlot();
  const replacement = focus?.id ? $(focus.id) : focus?.dataset.action &&
    [...root.querySelectorAll('[data-action]')].find(b => b.getClientRects().length && Object.keys(focus.dataset).every(k => focus.dataset[k] === b.dataset[k]));
  if (replacement) {
    replacement.focus({ preventScroll: true });
    if (caret && caret[0] !== null) replacement.setSelectionRange(...caret);
  }
}
function resetTrace() {
  state.traceTurn = state.traceTool = state.traceName = state.traceSkill = state.traceStatus = state.scope = '';
  state.traceLimit = 100;
  state.expanded.clear();
}

async function loadOverview({ append = false, quiet = false } = {}) {
  const current = ++revision;
  state.view = 'overview'; state.busy = true; state.error = undefined;
  if (!quiet) render();
  try {
    const data = await api('context_overview', { days: state.days, search: state.search, ...(state.cwd ? { cwd: state.cwd } : {}), archived: state.archived, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(append ? { offset: state.overview.sessions.length } : {}) });
    if (current !== revision || quiet && reading(true)) return;
    if (append) data.sessions = [...state.overview.sessions, ...data.sessions];
    state.overview = data;
  } catch (error) { if (current === revision) state.error = error.message; }
  finally { if (current === revision) { state.busy = false; if (!quiet || !reading()) render(); } }
}

async function loadFleet(id) {
  try {
    const fleet = await api('context_fleet', { session_id: id });
    if (state.view === 'session' && state.detail?.session.id === id) { state.fleet = fleet; if (state.tab === 'resources') render(); }
  } catch { /* An unavailable relationship is omitted. */ }
}

async function openSession(id, { quiet = false } = {}) {
  const current = ++revision;
  const same = state.view === 'session' && state.detail?.session.id === id;
  state.sessionId = id; state.view = 'session'; state.busy = true; state.error = undefined;
  if (!same) {
    state.detail = undefined; state.fleet = undefined; state.messages = undefined;
    state.tab = 'overview'; state.metric = 'total_tokens'; state.speedMetric = 'ttft'; resetTrace();
    state.messageKind = ''; state.messageSearch = ''; state.messageError = undefined;
    messageRevision++; state.callDetails.clear(); state.callErrors.clear(); state.requestId = undefined;
  }
  if (!quiet) render();
  try {
    const data = await api('context_session', { session_id: id });
    if (current !== revision || quiet && reading(true)) return;
    state.detail = data;
    if (!embedded) try { history.replaceState(null, '', `#session=${encodeURIComponent(id)}`); } catch { /* Optional navigation state. */ }
    if (!quiet && embedded && hostCapabilities.updateModelContext) void hostRequest('ui/update-model-context', { structuredContent: { session_id: id, view: 'context', title: data.session.title } }).catch(() => {});
    if (same && state.tab === 'resources') void loadFleet(id);
    if (same) {
      state.callDetails.clear();
      state.callErrors.clear();
      state.expanded.clear();
      state.messages = undefined;
      if (state.tab === 'messages') void loadMessages();
    }
  } catch (error) { if (current === revision) state.error = error.message; }
  finally { if (current === revision) { state.busy = false; if (!quiet || !reading()) render(); } }
}

let messageRevision = 0;
async function loadMessages(append = false) {
  const id = state.detail.session.id;
  const current = ++messageRevision;
  state.messageError = undefined;
  if (!append) state.messages = undefined;
  render();
  try {
    const page = await api('context_messages', { session_id: id, ...(state.messageKind ? { kind: state.messageKind } : {}), search: state.messageSearch, ...(append ? { offset: state.messages.messages.length } : {}) });
    if (current !== messageRevision || state.detail?.session.id !== id) return;
    if (append) page.messages = [...state.messages.messages, ...page.messages];
    state.messages = page;
  } catch (error) { if (current === messageRevision) state.messageError = error.message; }
  if (state.view === 'session' && state.tab === 'messages') render();
}

async function expandCall(id) {
  if (state.expanded.has(id)) { state.expanded.delete(id); render(); return; }
  state.callErrors.delete(id); state.expanded.add(id); render();
  if (state.callDetails.has(id)) return;
  const sessionId = state.detail.session.id;
  try {
    const data = await api('context_trace', { session_id: sessionId, call_id: id });
    if (state.detail?.session.id === sessionId) state.callDetails.set(id, data.call);
  } catch (error) { if (state.detail?.session.id === sessionId) state.callErrors.set(id, error.message); }
  if (state.view === 'session' && state.tab === 'trace') render();
}


async function refresh(quiet = false) {
  if (state.view === 'session' && state.sessionId) await openSession(state.sessionId, { quiet });
  else await loadOverview({ quiet });
}
function navigate(tab) {
  state.tab = tab;
  render();
  window.scrollTo(0, 0);
  if (tab === 'messages') void loadMessages();
  if (tab === 'resources' && !state.fleet) void loadFleet(state.detail.session.id);
}
const jumpFilters = {
  'trace-turn': id => state.traceTurn = id,
  tool: id => state.traceName = id,
  skill: id => state.traceSkill = id,
  skills: () => state.scope = 'skills',
  executions: () => state.scope = 'tools',
  errors: () => state.traceStatus = 'error',
  'all-calls': () => {},
  'reset-trace': () => {},
};
let debounce;
root.addEventListener('click', async event => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const {action,id,tab,key,days} = target.dataset;
  if (['tab','bound','request','open-session','project','home','range','refresh','reset-trace'].includes(action)) clearTimeout(debounce);
  if (action === 'sidebar') { state.collapsed = !state.collapsed; render(); }
  else if (action === 'info') $('session-info').showModal();
  else if (action === 'close') $('session-info').close();
  else if (action === 'refresh') await refresh();
  else if (action === 'home' || action === 'project') {
    if (!embedded) history.replaceState(null,'',location.pathname + location.search);
    state.cwd = id || ''; state.search = ''; state.metric = 'total_tokens'; state.requestId = undefined;
    resetTrace(); window.scrollTo(0,0); await loadOverview();
  } else if (action === 'range') { state.days = Number(days); await loadOverview(); }
  else if (action === 'open-session' || action === 'bound') { window.scrollTo(0,0); await openSession(action==='bound' ? state.boundSession : id); }
  else if (action === 'more-sessions' && !state.busy) await loadOverview({append:true});
  else if (action === 'tab') navigate(tab);
  else if (action === 'metric') { state.metric = key; render(); }
  else if (action === 'show-speed') {
    const details = $('response-speed');
    if (!details) return;
    details.open = true;
    const summary = details.querySelector('summary');
    summary.focus({ preventScroll: true });
    summary.scrollIntoView({ block: 'start' });
  }
  else if (action === 'speed-metric') { state.speedMetric = target.dataset.speed; render(); }
  else if (action === 'unpin') { state.requestId = undefined; render(); root.querySelector('.plot-area')?.focus({preventScroll:true}); }
  else if (action === 'context') navigate('resources');
  else if (action === 'request') {
    state.requestId = id;
    state.metric = 'total_tokens';
    navigate('overview');
    const area = root.querySelector('.plot-area');
    area?.scrollIntoView({block:'center'});
    area?.focus({preventScroll:true});
  }
  else if (Object.hasOwn(jumpFilters,action)) {
    resetTrace();
    jumpFilters[action](id);
    navigate('trace');
    if (['skill','errors'].includes(action)) {
      const first = filteredCalls(state.detail)[0];
      if (first) await expandCall(first.id);
    }
  } else if (action === 'expand-call') await expandCall(id);
  else if (action === 'more-calls') { state.traceLimit += 100; render(); }
  else if (action === 'more-messages') await loadMessages(true);
});

root.addEventListener('change', async event => {
  const { id, value, checked } = event.target;
  if (id === 'language') {
    languagePreference = value;
    try {
      if (value === 'auto') localStorage.removeItem(languageKey);
      else localStorage.setItem(languageKey, value);
    } catch { /* Retain the choice for the lifetime of this panel. */ }
    syncLanguage();
    render();
    return;
  }
  if (event.target.type !== 'search') clearTimeout(debounce);
  if (id === 'project-filter') { state.cwd = value; await loadOverview(); }
  else if (id === 'archive-filter') { state.archived = checked; await loadOverview(); }
  else if (id === 'message-kind') { state.messageKind = value; await loadMessages(); }
  else if (id.startsWith('trace-') && event.target instanceof HTMLSelectElement) {
    if (id === 'trace-status') state.traceStatus = value;
    if (id === 'trace-turn') state.traceTurn = value;
    if (id === 'trace-scope') { state.scope = value; state.traceName = state.traceSkill = ''; }
    state.traceLimit = 100; render();
  }
});
root.addEventListener('input', event => {
  if (event.isComposing || event.target.type !== 'search') return;
  clearTimeout(debounce);
  const {id,value} = event.target;
  if (id === 'session-search') { state.search = value; debounce = setTimeout(loadOverview, 220); }
  else if (id === 'trace-search') { state.traceTool = value; state.traceLimit = 100; debounce = setTimeout(render,150); }
  else if (id === 'message-search') { state.messageSearch = value; debounce = setTimeout(loadMessages,220); }
});

function reading(polling = false) {
  if (stopped || document.hidden || (!polling && state.busy) || root.querySelector('dialog[open],details[open],.plot-area:focus,.tip:not([hidden])')) return true;
  if (document.activeElement.matches('input,select:not(#language)') || window.getSelection()?.toString()) return true;
  if (state.view === 'overview') return state.overview?.sessions.length > state.overview?.limit;
  return state.tab === 'trace' && state.expanded.size > 0 || state.tab === 'messages' || state.tab === 'overview' && state.requestId;
}
const poll = setInterval(() => {
  if (initialResultReceived && !reading()) void refresh(true);
}, 15_000);
if (embedded) {
  render();
  try {
    const result = await hostRequest('ui/initialize', { appInfo: { name: 'Codex Context', version: '0.4.0' }, appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] }, protocolVersion: '2026-01-26' });
    hostCapabilities = result.hostCapabilities ?? {};
    if (/desktop/i.test(result.hostInfo?.name ?? '') && /^\d{2}\.\d+\.\d+$/.test(result.hostInfo?.version ?? '')) {
      const version = result.hostInfo.version.split('.').map(Number);
      const minimum = [26, 928, 20710];
      const firstDifference = version.findIndex((v, i) => v !== minimum[i]);
      if (firstDifference !== -1 && version[firstDifference] < minimum[firstDifference]) state.compatibilityNotice = 'Update Codex Desktop to access all panel features. You can still use the browser view.';
    }
    applyHostContext(result.hostContext ?? {});
    send({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
    // The entrypoint's result is delivered by the host; avoid a duplicate initial scan.
    setTimeout(() => {
      if (!initialResultReceived) { state.error = 'No data received yet. Refresh the panel to try again.'; render(); }
    }, 15_000);
  } catch (error) { state.error = error.message; render(); }
} else {
  const sessionId = new URLSearchParams(location.hash.slice(1)).get('session');
  if (sessionId) await openSession(sessionId);
  else await loadOverview();
}
