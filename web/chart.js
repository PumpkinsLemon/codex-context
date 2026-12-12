// The chart is indexed by request (not elapsed time). Never join missing observations.
const ratio = (n, d) => Number.isFinite(n) && d > 0 ? (n / d * 100).toFixed(1) + '%' : '';
const shortDay = day => dayLabel(new Date(day));

function chartSection(rows, daily = false) {
  const metrics = {
    total_tokens: tr('Total', '总量'), input_tokens: tr('Input', '输入'),
    output_tokens: tr('Output', '输出'), cached_input_tokens: tr('Cached', '缓存输入'),
  };
  const keys = Object.keys(metrics).filter(key => rows.some(r => r[key] !== undefined));
  if (!keys.length) return '';
  const key = keys.includes(state.metric) ? state.metric : keys[0];
  const count = rows.length;
  const index = rows.findIndex(r => r.id && r.id === state.requestId);
  const caption = daily ? tr('Daily token usage', '每日 Token 用量') : tr('Token usage', 'Token 用量');
  const selected = index < 0 ? null : rows[index];
  return `<section class="trend">
    <div class="line-head"><h2>${caption}${daily ? '' : `<span class="sub">${countText(count, 'request', 'requests', '次请求')}</span>`}</h2>
    <div class="segmented legend" aria-label="${tr('Token metric', 'Token 指标')}">${keys.map(k => `<button data-action="metric" data-key="${k}" aria-pressed="${k === key}">${metrics[k]}</button>`).join('')}</div></div>
    <div class="plotbox" data-metric="${key}" data-period="${daily ? 'day' : 'request'}">
      <div class="plot-area" role="slider" tabindex="0" aria-label="${caption}${tr(', ', '，')}${metrics[key]}" aria-valuemin="1" aria-valuemax="${count}" aria-valuenow="${index >= 0 ? index + 1 : count}">
        <svg class="graph" aria-hidden="true"></svg>
        <div class="probe" hidden><i></i></div><div class="tip" hidden></div>
      </div>
    </div>
    ${selected ? `<div class="readout"><div class="line-head"><strong>${tr('Request', '请求')} #${index + 1} · ${time(selected.timestamp)}</strong><button class="icon" aria-label="${tr('Close request details', '关闭请求详情')}" data-action="unpin">${icon('X')}</button></div>
      ${tokenFields(selected)}${selected.turnId && state.detail.calls.some(c => c.turnId === selected.turnId) ? `<button class="link" data-action="trace-turn" data-id="${escape(selected.turnId)}">${tr('View calls in this turn', '查看本轮调用')} ${icon('ArrowRight',14)}</button>` : ''}</div>` : ''}
  </section>`;
}
function tokenFields(totals = {}) {
  return `<dl class="values">${Object.entries(usageLabels).filter(([k]) => totals[k] !== undefined).map(([k,n]) => `<div><dt>${n}</dt><dd>${fmt(totals[k])}</dd></div>`).join('')}</dl>`;
}
function expandedDays(overview) {
  const { daily } = overview;
  if (!daily.length || (daily.length < 2 && !overview.days)) return daily;
  const byDate = new Map(daily.map(day => [day.day, day]));
  const end = overview.days ? new Intl.DateTimeFormat('sv-SE',{timeZone:overview.timezone}).format(new Date(overview.generatedAt)) : daily.at(-1).day;
  const last = Date.parse(end);
  const first = overview.days ? last - (overview.days - 1) * 86400000 : Date.parse(daily[0].day);
  if (!Number.isFinite(first) || (last - first) / 86400000 > 7300) return daily;
  const days = [];
  for (let t = first; t <= last; t += 86400000) {
    const day = new Date(t).toISOString().slice(0,10);
    days.push(byDate.get(day) || { day });
  }
  return days;
}
let resizePlot;
function mountPlot() {
  resizePlot?.disconnect();
  const box = document.querySelector('.plotbox');
  if (!box) return;
  const daily = box.dataset.period === 'day';
  const rows = daily ? expandedDays(state.overview) : state.detail.usage;
  const n = rows.length;
  const key = box.dataset.metric;
  const area = box.querySelector('.plot-area');
  const svg = box.querySelector('svg');
  const probe = box.querySelector('.probe');
  const tip = box.querySelector('.tip');
  const pinned = rows.findIndex(r => r.id && r.id === state.requestId);
  let active = pinned >= 0 ? pinned : n-1;
  const high = rows.reduce((m,r) => Math.max(m, r[key] ?? 0), 1);
  const unit = 10 ** Math.floor(Math.log10(high / 3));
  const step = Math.max(1, Math.ceil(high / (3 * unit)) * unit);
  const max = step * 3;
  const pos = i => daily || n === 1 ? (i + 0.5)/n : i/(n-1);
  const fraction = i => 1 - rows[i][key]/max;
  const turnNumbers = new Map(daily ? [] : state.detail.turns.map((t,i)=>[t.id,i+1]));
  const label = i => {
    if (daily) return new Date(rows[i].day).toLocaleDateString(language, { dateStyle: 'medium', timeZone: 'UTC' });
    const turn = turnNumbers.get(rows[i].turnId);
    return (turn ? turnText(turn) + ' · ' : '') + tr('Request #', '请求 #') + (i+1);
  };
  const value = i => rows[i][key] === undefined ? tr('No data', '未记录') : tokenText(rows[i][key]);
  area.setAttribute('aria-valuemax', n);
  const report = i => {
    area.setAttribute('aria-valuenow', i + 1);
    area.setAttribute('aria-valuetext', label(i) + ' · ' + value(i));
  };
  function show(i) {
    active = Math.min(Math.max(i,0), n-1);
    const r = rows[active], x = pos(active);
    report(active);
    tip.hidden = false;
    tip.innerHTML = `<span>${label(active)}${r.timestamp ? ' · ' + time(r.timestamp) : ''}</span><strong>${value(active)}</strong>`;
    const width = area.clientWidth;
    const left = x * width;
    const offset = left + tip.offsetWidth + 14 <= width ? left + 12 : left - tip.offsetWidth - 12;
    tip.style.left = Math.max(0, Math.min(width - tip.offsetWidth, offset)) + 'px';
    probe.hidden = false;
    probe.style.left = left + 'px';
    probe.firstChild.hidden = r[key] === undefined;
    if (r[key] !== undefined) probe.firstChild.style.top = fraction(active) * 100 + '%';
  }
  function hide() {
    tip.hidden = true;
    probe.hidden = true;
    if (pinned >= 0) show(pinned);
    else report(n-1);
  }
  function draw() {
    const w = area.clientWidth, h = area.clientHeight;
    if (!w || !h) return;
    const x = i => +(pos(i) * w).toFixed(2);
    const y = i => +(fraction(i) * h).toFixed(2);
    const axis = [0,1,2,3].map(j => `<path class="gridline" d="M0 ${h*j/3}H${w}"/><text x="${w+10}" y="${h*j/3 + 4}">${compact(step*(3-j))}</text>`).join('');
    const ticks = Math.min(n, Math.max(2, Math.floor(w / 73) + 1));
    const labels = Array.from({length:ticks},(_,j) => {
      const i = n === 1 ? 0 : Math.round(j * (n-1) / (ticks-1));
      const align = pos(i) * w < 18 ? 'start' : pos(i) * w > w-18 ? 'end' : 'middle';
      return `<text text-anchor="${align}" x="${x(i)}" y="${h+22}">${daily ? shortDay(rows[i].day) : '#' + (i+1)}</text>`;
    }).join('');
    let boundaries = '';
    // Label a turn boundary only when the visible groups have room for every label.
    if (!daily && turnNumbers.size > 1 && rows.every(r=>turnNumbers.has(r.turnId))) {
      const starts = rows.flatMap((r,i) => i && r.turnId !== rows[i-1].turnId ? [i] : []);
      const offsets = [0,...starts.map(i=>(x(i-1)+x(i))/2),w];
      if (starts.length && offsets.slice(1).every((v,i) => v-offsets[i] >= 78)) {
        boundaries = [0,...starts].map((i,j) => {
          const left = offsets[j];
          const line = j ? `<path class="boundary" d="M${left} 0V${h}"/>` : '';
          const mid = (offsets[j]+offsets[j+1])/2;
          return line + `<text x="${mid}" y="-9" text-anchor="middle">${turnText(turnNumbers.get(rows[i].turnId))}</text>`;
        }).join('');
      }
    }
    box.classList.toggle('grouped', !!boundaries);
    let marks = '';
    if (daily) {
      const bw = Math.min(38, w / n * 0.61);
      marks = rows.map((r,i) => r[key] === undefined ? '' : `<rect x="${x(i)-bw/2}" width="${bw}" y="${y(i)}" height="${h-y(i)}" rx="${Math.min(5,bw/3)}" fill="var(--accent)"/>`).join('');
    } else {
      let start = 0;
      for (let i=0;i<n;i++) {
        if (rows[i][key] === undefined) { start = i+1; continue; }
        if (rows[i+1]?.[key] !== undefined) continue;
        const path = rows.slice(start,i+1).map((_,j) => `${j===0?'M':'L'}${x(start+j)} ${y(start+j)}`).join('');
        marks += `<path d="${path}V${h}H${x(start)}Z" fill="url(#usage-fade)"/><path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${x(i)}" cy="${y(i)}" r="4.5" stroke="var(--bg)" stroke-width="2" fill="var(--accent)"/>`;
        start = i+1;
      }
    }
    svg.innerHTML = `<defs><linearGradient id="usage-fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--accent)" stop-opacity=".22"/><stop offset="100%" stop-color="var(--accent)" stop-opacity=".02"/></linearGradient></defs>${axis}${labels}${boundaries}${marks}`;
    if (!tip.hidden) show(active); else hide();
  }
  const indexAt = e => {
    const rect = area.getBoundingClientRect();
    const f = Math.max(0,Math.min(1,(e.clientX - rect.left) / rect.width));
    return daily ? Math.min(n-1, Math.floor(f*n)) : Math.round(f*(n-1));
  };
  function pick(i) {
    if (daily) { show(i); return; }
    state.requestId = rows[i].id === state.requestId ? undefined : rows[i].id;
    render();
    document.querySelector('.plot-area')?.focus({ preventScroll:true });
  }
  area.onpointermove = e => show(indexAt(e));
  area.onpointerleave = hide;
  area.onclick = e => pick(indexAt(e));
  area.onblur = hide;
  area.onkeydown = e => {
    if (e.key === 'Enter' || e.key === ' ') pick(active);
    else if (e.key === 'Home') show(0);
    else if (e.key === 'End') show(n-1);
    else if (e.key === 'Escape') {
      state.requestId = undefined; render(); root.querySelector('.plot-area')?.focus({preventScroll:true});
    }
    else if (['ArrowLeft','ArrowDown','ArrowRight','ArrowUp'].includes(e.key)) show(active + (['ArrowRight','ArrowUp'].includes(e.key) ? 1 : -1));
    else return;
    e.preventDefault();
  };
  resizePlot = new ResizeObserver(draw);
  resizePlot.observe(area);
  draw();
}
