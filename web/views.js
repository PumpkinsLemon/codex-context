const callGroups = {
  command: ['Command', '命令', 'Terminal'], edit: ['File edit', '文件修改', 'FileCode'], mcp: ['MCP', 'MCP', 'Puzzle'],
  search: ['Web search', '网页搜索', 'Globe'], orchestration: ['Orchestration', '编排', 'Workflow'], other: ['Other', '其他', 'Wrench'],
};
const navigation = [
  ['overview','Overview','概览','ChartNoAxesCombined'], ['trace','Calls','调用','Workflow'],
  ['messages','Messages','记录','MessagesSquare'], ['resources','Details','资料','FileStack'],
];
const baseName = path => path?.split(/[\\/]/).filter(Boolean).at(-1) || path;
const has = v => v !== undefined && v !== null;
const isTool = call => call.category !== 'orchestration' && call.name !== 'untrusted_input';
const asTitle = s => !s.title || s.title === s.id ? tr('Untitled session', '未命名会话') : s.title;
const toolLabel = c => c.name?.replace(/^codex_apps\//,'') ?? c.id;
const separator = list => list.filter(Boolean).join('<span class="dot" aria-hidden="true">·</span>');
const groupIcon = c => icon((callGroups[c.category] || callGroups.other)[2], 16);
const navLabel = {
  overview: () => tr('Session overview', '会话概览'), trace: () => tr('Tool calls', '工具调用'),
  messages: () => tr('Messages', '消息记录'), resources: () => tr('Session details', '会话资料'),
};
const empty = (title, note = '') => `<div class="empty">${icon('Layers',25)}<h2>${title}</h2>${note && `<p>${note}</p>`}</div>`;
const loading = () => state.error ? '' : `<div class="boot" role="status"><span class="spinner"></span>${tr('Loading local records…', '正在读取本地记录…')}</div>`;
const chevron = icon('ChevronRight',15);

function tabs(compactView) {
  return `<nav class="tabs ${compactView ? 'bottom' : ''}" aria-label="${tr('Session views', '会话视图')}">${navigation.map(([id,en,zh,glyph]) =>
    `<button data-action="tab" data-tab="${id}" aria-current="${state.tab === id ? 'page':'false'}">${icon(glyph,compactView?21:18)}${compactView ? tr(en, zh) : navLabel[id]()}</button>`).join('')}</nav>`;
}
function sidebar(data) {
  const d = state.view === 'session' && data;
  const projects = state.overview?.projects || [];
  const turns = d?.turns || [];
  const called = new Set(d ? d.calls.map(c=>c.turnId) : []);
  return `<aside class="sidebar">
    <button class="brand" data-action="home" aria-label="${tr('Codex Context home', 'Codex Context 首页')}">${mark}Codex Context</button>
    <div class="side-scroll">
      <button class="nav-item" data-action="home" aria-current="${state.view === 'overview' && !state.cwd?'page':'false'}">${icon('LayoutGrid')}${tr('All sessions', '全部会话')}</button>
      ${d ? `<h3>${tr('Current session', '当前会话')}</h3>${tabs(false)}
      ${turns.length && turns.some(t=>called.has(t.id)) ? `<h3>${tr('Calls by turn', '按轮次查看调用')}</h3>${turns.map((t,i) => !called.has(t.id) ? '' : `<button class="nav-item side-turn" data-action="trace-turn" data-id="${escape(t.id)}" aria-current="${state.tab==='trace' && t.id===state.traceTurn?'true':'false'}">${icon('MessageSquareText',16)}${turnText(i+1)} <small>${t.status==='aborted' ? tr('Interrupted', '已中断') : shortTime(t.startedAt)}</small></button>`).join('')}` : ''}`
      : projects.length ? `<h3>${tr('Projects', '项目')}</h3>${projects.map(path=>`<button class="nav-item" title="${escape(path)}" data-action="project" data-id="${escape(path)}" aria-current="${state.cwd===path?'true':'false'}">${icon('Folder',17)}<span class="truncate">${escape(baseName(path))}</span></button>`).join('')}` : ''}
    </div>
    <div class="local">${icon('ShieldCheck',16)}${tr('Local · Read-only', '本地只读')}</div>
  </aside>`;
}
function layout() {
  const detail = state.view === 'session', data = detail ? state.detail : state.overview;
  const s = detail ? data?.session : null;
  const ribbon = s ? `<span class="truncate">${escape(baseName(s.cwd) || tr('Session', '会话'))}</span>${chevron}<b>${navLabel[state.tab]()}</b>` : `<b>${tr('All sessions', '全部会话')}</b>`;
  const toolbar = `<header class="toolbar">
    <button class="icon wide" data-action="sidebar" aria-label="${tr('Toggle sidebar', '切换侧边栏')}" aria-expanded="${!state.collapsed}" title="${tr('Toggle sidebar', '切换侧边栏')}">${icon('PanelLeft',19)}</button>
    <button class="compact-home" aria-label="${tr('Codex Context home', 'Codex Context 首页')}" data-action="home">${detail ? icon('ChevronLeft',20)+tr('Sessions', '会话') : mark+'Codex Context'}</button>
    <div class="trail">${ribbon}</div>
    <div class="actions">
      ${embedded && state.boundSession && state.boundSession !== s?.id ? `<button class="link" data-action="bound">${tr('This session', '当前会话')}</button>`:''}
      ${languagePicker()}
      <button class="icon" data-action="refresh" aria-label="${tr('Refresh data', '刷新数据')}" title="${tr('Refresh data', '刷新数据')}">${icon('RefreshCw',17)}</button>
      ${s ? `<button class="icon" data-action="info" aria-label="${tr('Session info', '会话信息')}" title="${tr('Session info', '会话信息')}">${icon('Info',19)}</button>` : ''}
    </div></header>`;
  const content = !data ? loading() : !s ? overview(data) : sessionView(data);
  return `<div class="layout ${state.collapsed?'collapsed':''} ${embedded ? 'in-host':''}">
    ${sidebar(data)}
    <div class="canvas ${s?'detail':''}">${toolbar}
    <main id="content">
      ${state.compatibilityNotice ? `<div class="notice">${escape(localizeError(state.compatibilityNotice))}</div>` : ''}
      ${state.error ? `<div class="error" role="alert">${escape(localizeError(state.error))} <button class="link" data-action="refresh">${tr('Retry', '重试')}</button></div>` : ''}
      ${content}
    </main>
    ${s ? tabs(true) : ''}
    </div>
    ${s ? `<dialog aria-label="${tr('Session info', '会话信息')}" id="session-info"><div class="line-head"><h2>${tr('Session info', '会话信息')}</h2><button class="icon" aria-label="${tr('Close', '关闭')}" data-action="close">${icon('X')}</button></div>
      <dl class="info">${[[tr('Title', '标题'),asTitle(s)],[tr('Session ID', '会话 ID'),s.id],[tr('Working directory', '工作目录'),s.cwd],[tr('Model', '模型'),s.model],[tr('Started', '开始时间'),s.createdAt && date(s.createdAt)],[tr('Last updated', '最近更新'),s.updatedAt && date(s.updatedAt)],[tr('Parent session', '上级会话'),s.parentId],[tr('Forked from', '派生自'),s.forkedFromId]].filter(([,v])=>v).map(([k,v])=>`<div><dt>${k}</dt><dd>${escape(v)}</dd></div>`).join('')}</dl>
      ${tokenFields(s.totals)}<p class="note">${tr('From local Codex session logs. Input includes cached tokens. Output includes reasoning tokens.', '数据来自本机 Codex 会话日志。缓存输入已包含在输入中，推理用量已包含在输出中。')}</p></dialog>` : ''}
  </div>`;
}
function stat(label, value, action = '') {
  const tag = action ? 'button' : 'div';
  return `<${tag} class="stat" ${action ? `data-action="${action}"`:''}><span class="stat-label">${label}${action ? chevron : ''}</span><strong title="${escape(value)}">${escape(value)}</strong></${tag}>`;
}
function overview(d) {
  const t = d.totals ?? {};
  const count = d.totalSessions;
  return `<div class="line-head intro"><h1>${tr('All sessions', '会话总览')}</h1>
    <div class="segmented" aria-label="${tr('Date range', '时间范围')}">${[[7,tr('7 days', '近 7 天')],[30,tr('30 days', '近 30 天')],[0,tr('All time', '全部')]].map(([n,label])=>`<button data-action="range" data-days="${n}" aria-pressed="${state.days===n}">${label}</button>`).join('')}</div></div>
    ${count ? `<div class="stats">
      ${has(t.total_tokens) ? stat(tr('Total tokens', 'Token 总量'),fmt(t.total_tokens)) : ''}
      ${has(d.toolCount) ? stat(tr('Tool calls', '工具调用'),fmt(d.toolCount)) : ''}
      ${has(d.skillCount) ? stat(tr('Skills', '技能种类'),fmt(d.skillCount)) : ''}
      ${stat(tr('Sessions', '会话数'),fmt(count))}
    </div>${chartSection(d.daily,true)}` : ''}
    <section class="library">
      <div class="line-head"><h2>${tr('Sessions', '会话列表')}</h2>
        <div class="filters">
          ${searchInput('session-search',tr('Find a session, model or ID', '搜索会话、模型或 ID'),state.search)}
          <select aria-label="${tr('Filter by project', '项目筛选')}" id="project-filter">${option('',tr('All projects', '所有项目'),state.cwd)}${d.projects.map(p=>option(p,baseName(p),state.cwd)).join('')}</select>
          <label class="check"><input type="checkbox" id="archive-filter" ${state.archived?'checked':''}>${tr('Include archived', '含归档')}</label>
        </div>
      </div>
      ${count ? `<div class="sessions">${d.sessions.map(s=>`<button class="session-card row" data-action="open-session" data-id="${escape(s.id)}">
        <span class="badge-icon">${icon(s.archived?'Archive':'MessagesSquare')}</span>
        <span class="row-text"><strong class="truncate">${escape(asTitle(s))}</strong>
        <small>${separator([escape(baseName(s.cwd)),escape(s.model),date(s.updatedAt),s.toolCount && countText(s.toolCount, 'tool call', 'tool calls', '次工具调用'),s.skillCount && countText(s.skillCount, 'skill', 'skills', '种技能'),s.archived?tr('Archived', '已归档'):''])}</small></span>
        ${has(s.totals?.total_tokens) ? `<span class="amount" title="${tr('Full session', '完整会话')} · ${tokenText(s.totals.total_tokens)}">${compact(s.totals.total_tokens)} <small>${tr(s.totals.total_tokens === 1 ? 'token' : 'tokens', 'Token')}</small></span>` : ''}${chevron}</button>`).join('')}</div>
        ${d.sessions.length < count ? `<button class="link more" data-action="more-sessions">${tr('Load more sessions', '加载更多会话')}</button>`:''}` : empty(tr('No matching sessions', '没有匹配的会话'),tr('Try changing the filters above.', '可调整上面的筛选条件。'))}
      ${d.diagnostics?.limited ? `<p class="note">${tr(`Scanned only the latest ${countText(d.diagnostics.limited, 'log file', 'log files', '个日志文件')}.`, `仅扫描最近 ${fmt(d.diagnostics.limited)} 个日志文件。`)}</p>`:''}
      ${count && d.composition?.length ? `<details class="supplement"><summary>${tr('Text breakdown for full sessions', '会话文本组成（按完整会话统计）')}</summary>${composition(d.composition)}</details>` : ''}
    </section>`;
}
function sessionView(d) {
  const s=d.session;
  const inOverview = state.tab === 'overview';
  const parts = [escape(s.model),date(s.createdAt),s.turnCount && countText(s.turnCount, 'turn', 'turns', '轮对话'),s.archived?tr('Archived', '已归档'):''];
  return `<div class="intro">
    <h1 title="${escape(s.title)}">${inOverview ? escape(asTitle(s)) : navLabel[state.tab]()}</h1>
    <div class="session-meta">${inOverview ? separator(parts) : `<button class="back-title truncate" data-action="tab" data-tab="overview">${escape(asTitle(s))}</button>`}
      ${inOverview && d.responseSpeed ? `<button class="link speed-jump" data-action="show-speed" aria-controls="response-speed">${icon('Activity',15)} ${tr('Response speed','响应速度')}</button>` : ''}</div>
    </div>${state.tab==='trace'?traceView(d):state.tab==='messages'?messagesView():state.tab==='resources'?resourcesView(d):sessionOverview(d)}`;
}

function groupCounts(calls, bySkill = false) {
  const groups = new Map();
  for (const c of calls) for (const label of bySkill ? c.skills || [] : [c.name ?? c.id]) {
    if (!groups.has(label)) groups.set(label,{label,item:c,n:0,reads:[]});
    const group = groups.get(label);
    group.n++;
    if (bySkill) group.reads.push(c);
  }
  return [...groups.values()].sort((a,b)=>b.n-a.n);
}
function skillRow({label,n,reads}) {
  // Never roll mixed output into an otherwise attributable skill text count.
  const single = reads.filter(c=>c.dedicatedSkillRead);
  const covered = single.length ? single : reads;
  const sum = key => covered.every(c=>has(c[key])) ? covered.reduce((v,c)=>v+c[key],0) : undefined;
  const tokens = sum('outputTextTokens'), characters = sum('outputCharacters');
  const amount = has(tokens) ? tokenText(tokens) : has(characters) ? countText(characters, 'character', 'characters', '字符') : '';
  const kind = !single.length ? tr('Mixed output', '混合输出') : single.length === n ? tr('Skill only', '单独读取')
    : tr(`${fmt(single.length)} counted`, `仅计 ${fmt(single.length)} 次单读`);
  return `<button class="row skill-row" data-action="skill" data-id="${escape(label)}">
    <span class="glyph">${icon('BookOpen',17)}</span>
    <span class="row-text"><strong class="truncate">${escape(label)}</strong><small>${countText(n, 'read', 'reads', '次')} · ${kind}</small></span>
    ${amount ? `<span class="amount">${!single.length ? `<small>${tr('Full output', '整条命令')} </small>`:''}${amount}</span>`:''}${chevron}</button>`;
}

function skillDetail(c,d) {
  if (!c.skills?.length) return '';
  const index = c.nextUsageId ? d.usage.findIndex(u=>u.id===c.nextUsageId) : -1;
  const next = d.usage[index];
  const amount = separator([has(c.outputTextTokens) && tokenText(c.outputTextTokens),has(c.outputCharacters) && countText(c.outputCharacters, 'character', 'characters', '字符')]);
  const desc = c.dedicatedSkillRead
    ? tr('Only the skill file was read.', '单独读取技能文件。')
    : tr('This command may include other output, so the skill text cannot be measured separately.', '该命令可能包含其他输出，无法拆分此技能的文本量。');
  const tokenizer = has(c.outputTextTokens) ? tr(' Output tokens are counted with o200k_base.', '按 o200k_base 对命令返回的文本分词。') : '';
  return `<div class="impact">
    <h3>${escape(c.skills.join(tr(', ', '、')))}</h3>
    ${amount ? `<strong>${amount}</strong>`:''}
    <p class="note">${desc}${tokenizer}${tr(' Logs do not report per-skill usage.', '日志未单列技能用量。')}</p>
    ${next ? `<div class="line-head"><b>${tr('Next request in this turn', '同轮下一次请求')} #${index+1}</b>
      <button class="link" data-action="request" data-id="${escape(next.id)}">${tr('View in chart', '在图中查看')} ${chevron}</button></div>
      ${tokenFields(next)}<p class="note">${tr('These totals cover the entire model request, including other context.', '以上用量属于整次模型请求，包含其他上下文。')}</p>`:''}
  </div>`;
}

function activity(d,tools,skills,errors) {
  if (!d.calls.length) return '';
  const groups = groupCounts(tools);
  const ranks = groups.slice(0,compactPanel.matches?3:5).map(({label,item,n})=>`<button class="row tool-row" data-action="tool" data-id="${escape(label)}" title="${escape(label)}">
    <span class="glyph">${groupIcon(item)}</span><span class="truncate">${escape(toolLabel(item))}</span>
    <span class="track" aria-hidden="true"><i style="width:${n/groups[0].n*100}%"></i></span><span class="n">${fmt(n)}</span>${chevron}</button>`).join('');
  const toolList = `<section><div class="line-head tools-head"><h2>${tr('Tool calls', '工具调用')}</h2>
      ${errors.length ? `<button class="link issue" data-action="errors">${icon('CircleAlert',15)}${countText(errors.length, 'failure', 'failures', '次失败')}</button>` : ''}
      <button class="link" data-action="all-calls">${tr('All records', '全部记录')} ${chevron}</button></div>
      ${ranks || `<button class="row" data-action="all-calls">${tr('View ', '查看 ')}${countText(d.calls.length, 'call record', 'call records', '条调用记录')} ${chevron}</button>`}
    </section>`;
  const skillList = `<section class="skills"><div class="line-head"><h2>${tr('Skill reads', '技能读取')}</h2>${skills.length ? `<button class="link" data-action="skills">${tr('', '共 ')}${countText(skills.reduce((a,b)=>a+b.n,0), 'read', 'reads', '次')} ${chevron}</button>`:''}</div>
      ${skills.slice(0,compactPanel.matches?3:5).map(skillRow).join('') || `<p class="note">${tr('No explicit skill reads found.', '未发现明确的技能读取记录。')}</p>`}
      ${skills.length ? `<p class="note">${tr('Token counts measure saved output. Per-skill costs are unknown.', '按返回文本分词，无法据此计算技能费用。')}</p>`:''}
    </section>`;
  return `<div class="activity">${compactPanel.matches && skills.length ? skillList+toolList : toolList+skillList}</div>`;
}
function sessionOverview(d) {
  const s=d.session, t=s.totals || {};
  const tools=d.calls.filter(isTool), skills=groupCounts(tools,true), errors=d.calls.filter(c=>c.status==='error');
  const cache=ratio(t.cached_input_tokens,t.input_tokens), occupancy=ratio(s.lastInputTokens,s.contextWindow);
  const stats = [
    has(t.total_tokens) && stat(tr('Total tokens', 'Token 总量'),fmt(t.total_tokens),'info'),
    tools.length > 0 && stat(tr('Tool calls', '工具调用'),fmt(tools.length),'executions'),
    skills.length > 0 && stat(tr('Skills', '技能种类'),fmt(skills.length),'skills'),
    has(s.lastInputTokens) && stat(occupancy ? tr('Context used', '上下文占用') : tr('Last input', '最近输入'),occupancy || fmt(s.lastInputTokens),'context'),
  ].filter(Boolean).join('');
  const figures = [
    has(t.input_tokens) && `<span>${tr('Input', '输入')} <b>${fmt(t.input_tokens)}</b></span>`,
    has(t.output_tokens) && `<span>${tr('Output', '输出')} <b>${fmt(t.output_tokens)}</b></span>`,
    cache && `<span>${tr('Cache hit rate', '缓存命中率')} <b>${cache}</b></span>`,
  ].filter(Boolean);
  const statsRow = stats ? `<div class="stats">${stats}</div>` : '';
  const chart = chartSection(d.usage) + (figures.length ? `<div class="figures">${figures.join('')}</div>` : '');
  const lists = activity(d,tools,skills,errors);
  return `<div class="session-summary">${statsRow}${compactPanel.matches ? lists+chart : chart+lists}
    </div>${turnList(d)}
    ${!stats && !d.calls.length && !d.usage.length && !d.turns.length ? empty(tr('No usage or calls yet', '还没有用量或调用记录'),s.messageCount?tr('Open Messages to view saved content.', '已保存的内容可在「记录」中查看。'):tr('New records will appear automatically.', '有新记录后会自动更新。')):''}`;
}
function speedAnalysis(d, byId) {
  const stats = d.responseSpeed;
  if (!stats) return '';
  const metrics = [
    { id: 'ttft', field: 'timeToFirstTokenMs', label: tr('First token', '首个 Token'),
      note: tr('Time to first token reported by Codex. The first visible text may arrive later.', 'Codex 记录的首个 Token 延迟。首段可见文字可能稍晚出现。') },
    { id: 'rate', field: 'finalAnswerTokensPerSecond', label: tr('Output speed', '输出速度'),
      note: tr('Estimated from final answer tokens and message duration. Excludes progress updates and tool calls.', '用最终回复的文本 Token 数除以该条消息的耗时估算，不计进度消息和工具调用。') },
    { id: 'duration', field: 'durationMs', label: tr('Turn duration', '整轮耗时'),
      note: tr('Total elapsed time reported for the turn, including tools and waits.', 'Codex 记录的整轮耗时，包含工具执行和等待时间。') },
  ].filter(m => stats[m.field]);
  if (!metrics.length) return '';
  const active = metrics.find(m => m.id === state.speedMetric) || metrics[0];
  const { count, median, p90 } = stats[active.field];
  const rate = active.id === 'rate';
  const display = (m, n) => {
    if (m.id === 'rate') return (n < 0.1 ? tr('Under 0.1', '不足 0.1') : fmt(n)) + tr(' tokens/s', ' Token/秒');
    if (n < 60000) return duration(n);
    const minutes = Math.floor(n / 60000), seconds = Math.floor(n / 1000) % 60;
    return tr(`${minutes}m ${seconds}s`, `${minutes} 分 ${seconds} 秒`);
  };
  // Keep the original turn numbers even when coverage is sparse.
  const rows = d.turns.flatMap((turn, i) => turn.status === 'completed' && !turn.abortedAt && Number.isFinite(turn[active.field])
    ? [{ turn, number: i + 1, value: turn[active.field] }] : []);
  if (!rows.length) return '';
  const max = rows.reduce((n, row) => Math.max(n, row.value), 0);
  const slowest = rows.reduce((a, b) => (rate ? b.value < a.value : b.value > a.value) ? b : a);
  const varies = rows.some(row => row.value !== slowest.value);
  const preview = metrics[0];
  const coverage = tr(`${count} of ${stats.completedTurns} completed turns`, `已完成 ${stats.completedTurns} 轮，${count} 轮有记录`);
  return `<details class="speed" id="response-speed">
    <summary>${icon('Activity',17)}<strong>${tr('Response speed','响应速度')}</strong>
      <span class="speed-preview">${tr('Median ' + preview.label.toLowerCase(),preview.label + '中位数')} <b>${display(preview,stats[preview.field].median)}</b></span>
      <span class="speed-coverage">${coverage}</span>${chevron}</summary>
    <div class="speed-controls">
      ${metrics.length > 1 ? `<div class="speed-metrics segmented" role="group" aria-label="${tr('Speed metric','速度指标')}">${metrics.map(m =>
        `<button data-action="speed-metric" data-speed="${m.id}" aria-pressed="${active === m}">${m.label}</button>`).join('')}</div>` : `<b>${active.label}</b>`}
      <div class="speed-stats" aria-live="polite">
        <span>${tr('Median','中位数')} <b>${display(active,median)}</b></span>
        ${has(p90) ? `<span title="${tr('At least 90% of measured turns took this long or less.', '至少 90% 的有效轮次耗时不超过这个值。')}">P90 <b>${display(active,p90)}</b></span>` : ''}
        ${varies ? `<span>${tr('Slowest', '最慢')} <b>${turnText(slowest.number)}</b></span>` : ''}
      </div>
    </div>
    <p class="note">${active.note}</p>
    <div class="speed-rows">${rows.map(({turn,number,value}) => {
      const link = byId.get(turn.id).calls.length > 0;
      const tag = link ? 'button' : 'div';
      const detail = rate ? `${tokenText(turn.finalAnswerTokens)} / ${duration(turn.finalAnswerDurationMs)}` : time(turn.startedAt);
      const amount = display(active,value);
      return `<${tag} class="speed-row" ${link ? `data-action="trace-turn" data-id="${escape(turn.id)}" aria-label="${turnText(number)} · ${amount} · ${tr('View tool calls','查看工具调用')}"` : ''}>
        <span>${turnText(number)}</span><small>${detail}</small>
        <span class="track" aria-hidden="true"><i style="width:${max ? value / max * 100 : 0}%"></i></span>
        <b>${amount}</b>${link ? chevron : '<span></span>'}
      </${tag}>`;
    }).join('')}</div>
  </details>`;
}

function turnList(d) {
  if (!d.turns.length) return '';
  const byId = new Map(d.turns.map(t=>[t.id,{requests:[],calls:[]}]));
  for (const row of d.usage) byId.get(row.turnId)?.requests.push(row);
  for (const row of d.calls) byId.get(row.turnId)?.calls.push(row);
  return `<section class="turns"><h2>${tr('Turns', '对话轮次')}</h2>${speedAnalysis(d,byId)}${d.turns.map((t,i)=>{
    const {requests,calls}=byId.get(t.id);
    const totals = requests.length && requests.every(r=>has(r.total_tokens)) ? tokenText(requests.reduce((n,r)=>n+r.total_tokens,0)) : '';
    const el=calls.length?'button':'div';
    return `<${el} class="row" ${calls.length?`data-action="trace-turn" data-id="${escape(t.id)}"`:''}>
      <span class="row-text"><strong>${turnText(i+1)} ${t.status==='aborted'?`<small>${tr('Interrupted', '已中断')}</small>`:''}</strong><small>${separator([time(t.startedAt),has(t.durationMs)&&duration(t.durationMs),requests.length && countText(requests.length, 'request', 'requests', '次请求'),calls.length&&countText(calls.length, 'call record', 'call records', '条调用记录')])}</small></span>
      <span class="amount">${totals}</span>${calls.length?chevron:''}</${el}>`;
  }).join('')}</section>`;
}

// The parser emits a small set of fixed Chinese labels alongside command previews.
// Keep both forms searchable so a language change preserves the current results.
const previewLabels = new Map([
  ['读取文件', 'Read file'], ['打开网页', 'Open page'], ['页内查找', 'Find in page'],
  ['网页搜索', 'Web search'], ['搜索', 'Search'], ['搜索仓库', 'Search repositories'],
  ['打开会话面板', 'Open session panel'],
]);
function filteredCalls(d) {
  const query = state.traceTool.trim().toLowerCase();
  return d.calls.filter(c =>
    (!state.traceStatus || c.status===state.traceStatus) &&
    (!state.traceTurn || c.turnId===state.traceTurn) &&
    (!state.traceName || (c.name || c.id)===state.traceName) &&
    (!state.traceSkill || c.skills?.includes(state.traceSkill)) &&
    (!state.scope || (state.scope==='tools'?isTool(c):state.scope==='skills'?c.skills?.length:state.scope===c.category)) &&
    (!query || [c.name,c.preview,previewLabels.get(c.preview),...(c.skills||[])].some(s=>s?.toLowerCase().includes(query))));
}
function traceView(d) {
  const calls = filteredCalls(d), visible = calls.slice(0,state.traceLimit);
  const ids=new Set(d.calls.map(c=>c.id));
  const turns = [...new Set([...d.turns.map(t=>t.id), ...d.calls.map(c=>c.turnId).filter(Boolean)])];
  const tools = d.calls.filter(isTool), other = d.calls.length-tools.length;
  const scopeOptions=[
    ['',tr('All records', '全部记录')], ['tools',tr('Tool executions', '工具执行')], ['skills',tr('Skill reads', '技能读取')],
    ...Object.entries(callGroups).map(([k,[en,zh]])=>[k,tr(en, zh)]),
  ];
  const options=scopeOptions.filter(([k])=>!k || k==='tools' || (k==='skills'?d.calls.some(c=>c.skills?.length):d.calls.some(c=>c.category===k)));
  let group;
  const rows=visible.map(c=>{
    const open=state.expanded.has(c.id);
    const useGroup=c.turnId && c.turnId!==group;
    group=c.turnId;
    const turnHeading=useGroup ? `<h3 class="turn-heading">${turnText(turns.indexOf(c.turnId)+1)}</h3>`:'';
    const parent=c.parentCallId && c.id!==c.parentCallId && ids.has(c.parentCallId);
    const [en, zh] = callGroups[c.category] || callGroups.other;
    const kind = c.name==='untrusted_input' ? tr('Host record', '宿主记录') : tr(en, zh);
    const preview = c.skills?.length ? c.skills.join(tr(', ', '、')) + ' · SKILL.md'
      : tr(previewLabels.get(c.preview) ?? c.preview, c.preview);
    return `${turnHeading}<div class="trace-row">
      <button class="trace-trigger" data-action="expand-call" data-id="${escape(c.id)}" aria-expanded="${open}">
        <time>${time(c.startedAt || c.completedAt || c.recordedAt)}</time>
        <span class="row-text"><strong class="truncate" title="${escape(c.name)}">${parent?icon('CornerDownRight',14):''}${groupIcon(c)}${escape(toolLabel(c))}</strong>
        ${preview ? `<small class="truncate">${escape(preview)}</small>`:''}</span>
        <span class="trace-type">${kind}</span>
        <span class="elapsed">${has(c.durationMs)?`${duration(c.durationMs)}${c.durationSource==='record_interval'?`<small>${tr('Log interval', '记录间隔')}</small>`:''}`:''}</span>
        <span>${statusBadge(c.status)}</span>${chevron}
      </button>
      ${open ? `<div class="trace-detail">${skillDetail(c,d)}${parent ? `<div>${tr('Parent call', '父调用')} <code>${escape(c.parentCallId)}</code></div>`:''}${callBody(c.id)}</div>`:''}
    </div>`;
  }).join('');
  const filter = state.traceSkill || state.traceName;
  return `<section class="trace">
    <div class="filters">${searchInput('trace-search',tr('Search tools or skills', '搜索工具或技能'),state.traceTool)}
      <select id="trace-scope" aria-label="${tr('Call type', '调用分类')}">${options.map(([v,label])=>option(v,label,state.scope)).join('')}</select>
      <select id="trace-status" aria-label="${tr('Call status', '调用状态')}">${option('',tr('All statuses', '全部状态'),state.traceStatus)}${Object.entries(statuses).filter(([k])=>d.calls.some(c=>c.status===k)).map(([v,label])=>option(v,label,state.traceStatus)).join('')}</select>
      ${turns.length ? `<select id="trace-turn" aria-label="${tr('Call turn', '调用轮次')}">${option('',tr('All turns', '全部轮次'),state.traceTurn)}${turns.map((id,i)=>option(id,turnText(i+1),state.traceTurn)).join('')}</select>`:''}
    </div>
    <div class="trace-description">
      <span>${filter ? `<b>${escape(filter)} · </b>`:''}${tr('', '共 ')}${countText(calls.length, 'record', 'records', '条记录')}</span>
      ${filter||state.traceTool||state.traceTurn||state.scope||state.traceStatus?`<button class="link" data-action="reset-trace">${tr('Clear filters', '清除筛选')}</button>`:other ? `<span>${countText(tools.length, 'tool execution', 'tool executions', '次工具执行')} · ${countText(other, 'other record', 'other records', '条编排及其他记录')}</span>`:''}
    </div>
    ${rows||empty(d.calls.length?tr('No matching calls', '没有匹配的调用'):tr('No calls recorded', '没有调用记录'))}
    ${calls.length>visible.length?`<button class="more link" data-action="more-calls">${tr('Show more calls', '显示更多调用')}</button>`:''}
  </section>`;
}
function composition(rows=[]) {
  const max = Math.max(1,...rows.map(c=>c.characters));
  return `<div class="composition">${rows.map(c=>`<div class="row"><span>${escape(categories[c.category]||c.category)}</span><span class="track" aria-hidden="true"><i style="width:${c.characters/max*100}%"></i></span><span>${countText(c.characters, 'character', 'characters', '字符')}</span></div>`).join('')}</div>`;
}
function resourcesView(d) {
  const s=d.session, pct=ratio(s.lastInputTokens,s.contextWindow);
  return `<div class="resources">
    ${has(s.lastInputTokens)?`<section class="window-card"><div class="line-head"><h2>${tr('Latest request input', '最近请求输入')}</h2><b>${pct}</b></div>
      ${pct ? `<div class="track"><i style="width:${Math.min(100,parseFloat(pct))}%"></i></div>` : ''}
      <p class="note">${pct ? `${fmt(s.lastInputTokens)} / ${tokenText(s.contextWindow)} · ${tr('Share of the recorded context window', '占已记录上下文窗口的比例')}` : tokenText(s.lastInputTokens)}</p></section>`:''}
    ${d.events.length? `<section><h2>${tr('Context events', '上下文事件')}</h2>${eventsView(d.events)}</section>`:''}
    ${d.files.length? `<section><h2>${tr('File activity', '文件活动')} <span class="sub">${fmt(d.files.length)}</span></h2>${filesView(d.files)}</section>`:''}
    ${state.fleet?.edges?.length? `<section><h2>${tr('Agent relationships', 'Agent 关系')}</h2>${fleetView()}</section>`:''}
    ${s.composition?.length?`<section><h2>${tr('Text breakdown', '记录文本组成')}</h2>${composition(s.composition)}</section>`:''}
    ${s.totals?`<section><h2>${tr('Token breakdown', 'Token 明细')}</h2>${tokenFields(s.totals)}</section>`:''}
    <section><button class="link" data-action="info">${tr('View session ID and path', '查看会话 ID 与路径')} ${chevron}</button></section></div>`;
}

function messagesView() {
  const page = state.messages;
  const kinds = state.detail.session.composition.map(c => c.category);
  const toolbar = `<div class="trace-toolbar">
    <div class="small">${page ? countText(page.total, 'record', 'records', '条记录') : ''}</div>
    <div class="filters">${searchInput('message-search', tr('Search messages…', '搜索记录内容…'), state.messageSearch)}
      <select id="message-kind" aria-label="${tr('Message type', '记录类型')}">
        ${option('', tr('All types', '全部类型'), state.messageKind)}
        ${kinds.map(k => option(k, categories[k] ?? k, state.messageKind)).join('')}
      </select>
    </div></div>`;
  if (state.messageError) return toolbar + `<div class="error-inline">${escape(localizeError(state.messageError))}</div>`;
  if (!page) return toolbar + `<div class="skeleton">${tr('Loading messages…', '正在读取会话记录…')}</div>`;
  if (!page.messages.length) return toolbar + `<div class="empty"><h2>${tr('No matching messages', '没有匹配的记录')}</h2></div>`;
  return toolbar + `<div class="message-list">${page.messages.map(m => `<details class="message">
    <summary><span class="message-kind">${escape(categories[m.kind] ?? m.kind)}</span>
    <span class="message-preview">${escape(m.toolName ? `${m.toolName} · ` : '')}${escape(m.text.slice(0, 130).replace(/\s+/g, ' '))}</span>
    ${m.timestamp ? `<span class="message-time">${time(m.timestamp)}</span>` : ''}</summary>
    ${m.truncated ? `<small>${tr('Long message truncated.', '长内容已截断。')}</small>` : ''}
    <pre class="message-body">${escape(m.text)}</pre>
  </details>`).join('')}</div>
    ${page.messages.length < page.total ? `<button class="link more" data-action="more-messages">${tr('Load more messages', '加载更多记录')}</button>` : ''}`;
}

function eventsView(events) {
  return `<div class="event-list">${events.map(event => `<div class="event-row">${event.timestamp ? `<time>${date(event.timestamp)}</time>` : '<span></span>'}<span class="event-name">${event.type === 'compaction' ? tr('Context compaction', '上下文压缩') : event.type === 'model_switch' ? tr('Model change', '模型切换') : escape(event.type)}</span><div class="event-body">${event.type === 'model_switch' ? `${escape(event.from)} → ${escape(event.to)}` : escape(event.message)}</div></div>`).join('')}</div>`;
}

function filesView(files) {
  const labels = { read: tr('Read', '读取'), update: tr('Edit', '修改'), add: tr('Add', '新增'), delete: tr('Delete', '删除'), search: tr('Search', '搜索'), list_files: tr('List files', '列出文件') };
  return `<div class="file-list">${files.map(f => `<div class="file-row"><span class="small">${escape(labels[f.operation] ?? f.operation)}</span><span class="file-path mono">${escape(f.path)}</span>${f.timestamp ? `<time class="small">${date(f.timestamp)}</time>` : '<span></span>'}</div>`).join('')}</div>`;
}

function fleetView() {
  const fleet = state.fleet;
  if (!fleet?.edges.length) return '';
  const agents = new Map(fleet.agents.map(a => [a.id, a]));
  const card = id => {
    const a = agents.get(id);
    if (!a) return '';
    return `<button class="agent-card" data-action="open-session" data-id="${escape(a.id)}"><strong>${escape(a.agentNickname ?? a.title)}</strong>${a.agentRole ? `<div class="small">${escape(a.agentRole)}</div>` : ''}${a.model ? `<div class="small"><span class="model">${escape(a.model)}</span></div>` : ''}${a.lastInputTokens !== undefined ? `<div class="small">${tr('Last input', '最近输入')} ${compact(a.lastInputTokens)} ${tr(a.lastInputTokens === 1 ? 'token' : 'tokens', 'Token')}</div>` : ''}</button>`;
  };
  return `<div class="fleet">${fleet.edges.map(e => `<div class="agent-edge">${card(e.from)}<span class="agent-arrow" aria-label="${tr('Parent agent to child agent', '父 Agent 到子 Agent')}">→</span>${card(e.to)}</div>`).join('')}</div>`;
}
