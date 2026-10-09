import { _electron, expect } from '@playwright/test';
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, mkdtemp, writeFile, readFile, lstat, cp } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { transform } from 'esbuild';
import { join, resolve, dirname, relative, sep, isAbsolute } from 'node:path';

// Reuses the existing built Research Room / trusted-window acceptance path.
// Only folder selection is injected. The model endpoint is explicitly synthetic.
const root = resolve(import.meta.dirname, '../..');
const area = await mkdtemp(join(root, '.tmp/agent-cycle/windows-pi-team-ui-'));
let project = join(area, '合成多步研究'); await mkdir(project);
const report = { passed: false, stage: 'launch', evidence: 'built_electron_independent_pi_0.99.1_local_synthetic', requests: [], screenshots: [], errors: [] };
const installedExecutable = process.env.SESTINA_TEST_INSTALLED_EXECUTABLE && resolve(process.env.SESTINA_TEST_INSTALLED_EXECUTABLE);
const installedResources = installedExecutable && join(dirname(installedExecutable), 'resources');
const piRuntimeRoot = installedResources && join(installedResources, 'native', 'windows-pi');
const piEntry = installedExecutable ? join(piRuntimeRoot,'node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js') : join(root,'apps/desktop/dist/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js');
report.evidence = installedExecutable ? 'actual_installed_electron_real_pi_team_synthetic_only' : 'built_electron_real_pi_team_synthetic_only';
report.installedExecutable = installedExecutable;
report.verificationScriptSha256 = createHash('sha256').update(await readFile(import.meta.filename)).digest('hex');
report.appearance = [];
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
report.installedExecutable = installedExecutable;

const within = (rootPath, candidate) => {
  const rel = relative(rootPath, candidate);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};
