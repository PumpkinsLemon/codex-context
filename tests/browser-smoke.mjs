// Optional browser QA. Use a local Playwright installation or point
// CONTEXT_PLAYWRIGHT_MODULE to its index.mjs and CONTEXT_CHROME_BIN to Chrome.
import assert from 'node:assert/strict';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createFixtureHome, ROOT_ID, EMPTY_ID, record, lines, timeAt } from './fixtures.mjs';
import { SessionStore } from '../server/store.mjs';
import { startDashboard } from '../server/http.mjs';
import { createToolHandler } from '../server/tools.mjs';
import { appDocument } from '../server/view.mjs';

const { chromium } = await import(process.env.CONTEXT_PLAYWRIGHT_MODULE || 'playwright');
const fixture = await createFixtureHome();
const desktop = { width: 1440, height: 1000 };
const mobile = { width: 375, height: 812 };
const errors = [];
const session = id => `[data-action="open-session"][data-id="${id}"]`;
const call = id => `[data-action="expand-call"][data-id="${id}"]`;
const tab = (scope, id) => scope.locator(`[data-tab="${id}"]:visible`).first().click();
const home = page => page.getByRole('button', { name: 'Codex Context 首页' }).first().click();
const waitCount = (page, selector, count) => page.waitForFunction(
  ([selector, count]) => document.querySelectorAll(selector).length === count, [selector, count],
);
const ink = scope => scope.locator('body').evaluate(el => getComputedStyle(el).color);
const screenshot = (page, name) => page.screenshot({
  path: fileURLToPath(new URL(`../artifacts/qa-${name}.png`, import.meta.url)),
  fullPage: true, animations: 'disabled',
});

async function checkWidth(scope, name) {
  const [actual, width] = await scope.locator('html').evaluate(el => [
    Math.max(el.scrollWidth, el.ownerDocument.body.scrollWidth), el.clientWidth,
  ]);
  assert.ok(actual <= width + 1, `${name} overflows horizontally (${actual} > ${width})`);
}

