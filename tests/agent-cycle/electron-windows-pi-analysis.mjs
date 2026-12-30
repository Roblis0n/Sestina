import { projectSection, ensureTaskWorkflow, openHostPanel, showTaskList, ensureMaterialMode, openPreferences, switchLanguage } from "./project-navigation.mjs";
import { _electron, expect } from '@playwright/test';
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

// Reuses the existing built Research Room / trusted-window acceptance path.
// Only folder selection is injected. The model endpoint is explicitly synthetic.
const root = resolve(import.meta.dirname, '../..');
await mkdir(join(root, ".tmp/agent-cycle"), { recursive: true });
const area = await mkdtemp(join(root, '.tmp/agent-cycle/windows-pi-analysis-ui-'));
const project = join(area, '合成分析研究'); await mkdir(project);
const report = { passed: false, stage: 'launch', evidence: 'built_electron_independent_pi_1.12.0_local_synthetic', requests: [], screenshots: [], errors: [] };
let fixtureError;
const method = { schemaVersion: '1.0.0', id: 'descriptive-statistics', version: '1.0.0', variables: { subject: 'subject', group: 'group', value: 'value' }, missing: 'exclude_value_keep_record', duplicates: 'subject_group_value_keep_first', seed: 0 };
const inputPath = join(area, '合成分析.json');
await writeFile(inputPath, JSON.stringify([{subject:'s1',group:'A',value:2},{subject:'s2',group:'A',value:4},{subject:'s3',group:'A',value:null},{subject:'s4',group:'B',value:10},{subject:'s4',group:'B',value:10},{subject:'s5',group:'B',value:20}]));
const code = `import json,sys
rows=json.load(open(sys.argv[1]))
seen=set(); unique=[]
for r in rows:
    key=(r['subject'],r['group'],r['value'])
    if key not in seen:
        seen.add(key); unique.append(r)
values=[r['value'] for r in unique if r['value'] is not None]
groups=[]
for group in dict.fromkeys(r['group'] for r in unique):
    selected=[r for r in unique if r['group']==group]
    valid=[r['value'] for r in selected if r['value'] is not None]
    groups.append(dict(group=group,mean=sum(valid)/len(valid) if valid else None,sum=sum(valid)))
output=dict(inputRows=len(rows),uniqueRows=len(unique),duplicateRows=len(rows)-len(unique),missingValueRows=len(unique)-len(values),sum=sum(values),mean=sum(values)/len(values) if values else None,groups=groups)
with open('/output/statistics.json','w') as result: json.dump(output,result)
`;
const server = createServer(async (req,res) => {
  try {
    let text=''; for await(const bytes of req) text+=bytes;
    assert.equal(req.headers.authorization,'Bearer synthetic-ui-engineering-key');
    const body=JSON.parse(text); report.requests.push(body);
    assert.deepEqual(body.tools.map(t=>t.function.name).sort(),['read_source','source_statistics','save_candidate','submit_opinion','propose_analysis','execute_analysis','read_analysis'].sort());
    const task=JSON.parse(body.messages.find(m=>m.role==='user').content), material=task.materials[0], results=body.messages.filter(m=>m.role==='tool');
    let name,args;
    if(!results.length) {name='propose_analysis'; args={artifactId:material.artifactId,revisionId:material.revisionId,format:'json',method,dataDictionary:{subject:'合成对象编号',group:'合成分组',value:'合成观测值'},code,expectedArtifacts:['statistics.json']};}
    else {
      const planId=JSON.parse(results[0].content).planId;
      if(results.length===1){name='execute_analysis';args={planId};}
      else if(results.length===2){assert.equal(JSON.parse(results[1].content).status,'completed');name='read_analysis';args={planId,artifactName:'statistics.json',offset:0,limit:6000};}
      else {
        const observed=JSON.parse(results[2].content), statistics=JSON.parse(observed.text);
        assert.equal(statistics.mean,9);assert.equal(statistics.sum,36);assert.equal(statistics.duplicateRows,1);assert.equal(statistics.missingValueRows,1);
        assert.equal(statistics.groups[0].mean,3);assert.equal(statistics.groups[1].mean,15);
        report.result=observed;
        args={name:results.length===3?'合成分析解释.md':'合成分析核查.md',text:'合成工程结果：均值 '+statistics.mean+'，总和 '+statistics.sum+'。重复行 '+statistics.duplicateRows+'，缺失值 '+statistics.missingValueRows+'。来源版本 '+material.revisionId+'；执行 '+observed.executionIdentity+'。方法是否适合真实研究仍需用户判断。',rootHandle:task.candidateRootHandle,sources:material.fragmentIds.map(id=>material.artifactId+':'+material.revisionId+':'+id)};
        if(results.length===3)name='save_candidate';
        else if(results.length===4){name='submit_opinion';args={...args,verdict:'supported',publicReason:'合成数据的手算结果与真实 Python 输出一致；只作为工程证据。'};}
      }
    }
    const call=name?[{index:0,id:'analysis-call-'+results.length,type:'function',function:{name,arguments:JSON.stringify(args)}}]:null;
    res.writeHead(200,{'content-type':'text/event-stream'});
    const chunk=(delta,finish)=>'data: '+JSON.stringify({id:'synthetic-analysis',object:'chat.completion.chunk',model:'synthetic-model',created:1,choices:[{index:0,delta,finish_reason:finish}]})+'\n\n';
    res.write(chunk(call?{tool_calls:call}:{content:'解释候选已保存，等待用户审议。'},null));res.write(chunk({},call?'tool_calls':'stop'));res.end('data: [DONE]\n\n');
  }catch(error){fixtureError=String(error);res.destroy();}
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const installed = process.env.SESTINA_TEST_INSTALLED_EXECUTABLE && resolve(process.env.SESTINA_TEST_INSTALLED_EXECUTABLE);
const env = {
  HOME: area, USERPROFILE: area, TEMP: area, TMP: area,
  SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, COMSPEC: process.env.COMSPEC,
  PATH: [join(process.env.SystemRoot, 'System32'), join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0')].join(';'),
};
const options = {
  chromiumSandbox: true,
  executablePath: installed || createRequire(join(root, 'apps/desktop/package.json'))('electron'),
  args: [...(installed ? [] : [join(root, 'apps/desktop')]), `--user-data-dir=${join(area, 'profile')}`], env,
};
if (installed) report.installedExecutable = installed;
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
  if (!(await input.isVisible())) await ensureTaskWorkflow(page, "general");
  await input.fill(goal); await page.getByRole('group', { name: '建立任务', exact: true }).getByLabel('合成分析.json · 当前版本', { exact: true }).check();
  await page.getByLabel('请求授权方式', { exact: true }).selectOption('delegated_task'); await page.getByLabel('允许 Pi 提出任务内分析方案（具体方案另行确认）', {exact:true}).check();
  if (!report.runId) { await page.getByLabel('请求授权方式', { exact: true }).scrollIntoViewIfNeeded(); await shot('mode-selection'); }
  await page.getByRole('button', { name: '保存任务草稿', exact: true }).click();
  await expect.poll(async () => (await read('agent_list')).some(r => r.goal === goal)).toBe(true);
  return (await read('agent_list')).find(r => r.goal === goal);
};
try {
  await launch(); await pick(); await page.getByText('在此文件夹创建项目', { exact: true }).click();
  await page.getByLabel('项目名称', { exact: true }).fill('Windows Pi 多步合成验收'); await page.getByRole('checkbox').check(); await page.getByRole('button', { name: '创建项目', exact: true }).click();
  report.stage = 'material'; await (await projectSection(page, "材料与来源")).click();
  await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});},inputPath);
  await ensureMaterialMode(page, "file"); await page.getByRole('button', { name: '选择本地文件',exact:true}).click();
  await page.getByRole('button',{name:'准备采纳审议',exact:true}).click();
  await trusted(()=>page.getByRole('button',{name:'确认并保存',exact:true}).click(),['合成分析.json'],'material');
  await (await projectSection(page, "研究任务")).click(); await openHostPanel(page);
  await page.getByRole('button', { name: '发现本机入口', exact: true }).click();
  const card = page.getByRole('region', { name: 'Pi CLI', exact: true });
  await card.getByRole('button', { name: '选择用于候选交接', exact: true }).click();
  if (installed) {
    const pi = (await read('agent_hosts')).find(host => host.product === 'pi-cli');
    assert.equal(pi?.installation, 'found');
    assert.equal(resolve(pi.executable), join(dirname(installed), 'resources/native/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js'));
    await expect(page.getByLabel('可选：指定已安装可执行文件（用于连接探测）', { exact: true })).toHaveValue('');
    report.bundledPiDiscovered = true;
  } else {
    await page.getByLabel('可选：指定已安装可执行文件（用于连接探测）', { exact: true }).fill(join(root, 'apps/desktop/dist/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js'));
  }
  await trusted(() => card.getByRole('button', { name: '探测可用协议（不调用模型）', exact: true }).click(), ['pi-cli'], 'probe');
  await expect(card).toContainText('运行时可用，认证未配置', { timeout: 45000 });
  await card.getByText('本次会话的网络与 API 凭证', { exact: true }).click(); await card.getByLabel('允许一个明确接收方（或本地合成服务）', { exact: true }).check();
  await card.getByLabel('接收方来源（不含路径）', { exact: true }).fill(origin); await card.getByLabel('请求模型标识（实际模型未经核验）', { exact: true }).fill('synthetic-model');
  // The approved task includes time spent inspecting six appearance states.
  await card.getByLabel('最长连接窗口（毫秒，1–300000）', { exact: true }).fill('300000');
  await card.getByLabel('在独立原生窗口输入自己的 API 密钥（当前联网配方必需）', { exact: true }).check();
  const key = await trusted(() => card.getByRole('button', { name: '原生确认后使用此会话配置', exact: true }).click(), [origin, '本地合成工程服务'], 'session', false, true);
  await key.waitForURL(/trusted-preview\.html$/); await key.getByLabel('API 密钥', { exact: true }).fill('synthetic-ui-engineering-key'); await key.locator('#confirm').click();
  await expect(card).toContainText('可运行（任务须批准）', { timeout: 90000 }); await card.getByRole('button', { name: '选为任务执行 Host（需单独授权与能力核验）', exact: true }).click();
  report.stage='plan'; const run=await saveTask('对合成数据去重、排除缺失值后计算均值和分组总和'); report.runId=run.id;
  await trusted(()=>page.getByRole('button',{name:'批准任务范围',exact:true}).click(),['propose_analysis','execute_analysis','read_analysis'],'scope');
  await page.getByRole('button',{name:'开始任务',exact:true}).click();
  await expect.poll(async()=>(await read('agent_read',{runId:run.id})).run.status,{timeout:60000}).toBe('paused');
  assert.equal(report.requests.length,1);
  const plans=await read('agent_analysis_plans',{runId:run.id});assert.equal(plans.length,1);assert.equal(plans[0].approved,false);report.planId=plans[0].plan.planId;
  const plan=page.getByRole('region',{name:'任务内分析',exact:true});await expect(plan).toContainText('subject_group_value_keep_first');await expect(plan.getByLabel('待批准分析代码')).toContainText('seen=set()');await shot('awaiting-approval');
  for (const en of [false, true]) {
    await switchLanguage(page, en ? "en" : "zh-CN");
    for (const [theme, zh, english] of [['light', '浅色', 'Light'], ['dark', '深色', 'Dark'], ['high_contrast', '高对比', 'High contrast']]) {
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 1000), theme === 'high_contrast' ? 1100 : 1440);
      await openPreferences(page); await page.getByRole('radio', { name: en ? english : zh, exact: true }).check(); await page.getByRole('button', { name: en ? 'Apply appearance' : '应用外观', exact: true }).click();
      await page.evaluate(() => document.documentElement.style.fontSize = '200%');
      const scopeText = page.getByRole('region', { name: en ? 'Task analysis' : '任务内分析', exact: true });
      await expect(scopeText).toContainText(en ? 'Processing rules and variables' : '处理规则与变量');
      await expect(scopeText.getByLabel(en ? 'Analysis code for approval' : '待批准分析代码')).toContainText('seen=set()');
      await scopeText.locator('p').first().evaluate(el => el.scrollIntoView({ block: 'start' }));
      await shot(`${en ? 'en' : 'zh'}-${theme}-200`); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await scopeText.locator('dl pre').last().scrollIntoViewIfNeeded(); await shot(`${en ? 'en' : 'zh'}-${theme}-environment-200`);
      await scopeText.getByLabel(en ? 'Analysis code for approval' : '待批准分析代码').scrollIntoViewIfNeeded(); await shot(`${en ? 'en' : 'zh'}-${theme}-code-200`);
      await page.getByRole('button', { name: en ? 'Approve analysis plan and continue' : '确认分析方案并继续', exact: true }).focus(); await page.keyboard.press('Tab'); assert.ok(await page.evaluate(() => document.activeElement !== document.body));
      await page.evaluate(() => document.documentElement.style.fontSize = '');
    }
  }
  await switchLanguage(page, "zh-CN");
  const approve=()=>page.getByRole('button',{name:'确认分析方案并继续',exact:true}).click();
  await trusted(approve,['input','codeDigest','maxProcesses','statistics.json','seen=set()','本次仅批准本地执行'],'analysis-declined',true);assert.equal(report.requests.length,1);
  await trusted(approve,['input','codeDigest','statistics.json','seen=set()'],'analysis-approved');
  await expect.poll(async()=>(await read('agent_read',{runId:run.id})).run.status,{timeout:60000}).toBe('completed');
  assert.equal(fixtureError,undefined);assert.equal(report.requests.length,6);report.stage='review';
  const detail=await read('agent_read',{runId:run.id});assert.equal(detail.budget.analysis.jobs,1);assert.equal(detail.budget.analysis.unknownJobs,0);report.analysisBudget=detail.budget.analysis;
  const candidate=detail.records.find(r=>r.kind==='candidate'&&r.payload.name==='合成分析解释.md');assert.ok(candidate);const candidateText=(await read('agent_candidate',{runId:run.id,candidateId:candidate.id,offset:0,limit:6000})).text;assert.ok(candidateText.includes('codeDigest'));assert.ok(candidateText.includes('executionIdentity'));
  await (await projectSection(page, "研究任务")).click();await showTaskList(page); await page.getByRole('button',{name:run.goal+' · 候选已备齐',exact:true}).click();await shot('completed');
  const target=page.getByRole('group',{name:'合成分析解释.md',exact:true});await target.scrollIntoViewIfNeeded();await shot('explanation-candidate');await target.getByRole('button',{name:'进入审议',exact:true}).click();await page.waitForURL(/\/project\/reviews\/[^/]+$/);
  const reviewId=decodeURIComponent(new URL(page.url()).pathname.split('/').at(-1));report.reviewId=reviewId;assert.equal((await read('read',reviewId)).review.status,'draft');await shot('pending-review');
  await shutdown();await launch();await pick();await page.getByRole('button',{name:'打开项目',exact:true}).click();await expect.poll(async()=>(await page.evaluate(()=>window.sestinaDesktop.methods.kernelStatus())).value?.projectId).toBeTruthy();
  assert.equal((await read('read',reviewId)).review.status,'draft');assert.equal((await read('agent_read',{runId:run.id})).budget.analysis.jobs,1);assert.equal(report.requests.length,6);report.reopenedWithoutReplay=true;
  assert.deepEqual(report.errors,[]);report.passed=true;report.stage='complete';
} catch (error) { report.failure = String(error); report.fixtureError = fixtureError; if (page && !page.isClosed()) { report.visibleFailure = await page.locator('body').innerText().catch(() => 'unavailable'); await shot('failure').catch(() => {}); } throw error; }
finally { await writeFile(join(area, 'report.json'), JSON.stringify(report, null, 2)); await shutdown();  server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await writeFile(join(area, 'report.json'), JSON.stringify(report, null, 2)); console.log(join(area, 'report.json')); }