const verifyInstalledPi = async (resourcesPath) => {
  assert.equal(resolve(resourcesPath), resolve(installedResources), "Electron must run from the selected installed resources");
  for (const path of [installedExecutable, piRuntimeRoot, piEntry, join(piRuntimeRoot, "node.exe"),
    join(piRuntimeRoot, "runtime-identity.json"), join(piRuntimeRoot, "runtime-manifest.json")]) {
    const stat = await lstat(path);
    assert.ok(stat.isFile() || path === piRuntimeRoot && stat.isDirectory(), `installed Pi resource missing: ${path}`);
    assert.equal(stat.isSymbolicLink(), false, `installed Pi resource cannot be a link: ${path}`);
  }
  assert.ok(within(installedResources, piRuntimeRoot));
  const runtime = JSON.parse(await readFile(join(piRuntimeRoot, "runtime-identity.json"), "utf8"));
  const manifest = JSON.parse(await readFile(join(piRuntimeRoot, "runtime-manifest.json"), "utf8"));
  const desktopRequire = createRequire(join(root, "apps/desktop/package.json"));
  const builderRequire = createRequire(desktopRequire.resolve("electron-builder"));
  const appBuilderRequire = createRequire(builderRequire.resolve("app-builder-lib"));
  const asar = appBuilderRequire("@electron/asar");
  const packageIdentity = JSON.parse(asar.extractFile(join(installedResources, "app.asar"), "dist/identity.json").toString("utf8"));
  const expected = packageIdentity.windowsPiRuntime;
  assert.ok(expected, "installed app identity must bind its Pi runtime");
  assert.equal(expected.root, "native/windows-pi");
  assert.equal(expected.manifest, "runtime-manifest.json");
  assert.equal(expected.manifestSha256, sha256(await readFile(join(piRuntimeRoot, "runtime-manifest.json"))));
  assert.equal(expected.identitySha256, sha256(await readFile(join(piRuntimeRoot, "runtime-identity.json"))));
  assert.equal(manifest.schemaVersion, "1.0.0");
  assert.equal(manifest.piVersion, "0.99.1");
  assert.equal(manifest.nodeVersion, "24.13.0");
  assert.equal(manifest.piVersion, runtime.piVersion);
  assert.equal(manifest.nodeVersion, runtime.nodeVersion);
  assert.equal(manifest.identitySha256, expected.identitySha256);
  assert.equal(manifest.nodeSha256, expected.nodeSha256);
  assert.equal(manifest.dependencyLockSha256, expected.dependencyLockSha256);
  assert.equal(manifest.piSourceCommit, expected.piSourceCommit);
  assert.equal(runtime.nodeSha256, sha256(await readFile(join(piRuntimeRoot, "node.exe"))));
  assert.equal(runtime.dependencyLockSha256, sha256(await readFile(join(piRuntimeRoot, "package-lock.json"))));
  assert.ok(Array.isArray(manifest.files) && manifest.files.length > 0);
  const seen = new Set();
  for (const item of manifest.files) {
    assert.equal(typeof item.path, "string");
    assert.match(item.path, /^[A-Za-z0-9@._/-]+$/);
    assert.ok(!item.path.startsWith("/") && !item.path.split("/").some(part => ["", ".", ".."].includes(part)));
    assert.ok(/^[a-f0-9]{64}$/.test(item.sha256) && Number.isSafeInteger(item.size) && item.size >= 0);
    assert.ok(!seen.has(item.path), `duplicate installed Pi manifest entry: ${item.path}`);
    seen.add(item.path);
    const path = resolve(piRuntimeRoot, item.path);
    assert.ok(within(piRuntimeRoot, path));
    const stat = await lstat(path);
    assert.ok(stat.isFile() && !stat.isSymbolicLink());
    const bytes = await readFile(path);
    assert.equal(bytes.length, item.size, `installed Pi resource size mismatch: ${item.path}`);
    assert.equal(sha256(bytes), item.sha256, `installed Pi resource digest mismatch: ${item.path}`);
  }
  assert.ok(seen.has("node.exe") && seen.has("package-lock.json") && seen.has("runtime-identity.json") && seen.has("PI-LICENSE") && seen.has("NODE-LICENSE") && seen.has("THIRD-PARTY-LICENSES.md"));
  assert.ok(seen.has("node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"));
  report.packageIdentity = { sourceCommit: packageIdentity.sourceCommit, version: packageIdentity.version,
    runtime: { piVersion: expected.piVersion, nodeVersion: expected.nodeVersion, piSourceCommit: expected.piSourceCommit,
      nodeSha256: expected.nodeSha256, dependencyLockSha256: expected.dependencyLockSha256,
      runtimeManifestSha256: expected.manifestSha256, runtimeIdentitySha256: expected.identitySha256 } };
  report.installedRuntime = { source: "installer_resources", relativeRoot: relative(installedResources, piRuntimeRoot).replaceAll("\\", "/"),
    relativeEntry: relative(installedResources, piEntry).replaceAll("\\", "/"), filesVerified: manifest.files.length,
    entrySha256: sha256(await readFile(piEntry)), nodeSha256: sha256(await readFile(join(piRuntimeRoot, "node.exe"))) };
  return piEntry;
};