let dashboard, browser;
try {
  // The skill read is a native command record. Neither this nor the hostile
  // markup below reads files or sends a command to a real shell.
  await appendFile(fixture.filename(ROOT_ID), lines([
    record('event_msg', {
      type: 'item_completed', turn_id: 'turn-2',
      started_at_ms: Date.parse(timeAt(15)), completed_at_ms: Date.parse(timeAt(16)),
      item: {
        type: 'CommandExecution', id: 'skill-read', command: ['/bin/zsh', '-lc', 'cat /workspace/atlas/.agents/skills/debug-build/SKILL.md'],
        status: 'completed', exit_code: 0, aggregated_output: 'Inspect compiler diagnostics first.',
      },
    }, 20),
    record('response_item', {
      type: 'message', id: 'untrusted-markup', role: 'assistant',
      content: [{ text: '<img src=x onerror="window.__injected=true">' }],
    }, 21),
  ]));
  const store = new SessionStore({ home: fixture.home, now: () => new Date('2026-10-23T09:00:00Z') });
  dashboard = await startDashboard(store);
  browser = await chromium.launch({ headless: true, ...(process.env.CONTEXT_CHROME_BIN ? { executablePath: process.env.CONTEXT_CHROME_BIN } : {}) });
  const page = await browser.newPage({ viewport: desktop, colorScheme: 'light' });
  page.setDefaultTimeout(8_000);
  page.on('pageerror', error => errors.push(error.message));
  await mkdir(new URL('../artifacts/', import.meta.url), { recursive: true });
  await page.goto(dashboard.url);
  await waitCount(page, '.session-card', 3);
  assert.match(await page.locator('.stats').first().innerText(), /2,?750/);
  assert.equal(await page.locator('[data-action="theme"]').count(), 0);
  const lightInk = await ink(page);
  await screenshot(page, 'overview-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await screenshot(page, 'overview-dark');
  const darkInk = await ink(page);
  assert.notEqual(darkInk, lightInk, 'Browser did not respond to a system appearance change');

  await page.locator('#session-search').fill('构建诊断');
  await waitCount(page, '.session-card', 1);
  await page.locator(session(ROOT_ID)).first().waitFor();
  await page.locator('#session-search').fill('');
  await waitCount(page, '.session-card', 3);
  await page.locator(session(ROOT_ID)).first().click();
  await page.locator('.session-meta').first().waitFor();
  await page.locator('[data-action="skill"]').first().waitFor();
  await screenshot(page, 'session-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await screenshot(page, 'session-light');
  await tab(page, 'resources');
  await page.getByText('src/main.js', { exact: false }).first().waitFor();
  await page.getByText(/Inspector|检查导出/).first().waitFor();
  await tab(page, 'trace');
  await page.locator(call('call-b')).click();
  await page.locator('.trace-detail pre').filter({ hasText: 'Build failed: missing export' }).waitFor();
  assert.match(await page.locator('.trace-detail').first().innerText(), /exit\s*1|退出码\D*1/i);
  await page.locator('#trace-status').selectOption('error');
  await waitCount(page, '.trace-row', 1);
  assert.ok(await page.locator(call('call-b')).isVisible());
  await page.locator('#trace-status').selectOption('');
  await page.locator(call('skill-read')).waitFor();
  await page.locator('#trace-search').fill('exec_command');
  await page.locator(call('call-d')).waitFor({ state: 'hidden' });
  await page.locator(call('skill-read')).waitFor();
  await page.locator('#trace-search').fill('');
  await page.locator(call('call-d')).waitFor();

  await tab(page, 'overview');
  await page.locator('.stat[data-action="info"]').click();
  const info = page.getByRole('dialog', { name: '会话信息' });
  await info.waitFor();
  assert.ok((await info.innerText()).includes(ROOT_ID));
  await page.keyboard.press('Escape');
  await info.waitFor({ state: 'hidden' });

  const plot = page.locator('.plot-area');
  await plot.press('Home');
  assert.equal(await plot.getAttribute('aria-valuenow'), '1');
  await plot.press('ArrowRight');
  assert.equal(await plot.getAttribute('aria-valuenow'), '2');
  await plot.press('Enter');
  const readout = page.locator('.readout');
  const selected = await readout.innerText();
  assert.match(selected, /请求 #2\b/);
  await page.locator('[data-action="metric"][data-key="output_tokens"]').click();
  await page.locator('.plotbox[data-metric="output_tokens"]').waitFor();
  assert.equal(await readout.innerText(), selected);
  await readout.locator('[data-action="trace-turn"]').click();
  assert.equal(await page.locator('#trace-turn').inputValue(), 'turn-2');
  await waitCount(page, '.trace-row', 2);
  assert.ok(await page.locator(call('call-d')).isVisible());
  assert.ok(await page.locator(call('skill-read')).isVisible());

  await tab(page, 'overview');
  await page.locator('[data-action="errors"]').click();
  await waitCount(page, '.trace-row', 1);
  assert.equal(await page.locator('#trace-status').inputValue(), 'error');
  assert.equal(await page.locator(call('call-b')).getAttribute('aria-expanded'), 'true');
  await page.locator('.trace-detail pre').filter({ hasText: 'Build failed: missing export' }).waitFor();

  // Start with a fresh deep link so previous trace selections cannot supply
  // the drill-down result, even if the list keeps state between tabs.
  assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('session'), ROOT_ID);
  await page.reload();
  await page.locator('[data-action="skill"]:visible').first().click();
  await page.locator('.trace-detail pre').filter({ hasText: 'debug-build/SKILL.md' }).waitFor();
  await waitCount(page, '.trace-row', 1);
  await screenshot(page, 'skill');
  assert.match(await page.locator('.impact').innerText(), /单独读取技能文件/);
  assert.match(await page.locator('.impact').innerText(), /o200k_base/);
  assert.match(await page.locator('.impact').innerText(), /同轮下一次请求 #2/);
  await page.locator('.impact [data-action=request]').click();
  assert.match(await page.locator('.readout').innerText(), /请求 #2/);
  await tab(page,'trace');
  for (const viewport of [mobile, { width: 320, height: 680 }, { width: 768, height: 1024 }]) {
    await page.setViewportSize(viewport);
    await checkWidth(page, `Trace at ${viewport.width}`);
    if (viewport.width === mobile.width) await screenshot(page, 'mobile-trace');
  }
  await page.setViewportSize(mobile);
  await tab(page, 'messages');
  await page.locator('.message').first().waitFor();
  await page.locator('#message-search').fill('onerror');
  await waitCount(page, '.message', 1);
  await page.locator('.message summary').click();
  assert.match(await page.locator('.message-body').innerText(), /<img src=x/);
  assert.equal(await page.evaluate(() => window.__injected), undefined);
  await checkWidth(page, 'Mobile transcript');
  await tab(page, 'overview');
  await page.locator('[data-action="skill"]').first().waitFor();
  await checkWidth(page, 'Mobile session');
  await screenshot(page, 'mobile-session');
  await page.setViewportSize(desktop);
  await home(page);
  await page.locator(session(EMPTY_ID)).first().click();
  await page.locator('.session-meta').first().waitFor();
  assert.equal(await page.locator('.window-card').count(), 0);
  assert.equal(await page.locator('.trace-row, [data-action="skill"]').count(), 0);
  assert.equal(await ink(page), lightInk);
  await screenshot(page, 'empty');

  const totalOnlyId = '00000000-0000-4000-8000-000000000005';
  await writeFile(fixture.filename(totalOnlyId), lines([
    record('session_meta', { id: totalOnlyId, cwd: '/workspace/total-only' }),
    record('token_usage_record', { response_id: 'total-only-1', thread_id: totalOnlyId, usage: { total_tokens: 200 }, thread_token_usage: { total_tokens: 200 } }, 22),
  ]));
  await store.scan(true);
  await home(page);
  await page.locator('#project-filter option[value="/workspace/total-only"]').waitFor({ state: 'attached' });
  await page.locator('#project-filter').selectOption('/workspace/total-only');
  await waitCount(page, '.session-card', 1);
  await page.locator(session(totalOnlyId)).first().waitFor();
  assert.match(await page.locator('.stats').first().innerText(), /200/);
  assert.doesNotMatch(await page.locator('.stats, .legend').allInnerTexts().then(v => v.join(' ')), /输入|输出|缓存/);

  // Exercise the actual postMessage resource without the HTTP renderer.
  const host = await browser.newPage({ viewport: desktop, colorScheme: 'light' });
  host.setDefaultTimeout(8_000);
  host.on('pageerror', error => errors.push(error.message));
  const callTool = createToolHandler(store);
  const proxied = [];
  await host.exposeFunction('callLocalTool', async (name, args, metadata) => {
    proxied.push(name);
    return callTool(name, args, metadata);
  });
  const { html } = await appDocument();
  await host.setContent('<iframe id="view" style="border:0;width:100%;height:950px"></iframe>');
  await host.evaluate(({ html, sessionId }) => {
    const frame = document.getElementById('view');
    window.addEventListener('message', async event => {
      if (event.source !== frame.contentWindow) return;
      const message = event.data;
      const reply = result => frame.contentWindow.postMessage({ jsonrpc: '2.0', id: message.id, result }, '*');
      if (message.method === 'ui/initialize') reply({ protocolVersion: '2026-01-26', hostInfo: { name: 'Codex Desktop', version: '26.1022.11436' }, hostCapabilities: { serverTools: {} }, hostContext: { theme: 'dark' } });
      else if (message.method === 'ui/notifications/initialized') {
        frame.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: {} } }, '*');
        const data = await window.callLocalTool('context_panel', {}, { 'openai/threadId': sessionId });
        frame.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { content: [], structuredContent: data } }, '*');
      } else if (message.method === 'tools/call') {
        const data = await window.callLocalTool(message.params.name, message.params.arguments);
        reply({ content: [], structuredContent: data });
      }
    });
    frame.srcdoc = html;
  }, { html, sessionId: ROOT_ID });
  const view = host.frameLocator('#view');
  await view.locator('.session-meta').first().waitFor();
  await view.getByText('构建诊断', { exact: false }).first().waitFor();
  assert.equal(await ink(view), darkInk, 'MCP host appearance should override browser preference');
  assert.equal(proxied.filter(name => name === 'context_panel').length, 1);
  assert.equal(proxied.includes('context_overview'), false, 'Thread opening must not query unrelated sessions');
  await screenshot(host, 'mcp-dark');
  await host.evaluate(() => document.querySelector('#view').contentWindow.postMessage({
    jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: { theme: 'light' },
  }, '*'));
  await host.setViewportSize({ width: 420, height: 980 });
  await view.locator('.skills .skill-row').waitFor();
  const positions = await view.locator('.skills, .plotbox').evaluateAll(els=>els.map(el=>el.getBoundingClientRect().top));
  assert.equal(positions.length,2);
  assert.ok(positions[0]<positions[1], 'In a narrow panel skill reads precede the trend');
  await view.getByRole('button', { name: '刷新数据' }).first().click();
  await tab(view, 'trace');
  await view.locator(call('call-b')).click();
  await view.locator('.trace-detail pre').filter({ hasText: 'Build failed: missing export' }).waitFor();
  await checkWidth(view, 'MCP narrow panel');
  assert.equal(await ink(view), lightInk);
  assert.ok(proxied.includes('context_session'));
  assert.ok(proxied.includes('context_trace'));
  await screenshot(host, 'mcp-light');
  assert.deepEqual(errors, []);
  console.log('Browser QA passed: session navigation, skill reads, trace filters, message safety, sparse data, responsive layouts, OS and MCP theme changes, MCP handshake and tool proxy.');
} finally {
  await browser?.close();
  await dashboard?.close();
  await fixture.cleanup();
}
