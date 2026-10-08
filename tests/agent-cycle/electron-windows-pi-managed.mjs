import { _electron, expect } from '@playwright/test';
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// Reuses the existing built Research Room / trusted-window acceptance path.
// Only folder selection is injected. The model endpoint is explicitly synthetic.
const root = resolve(import.meta.dirname, '../..');
const area = await mkdtemp(join(root, '.tmp/agent-cycle/windows-pi-managed-ui-'));
const project = join(area, '合成多步研究'); await mkdir(project);
const report = { passed: false, stage: 'launch', evidence: 'built_electron_independent_pi_0.99.1_local_synthetic', requests: [], screenshots: [], errors: [] };
let hold = false, held, fixtureError;
const server = createServer(async (req, res) => {
  try {
    let text = ''; for await (const bytes of req) text += bytes;
    assert.equal(req.headers.authorization, 'Bearer synthetic-ui-engineering-key');
    const body = JSON.parse(text); report.requests.push(body);
    assert.deepEqual(body.tools.map(t => t.function.name), ['read_source', 'source_statistics', 'save_candidate', 'submit_opinion']);
    const task = JSON.parse(body.messages.find(m => m.role === 'user').content);
    const results = body.messages.filter(m => m.role === 'tool');
    const source = task.materials[0];
    if (hold && results.length) { held = res; return; }
    let name, args;
    if (!results.length) { name = 'read_source'; args = { artifactId: source.artifactId, revisionId: source.revisionId, fragmentId: source.fragmentIds[0], offset: 0, limit: 6000 }; }
    else {
      const read = JSON.parse(results[0].content);
      assert.ok(read.text.includes('不能证明因果')); assert.ok(read.sourceRef.locator);
      if (results.length === 1) { name = 'source_statistics'; args = { artifactId: source.artifactId, revisionId: source.revisionId, fragmentId: source.fragmentIds[0] }; }
      else {
        assert.ok(JSON.parse(results[1].content).words > 0);
        args = { name: results.length === 2 ? '合成多步候选.md' : '合成多步意见.md', text: `合成工程核查：${read.text}\n来源：${read.sourceKey}。仅用于工程验证。`, rootHandle: task.candidateRootHandle, sources: [read.sourceKey] };
        if (results.length === 2) name = 'save_candidate';
        else if (results.length === 3) { name = 'submit_opinion'; args = { ...args, verdict: 'not_supported', publicReason: '合成来源没有随机分配，不能支持因果推断。' }; }
      }
    }
    const call = name ? [{ index: 0, id: `call-${results.length}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] : null;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunk = (delta, finish) => `data: ${JSON.stringify({ id: 'synthetic-ui', object: 'chat.completion.chunk', model: 'synthetic-model', created: 1, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    res.write(chunk(call ? { tool_calls: call } : { content: '合成多步成果已保存，等待用户审议。' }, null));
    res.write(chunk({}, call ? 'tool_calls' : 'stop'));
    res.end(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 20, completion_tokens: 20, total_tokens: 40 } })}\n\ndata: [DONE]\n\n`);
  } catch (error) { fixtureError = String(error); res.destroy(); }
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const options = { chromiumSandbox: true, executablePath: createRequire(join(root, 'apps/desktop/package.json'))('electron'), args: [join(root, 'apps/desktop'), `--user-data-dir=${join(area, 'profile')}`], env };
let app, page;
const shutdown = async () => { app?.process().kill(); await app?.close().catch(() => {}); };
const launch = async () => { app = await _electron.launch(options); page = await app.firstWindow(); page.setDefaultTimeout(20000); await page.waitForFunction(() => Boolean(window.sestinaDesktop)); page.on('pageerror', e => report.errors.push(e.message)); };
const shot = async (name, target = page) => {
  // capturePage can return the preceding compositor frame immediately after
  // navigation/scroll. Wait for the actual rendered state before visual QA.
  await target.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await target.waitForTimeout(150);
  const png = await app.evaluate(async ({ BrowserWindow }, url) => (await BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === url).capturePage()).toPNG().toString('base64'), target.url());
  const path = join(area, `${name}.png`); await writeFile(path, Buffer.from(png, 'base64')); report.screenshots.push(path);
};
const read = (action, input) => page.evaluate(async ({ action, input }) => {
  const session = (await window.sestinaDesktop.methods.kernelStatus()).value;
  const result = await window.sestinaDesktop.commands[action]({ action, projectId: session.projectId, sessionGeneration: session.sessionGeneration, ...(action === 'read' ? { reviewId: input } : input ? { input } : {}) });
  if (!result.ok) throw Error(JSON.stringify(result.error)); return result.value;
}, { action, input });
const pick = async () => { await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project); await page.getByRole('button', { name: '选择文件夹', exact: true }).click(); };
const trusted = async (trigger, required, name, cancel = false, next = false) => {
  const pending = app.waitForEvent('window'); await trigger(); const modal = await pending; await modal.waitForURL(/trusted-preview\.html$/);
  for (const text of required) await expect(modal.locator('pre')).toContainText(text);
  assert.equal(await modal.evaluate(() => typeof window.sestinaDesktop), 'undefined'); await shot(name, modal);
  const following = next ? app.waitForEvent('window') : undefined;
  await modal.locator(cancel ? '#cancel' : '#confirm').click(); await expect.poll(() => modal.isClosed()).toBe(true); return following;
};
const saveTask = async goal => {
  const input = page.getByLabel('待核查论断或任务目标', { exact: true });
  if (!(await input.isVisible())) await page.getByText('建立新的研究任务或调整材料选择', { exact: true }).click();
  await input.fill(goal); await page.getByRole('group', { name: '建立任务', exact: true }).getByLabel('合成来源.md · 当前版本', { exact: true }).check();
  await page.getByLabel('请求授权方式', { exact: true }).selectOption('delegated_task');
  if (!report.runId) { await page.getByLabel('请求授权方式', { exact: true }).scrollIntoViewIfNeeded(); await shot('mode-selection'); }
  await page.getByRole('button', { name: '保存任务草稿', exact: true }).click();
  await expect.poll(async () => (await read('agent_list')).some(r => r.goal === goal)).toBe(true);
  return (await read('agent_list')).find(r => r.goal === goal);
};
try {
  await launch(); await pick(); await page.getByText('在此文件夹创建项目', { exact: true }).click();
  await page.getByLabel('项目名称', { exact: true }).fill('Windows Pi 多步合成验收'); await page.getByRole('checkbox').check(); await page.getByRole('button', { name: '创建项目', exact: true }).click();
  report.stage = 'material'; await page.getByRole('button', { name: '材料与来源', exact: true }).click();
  await page.getByLabel('名称（粘贴文本请带 .txt 或 .md）').fill('合成来源.md'); await page.getByLabel('内容', { exact: true }).fill('合成观察研究：120 名参与者，没有随机分配，只观察到相关关系，不能证明因果。');
  await page.getByRole('button', { name: '保存候选', exact: true }).click(); await page.getByRole('button', { name: '准备采纳审议', exact: true }).click();
  await trusted(() => page.getByRole('button', { name: '确认并保存', exact: true }).click(), ['合成来源.md'], 'material');
  await page.getByRole('button', { name: '研究任务', exact: true }).click(); await page.getByText('外部助手接入与能力', { exact: true }).click();
  await page.getByRole('button', { name: '发现本机入口', exact: true }).click();
  const card = page.getByRole('region', { name: 'Pi CLI', exact: true });
  await card.getByRole('button', { name: '选择用于候选交接', exact: true }).click();
  await page.getByLabel('可选：指定已安装可执行文件（用于连接探测）', { exact: true }).fill(join(root, 'apps/desktop/dist/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js'));
  await trusted(() => card.getByRole('button', { name: '探测可用协议（不调用模型）', exact: true }).click(), ['pi-cli'], 'probe');
  await expect(card).toContainText('运行时可用，认证未配置', { timeout: 45000 });
  await card.getByText('本次会话的网络与 API 凭证', { exact: true }).click(); await card.getByLabel('允许一个明确接收方（或本地合成服务）', { exact: true }).check();
  await card.getByLabel('接收方来源（不含路径）', { exact: true }).fill(origin); await card.getByLabel('请求模型标识（实际模型未经核验）', { exact: true }).fill('synthetic-model');
  await card.getByLabel('在独立原生窗口输入自己的 API 密钥（当前联网配方必需）', { exact: true }).check();
  const key = await trusted(() => card.getByRole('button', { name: '原生确认后使用此会话配置', exact: true }).click(), [origin, '本地合成工程服务'], 'session', false, true);
  await key.waitForURL(/trusted-preview\.html$/); await key.getByLabel('API 密钥', { exact: true }).fill('synthetic-ui-engineering-key'); await key.locator('#confirm').click();
  await expect(card).toContainText('可运行（任务须批准）', { timeout: 90000 }); await card.getByRole('button', { name: '选为任务执行 Host（需单独授权与能力核验）', exact: true }).click();
  report.stage = 'multistep'; const run = await saveTask('根据工具结果继续核查合成因果论断'); report.runId = run.id;
  assert.equal((await read('agent_preview', { runId: run.id })).outboundRequest, null);
  await shot('mode-and-scope');
  const approve = () => page.getByRole('button', { name: '批准任务范围', exact: true }).click();
  await trusted(approve, ['未来请求正文并未逐字预审', 'maxTokens', origin], 'declined', true); assert.equal(report.requests.length, 0);
  await trusted(approve, ['未来请求正文并未逐字预审', 'maxTokens', origin, 'read_source'], 'approved');
  await page.getByRole('button', { name: '开始任务', exact: true }).click();
  await expect.poll(async () => (await read('agent_read', { runId: run.id })).run.status, { timeout: 60000 }).toBe('completed');
  assert.equal(fixtureError, undefined); assert.equal(report.requests.length, 5); await page.getByRole('button', { name: '研究任务', exact: true }).click(); await page.getByRole('button', { name: run.goal + ' · 候选已备齐', exact: true }).click(); await page.getByRole('button', {name:'进入审议',exact:true}).first().scrollIntoViewIfNeeded(); await shot('completed');
  const detail = await read('agent_read', { runId: run.id }); assert.equal(detail.budget.requests, 5); assert.equal(detail.budget.tools, 4);
  await page.getByRole('button', { name: '进入审议', exact: true }).first().click(); await page.waitForURL(/\/project\/reviews\/[^/]+$/);
  const reviewId = decodeURIComponent(new URL(page.url()).pathname.split('/').at(-1)); report.reviewId = reviewId;
  assert.equal((await read('read', reviewId)).review.status, 'draft'); await shot('review');
  report.stage = 'cancel-after-tool'; await page.getByRole('button', { name: '研究任务', exact: true }).click(); await page.getByText('外部助手接入与能力', { exact: true }).click(); await page.getByRole('button', { name: '发现本机入口', exact: true }).click(); await page.getByRole('region', { name: 'Pi CLI', exact: true }).getByRole('button', { name: '选为任务执行 Host（需单独授权与能力核验）', exact: true }).click(); hold = true;
  const interrupted = await saveTask('合成多步取消：读取之后停止'); report.interruptedId = interrupted.id;
  await trusted(approve, ['未来请求正文并未逐字预审'], 'cancel-scope'); await page.getByRole('button', { name: '开始任务', exact: true }).click();
  await expect.poll(() => report.requests.length, { timeout: 60000 }).toBe(7); await page.getByRole('button', { name: '取消任务', exact: true }).click();
  await expect.poll(async () => (await read('agent_read', { runId: interrupted.id })).run.status, { timeout: 45000 }).toBe('uncertain'); await shot('unknown-after-cancel');
  await shutdown(); await launch(); await pick(); await page.getByRole('button', { name: '打开项目', exact: true }).click();
  await expect.poll(async () => (await page.evaluate(() => window.sestinaDesktop.methods.kernelStatus())).value?.projectId).toBeTruthy();
  assert.equal((await read('agent_read', { runId: interrupted.id })).budget.requests, 2); assert.equal((await read('agent_read', { runId: interrupted.id })).budget.usageUnknown, true);
  assert.equal((await read('read', reviewId)).review.status, 'draft'); assert.equal(report.requests.length, 7);
  report.stage = 'appearance'; await page.getByRole('button', { name: '研究任务', exact: true }).click();
  await page.getByRole('button', { name: `${run.goal} · 候选已备齐`, exact: true }).click();
  for (const en of [false, true]) {
    await page.getByRole('button', { name: en ? 'EN' : '中文', exact: true }).click();
    for (const [theme, zh, english] of [['light', '浅色', 'Light'], ['dark', '深色', 'Dark'], ['high_contrast', '高对比', 'High contrast']]) {
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 1000), theme === 'high_contrast' ? 1100 : 1440);
      await page.getByRole('button', { name: en ? 'Appearance' : '外观', exact: true }).click(); await page.getByRole('radio', { name: en ? english : zh, exact: true }).check(); await page.getByRole('button', { name: en ? 'Apply appearance' : '应用外观', exact: true }).click();
      await page.evaluate(() => document.documentElement.style.fontSize = '200%');
      const scopeText = page.getByRole('region', { name: en ? 'Host execution authorization' : 'Host 执行授权', exact: true });
      await expect(scopeText).toContainText(en ? 'Managed multi-step mode may continue' : '受管多步模式可根据');
      await expect(scopeText).not.toContainText(en ? 'Sends the previewed body once' : '只发送已预览的正文一次');
      await scopeText.locator('p').first().evaluate(el => el.scrollIntoView({ block: 'start' }));
      await shot(`${en ? 'en' : 'zh'}-${theme}-200`); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.getByRole('button', { name: en ? 'Open Review' : '进入审议', exact: true }).first().focus(); await page.keyboard.press('Tab'); assert.ok(await page.evaluate(() => document.activeElement !== document.body));
      await page.evaluate(() => document.documentElement.style.fontSize = '');
    }
  }
  assert.deepEqual(report.errors, []); assert.equal(report.requests.length, 7); report.passed = true; report.stage = 'complete';
} catch (error) { report.failure = String(error); report.fixtureError = fixtureError; if (page && !page.isClosed()) { report.visibleFailure = await page.locator('body').innerText().catch(() => 'unavailable'); await shot('failure').catch(() => {}); } throw error; }
finally { await writeFile(join(area, 'report.json'), JSON.stringify(report, null, 2)); await shutdown(); held?.destroy(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await writeFile(join(area, 'report.json'), JSON.stringify(report, null, 2)); console.log(join(area, 'report.json')); }