const syntheticSource = await readFile(join(root,'tests/agent-cycle/synthetic-team.ts'),'utf8');
report.syntheticProtocolSha256 = sha256(syntheticSource);
const fixture = await transform(syntheticSource, { loader:'ts', format:'esm' });
const { syntheticTeamTransport } = await import('data:text/javascript,' + encodeURIComponent(fixture.code));
let hold = false, held, fixtureError, holdKind = 'cancel';
const server = createServer(async (req, res) => {
  try {
    let text = ''; for await (const bytes of req) text += bytes;
    assert.equal(req.headers.authorization, 'Bearer synthetic-ui-engineering-key');
    const body = JSON.parse(text); report.requests.push(body);
    const task = JSON.parse(body.messages.find(m => m.role === 'user').content);
    const results = body.messages.filter(m => m.role === 'tool');
    const names = new Map(body.messages.flatMap(m=>(m.tool_calls??[]).map(c=>[c.id,c.function.name])));
    if (hold && results.some(r=>names.get(r.tool_call_id)==='read_source')) { const kind=holdKind; held = res; res.once('close',()=>{ if(kind==='close') report.closedSocketClosed=true; else report.cancelledSocketClosed = true; }); return; }
    const scope = { materials:task.materials, candidateRootHandle:task.candidateRootHandle, tools:body.tools.map(t=>t.function.name), budget:{ requests:80 } };
    const answer = await syntheticTeamTransport(scope).send(text, {}, new AbortController().signal, ()=>{}, ()=>{});
    for (const result of results) if (names.get(result.tool_call_id) === 'read_source') {
      const actual = JSON.parse(result.content); assert.ok(actual.sourceRef?.locator); assert.ok(actual.text.length > 0);
    }
    res.writeHead(200, { 'content-type':'text/event-stream' });
    const chunk=(delta,finish)=>'data: '+JSON.stringify({id:'synthetic-team-ui',object:'chat.completion.chunk',model:'synthetic-model',created:1,choices:[{index:0,delta,finish_reason:finish}]})+'\n\n';
    res.write(chunk({tool_calls:answer.calls.map((c,index)=>({index,id:c.id,type:'function',function:{name:c.name,arguments:JSON.stringify(c.arguments)}}))},null));
    res.end(chunk({},'tool_calls')+'data: '+JSON.stringify({choices:[],usage:{prompt_tokens:20,completion_tokens:20,total_tokens:40}})+'\n\ndata: [DONE]\n\n');
    return;
  } catch (error) { fixtureError = String(error); res.destroy(); }
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const home=join(area,'home'),temporary=join(area,'tmp'); await mkdir(home); await mkdir(temporary);
const env={ HOME:home,USERPROFILE:home,XDG_CONFIG_HOME:join(home,'config'),XDG_CACHE_HOME:join(home,'cache'),XDG_DATA_HOME:join(home,'data'),TEMP:temporary,TMP:temporary,TMPDIR:temporary,LANG:'C.UTF-8',TZ:'UTC',PATH:process.env.SystemRoot+'\\System32;'+process.env.SystemRoot+'\\System32\\WindowsPowerShell\\v1.0' };
for(const key of ['SystemRoot','WINDIR','COMSPEC']) if(process.env[key]) env[key]=process.env[key];
const options={ chromiumSandbox:true,executablePath:installedExecutable ?? createRequire(join(root,'apps/desktop/package.json'))('electron'),args:[...(installedExecutable?[]:[join(root,'apps/desktop')]),'--user-data-dir='+join(area,'profile')],env,cwd:area };
let app, page;
const shutdown = async () => { if (!app) return; const owned=app.process(); if (page && !page.isClosed()) await page.evaluate(() => window.sestinaDesktop.methods.closeWindow()).catch(error => { if (!String(error).includes("closed") && !String(error).includes("destroyed")) throw error; }); await app.close(); report.cleanup={childExited:owned.exitCode !== null || owned.signalCode !== null}; assert.equal(report.cleanup.childExited,true); app=undefined; };
const launch = async () => { app = await _electron.launch(options); page = await app.firstWindow(); page.setDefaultTimeout(20000); await page.waitForFunction(() => Boolean(window.sestinaDesktop)); page.on('pageerror', e => report.errors.push(e.message)); if(installedExecutable) { const runtime=await app.evaluate(({app})=>({packaged:app.isPackaged,resourcesPath:process.resourcesPath,version:app.getVersion()})); assert.equal(runtime.packaged,true); if(!report.installedRuntime) await verifyInstalledPi(runtime.resourcesPath); report.installation={...runtime,graphicsFlags:'installed_default_chromium_configuration'}; } };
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
const saveTask = async (goal, mode='independent') => {
  const input = page.getByLabel('待核查论断或任务目标', { exact: true });
  if (!(await input.isVisible())) await page.getByText('建立新的研究任务或调整材料选择', { exact: true }).click();
  await input.fill(goal); await page.getByRole('group', { name: '建立任务', exact: true }).getByLabel('合成来源.md · 当前版本', { exact: true }).check();
  await page.getByLabel('请求授权方式', { exact: true }).selectOption('delegated_task'); await page.getByLabel('协作方式',{exact:true}).selectOption(mode); await page.getByRole('group',{name:'建立任务',exact:true}).getByLabel('模型请求总次数',{exact:true}).fill('80'); await page.getByRole('group',{name:'建立任务',exact:true}).getByLabel('工具调用总次数',{exact:true}).fill('120'); await page.getByLabel('同时在途模型请求上限',{exact:true}).fill('2'); await page.getByLabel('累计 token 保守预留上限',{exact:true}).fill('10000000'); await page.getByRole('group',{name:'建立任务',exact:true}).getByLabel('第二合成来源.md · 当前版本',{exact:true}).check();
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
  await page.getByRole('button',{name:'材料与来源',exact:true}).click(); await page.getByLabel('名称（粘贴文本请带 .txt 或 .md）').fill('第二合成来源.md'); await page.getByLabel('内容',{exact:true}).fill('第二合成比较：参与选择偏差可能解释关联；与第一来源的解释有分歧，未排除反例。'); await page.getByRole('button',{name:'保存候选',exact:true}).click(); await page.getByRole('button',{name:'准备采纳审议',exact:true}).click(); await trusted(()=>page.getByRole('button',{name:'确认并保存',exact:true}).click(),['第二合成来源.md'],'material-b');
  await page.getByRole('button', { name: '研究任务', exact: true }).click(); await page.getByText('外部助手接入与能力', { exact: true }).click();
  await page.getByRole('button', { name: '发现本机入口', exact: true }).click();
  const card = page.getByRole('region', { name: 'Pi CLI', exact: true });
  await card.getByRole('button', { name: '选择用于候选交接', exact: true }).click();
  await page.getByLabel('可选：指定已安装可执行文件（用于连接探测）', { exact: true }).fill(piEntry);
  await trusted(() => card.getByRole('button', { name: '探测可用协议（不调用模型）', exact: true }).click(), ['pi-cli'], 'probe');
  await expect(card).toContainText('运行时可用，认证未配置', { timeout: 45000 });
  await card.getByText('本次会话的网络与 API 凭证', { exact: true }).click(); await card.getByLabel('允许一个明确接收方（或本地合成服务）', { exact: true }).check();
  await card.getByLabel('接收方来源（不含路径）', { exact: true }).fill(origin); await card.getByLabel('请求模型标识（实际模型未经核验）', { exact: true }).fill('synthetic-model'); await card.getByLabel('最长连接窗口（毫秒，1–300000）',{exact:true}).fill('300000'); await card.getByLabel('最多双向字节数（1–16777216）',{exact:true}).fill('8388608');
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
  await expect.poll(async () => (await read('agent_read', { runId: run.id })).run.status, { timeout: 300000 }).toBe('completed');
  assert.equal(fixtureError, undefined); assert.ok(report.requests.length > 10); report.successRequestCount = report.requests.length; await page.getByRole('button', { name: '研究任务', exact: true }).click(); await page.getByRole('button', { name: run.goal + ' · 候选已备齐', exact: true }).click(); await page.getByRole('button', {name:'进入审议',exact:true}).first().scrollIntoViewIfNeeded(); await shot('completed');
  const detail = await read('agent_read', { runId: run.id }); assert.equal(detail.budget.requests,report.successRequestCount); assert.ok(detail.budget.tools > 10); const tasks=detail.tasks; assert.equal(tasks.length,3); assert.ok(tasks.every(t=>t.payload.state==='completed')); report.team={mode:'independent',tasks:tasks.map(t=>({id:t.id,agentId:t.agentId,state:t.payload.state})),messages:(detail.highlights??detail.records).filter(r=>r.kind==='message').map(m=>({from:m.payload.senderId,to:m.payload.recipientId,kind:m.payload.kind,disputeId:m.payload.disputeId})),candidates:(detail.highlights??detail.records).filter(c=>c.kind==='candidate').map(c=>({id:c.id,agentId:c.agentId,sources:c.payload.sources,verdict:c.payload.opinion?.verdict}))}; assert.equal(new Set(report.team.candidates.flatMap(c=>c.sources.map(s=>s.artifactId))).size,2); assert.deepEqual(new Set(report.team.candidates.filter(c=>c.agentId!=='coordinator').map(c=>c.verdict)),new Set(['partially_supported','insufficient']));
  await page.getByRole('button', { name: '进入审议', exact: true }).first().click(); await page.waitForURL(/\/project\/reviews\/[^/]+$/);
  const reviewId = decodeURIComponent(new URL(page.url()).pathname.split('/').at(-1)); report.reviewId = reviewId;
  assert.equal((await read('read', reviewId)).review.status, 'draft'); await expect(page.getByRole('textbox',{name:'建议内容',exact:true})).toHaveValue(/Unresolved disagreement: worker:a.*worker:b/s); await shot('review');
  report.stage = 'cancel-after-tool'; await page.getByRole('button', { name: '研究任务', exact: true }).click(); await page.getByText('外部助手接入与能力', { exact: true }).click(); await page.getByRole('button', { name: '发现本机入口', exact: true }).click(); await page.getByRole('region', { name: 'Pi CLI', exact: true }).getByRole('button', { name: '选为任务执行 Host（需单独授权与能力核验）', exact: true }).click(); hold = true;
  const interrupted = await saveTask('合成团队取消：读取之后停止','parallel'); report.interruptedId = interrupted.id;
  await trusted(approve, ['未来请求正文并未逐字预审'], 'cancel-scope'); await page.getByRole('button', { name: '开始任务', exact: true }).click();
  await expect.poll(() => Boolean(held), {timeout:120000}).toBe(true); await page.getByRole('button', { name: '取消任务', exact: true }).click();
  await expect.poll(async () => (await read('agent_read', { runId: interrupted.id })).run.status, { timeout: 45000 }).toBe('uncertain'); await shot('unknown-after-cancel');
  report.stage='close-active-team'; held=undefined; holdKind='close';
  const closing=await saveTask('合成团队窗口关闭：读取之后停止','parallel'); report.closedRunId=closing.id;
  await trusted(approve,['未来请求正文并未逐字预审'],'close-active-scope'); await page.getByRole('button',{name:'开始任务',exact:true}).click();
  await expect.poll(()=>Boolean(held),{timeout:120000}).toBe(true);
  await shutdown(); await launch(); await pick(); await page.getByRole('button', { name: '打开项目', exact: true }).click();
  await expect.poll(async () => (await page.evaluate(() => window.sestinaDesktop.methods.kernelStatus())).value?.projectId).toBeTruthy();
  report.cancelledRequestCount=(await read('agent_read',{runId:interrupted.id})).budget.requests; assert.ok(report.cancelledRequestCount>1); assert.equal(report.cancelledSocketClosed,true); const closedDetail=await read('agent_read',{runId:closing.id}); report.closedRequestCount=closedDetail.budget.requests; assert.equal(closedDetail.run.status,'uncertain'); assert.equal(closedDetail.budget.usageUnknown,true); assert.ok(closedDetail.tasks.every(t=>t.payload.state!=='running')); assert.equal(report.closedSocketClosed,true); report.reopenedWithoutReplay=report.requests.length===report.successRequestCount+report.cancelledRequestCount+report.closedRequestCount; assert.equal((await read('agent_read', { runId: interrupted.id })).budget.usageUnknown, true);
  assert.equal((await read('read', reviewId)).review.status, 'draft'); assert.equal(report.requests.length,report.successRequestCount+report.cancelledRequestCount+report.closedRequestCount);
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
      await shot(`${en ? 'en' : 'zh'}-${theme}-200`);
      const room=page.getByRole('region',{name:en?'Collaboration room':'协作会话室',exact:true}); await expect(room).toContainText('worker:a'); await expect(room).toContainText('worker:b'); await room.locator('h3').scrollIntoViewIfNeeded(); await shot(`${en?'en':'zh'}-${theme}-participants-200`); const discussion=room.locator('details').first(); if(!await discussion.evaluate(el=>el.open))await discussion.locator('summary').first().click(); await discussion.locator('summary').first().scrollIntoViewIfNeeded(); await expect(discussion).toContainText('causal'); await shot(`${en?'en':'zh'}-${theme}-discussion-200`); await discussion.locator('ol > li').first().scrollIntoViewIfNeeded(); await shot(`${en?'en':'zh'}-${theme}-messages-200`);
      report.appearance.push({language:en?'en':'zh',theme,width:theme==='high_contrast'?1100:1440,textPercent:200,keyboard:true}); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.getByRole('button', { name: en ? 'Open Review' : '进入审议', exact: true }).first().focus(); await page.keyboard.press('Tab'); assert.ok(await page.evaluate(() => document.activeElement !== document.body));
      await page.evaluate(() => document.documentElement.style.fontSize = '');
    }
  }

  if (installedExecutable) {
    await page.getByRole('button',{name:'中文',exact:true}).click(); await expect(page.getByRole('button',{name:'研究任务',exact:true})).toBeVisible();
    report.stage='schema34-upgrade-recovery'; await shutdown();
    const previous=resolve(process.env.SESTINA_TEST_PREVIOUS_SCHEMA34_PROJECT ?? '.tmp/agent-cycle/windows-pi-ui-tYmtud/合成研究');
    assert.ok(within(join(root,'.tmp'),previous));
    const previousReport=JSON.parse(await readFile(join(dirname(previous),'report.json'),'utf8'));
    assert.equal(previousReport.passed,true); assert.equal(previousReport.packageIdentity.sourceCommit,'fcdbc5b9c271fa89aee2c4c52cc0e503aba62fa7');
    const original=await readFile(join(previous,'.sestina/state.sqlite'));
    const sourceDb=new DatabaseSync(join(previous,'.sestina/state.sqlite'),{readOnly:true});
    const priorIds=sourceDb.prepare('SELECT run_id FROM research_agent_runs').all().map(r=>r.run_id);
    assert.equal(sourceDb.prepare('SELECT max(version) v FROM migrations').get().v,34); sourceDb.close();
    project=join(area,'previous-schema34-copy'); await cp(previous,project,{recursive:true,errorOnExist:true,force:false});
    await launch(); await pick();
    const recovery=page.locator('.desktop-recovery'); await recovery.locator('summary').first().click(); await recovery.getByRole('button',{name:'创建备份',exact:true}).click(); await expect(recovery.getByRole('status')).toContainText('备份已创建并验证',{timeout:30000}); await shot('schema34-before-upgrade-backup');
    await page.getByRole('button',{name:'打开项目',exact:true}).click(); await expect(page.getByRole('button',{name:'研究任务',exact:true})).toBeVisible();
    const version=()=>{const db=new DatabaseSync(join(project,'.sestina/state.sqlite'),{readOnly:true}); try {return db.prepare('SELECT max(version) v FROM migrations').get().v;} finally{db.close();}};
    assert.equal(version(),36); const upgraded=await read('agent_list'); for(const id of priorIds) assert.ok(upgraded.some(r=>r.id===id));
    assert.equal((await page.evaluate(()=>window.sestinaDesktop.methods.closeProject())).ok,true); await page.reload(); await pick();
    const restore=page.locator('.desktop-recovery'); await restore.locator('summary').first().click(); await restore.getByRole('button',{name:'检查已有备份',exact:true}).click(); await expect(restore.locator('.backup-list > li').first()).toBeVisible();
    const status=await page.evaluate(async projectPath=>{const session=await window.sestinaDesktop.methods.kernelStatus(); const result=await window.sestinaDesktop.methods.maintenance({action:'backup_status',projectPath,sessionGeneration:session.value.sessionGeneration}); if(!result.ok)throw Error(JSON.stringify(result.error));return result.value;},project);
    const backupIndex=status.backups.findIndex(b=>b.databaseSchemaVersion===34&&b.valid); assert.ok(backupIndex>=0);
    await restore.locator('.backup-list > li').nth(backupIndex).getByRole('button',{name:'预览恢复',exact:true}).click(); const preview=restore.getByRole('region',{name:'恢复预览',exact:true}); await expect(preview).toBeVisible(); await preview.locator('summary').click(); await expect(preview).toContainText('Schema 34'); await shot('schema34-restore-preview');
    await app.evaluate(({dialog},projectPath)=>{const original=dialog.showMessageBox; dialog.showMessageBox=async(_parent,options)=>{dialog.showMessageBox=original; if(options.type!=='warning'||options.title!=='Sestina'||options.message!=='应用已核对的恢复或迁移？'||options.detail!==`项目文件夹：${projectPath}\n\n项目服务会在修改文件前再次核对来源。来源已变化时，操作会停止。`||JSON.stringify(options.buttons)!==JSON.stringify(['取消','应用已核对的修改']))throw Error('unexpected_native_recovery_confirmation'); return {response:1,checkboxChecked:false};};},project);
    await restore.getByRole('button',{name:'恢复此备份',exact:true}).click(); await expect(restore.getByRole('status')).toContainText('备份已恢复并验证',{timeout:30000}); await shot('schema34-restored'); await restore.getByRole('button',{name:'打开恢复后的项目',exact:true}).click(); await expect(page.getByRole('button',{name:'研究任务',exact:true})).toBeVisible(); assert.equal(version(),36); for(const id of priorIds) assert.ok((await read('agent_list')).some(r=>r.id===id));
    report.schemaUpgrade={from:34,to:36,backupPresent:true,backupRestored:true,priorRunsPreserved:priorIds.length,sourceDatabaseSha256:sha256(original),sourceDatabaseUnchanged:sha256(await readFile(join(previous,'.sestina/state.sqlite')))===sha256(original),nativeRestoreResponse:'test_injected_os_dialog_response'}; assert.equal(report.schemaUpgrade.sourceDatabaseUnchanged,true); await shutdown();
    report.stage='schema34-old-writer'; const oldExecutable=resolve(process.env.SESTINA_TEST_SCHEMA34_EXECUTABLE ?? '.tmp/windows-pi-delivery-20261007/delivery-install/installed/Sestina.exe'); assert.ok(within(join(root,'.tmp'),oldExecutable));
    const before=sha256(await readFile(join(project,'.sestina/state.sqlite')));
    app=await _electron.launch({...options,executablePath:oldExecutable,args:['--user-data-dir='+join(area,'old-writer-profile')]}); page=await app.firstWindow(); page.setDefaultTimeout(15000); await page.waitForFunction(()=>Boolean(window.sestinaDesktop));
    const old=await app.evaluate(({app})=>({packaged:app.isPackaged,version:app.getVersion()})); assert.equal(old.packaged,true); assert.equal(old.version,'0.3.0-g10.fcdbc5b9'); await pick(); await page.getByRole('button',{name:'打开项目',exact:true}).click(); await expect(page.getByText('未能打开项目。请检查文件夹、访问权限或下方恢复选项。已有文件仍保留。',{exact:true})).toBeVisible(); await shot('old-schema34-writer-refused'); await shutdown();
    report.oldWriter={passed:true,sourceCommit:'fcdbc5b9c271fa89aee2c4c52cc0e503aba62fa7',databaseSha256Before:before,databaseSha256After:sha256(await readFile(join(project,'.sestina/state.sqlite')))}; assert.equal(report.oldWriter.databaseSha256After,before);
  }
  assert.deepEqual(report.errors, []); assert.equal(report.requests.length, report.successRequestCount + report.cancelledRequestCount + report.closedRequestCount); report.passed = true; report.stage = 'complete';
} catch (error) { report.failure = String(error); report.fixtureError = fixtureError; if (page && !page.isClosed()) { report.visibleFailure = await page.locator('body').innerText().catch(() => 'unavailable'); await shot('failure').catch(() => {}); } throw error; }
finally { await writeFile(join(area, 'report.json'), JSON.stringify(report, null, 2)); await shutdown(); held?.destroy(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await writeFile(join(area, 'report.json'), JSON.stringify(report, null, 2)); await writeFile(join(root,'.tmp/agent-cycle/electron-windows-pi-team.json'),JSON.stringify(report,null,2)); console.log(join(area,'report.json')); }
