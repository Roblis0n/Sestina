import { projectSection, ensureTaskWorkflow, openHostPanel, showTaskList, ensureMaterialMode, openPreferences, switchLanguage } from "./project-navigation.mjs";
import { _electron, expect } from '@playwright/test';
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, mkdtemp, writeFile, readFile, lstat, cp } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { transform } from 'esbuild';
import { join, resolve, dirname, relative, sep, isAbsolute } from 'node:path';

// Real installed Electron and independent Pi, with only the model endpoint synthetic.
const root = resolve(import.meta.dirname, '../..');
const area = await mkdtemp(join(root, '.tmp/agent-cycle/windows-pi-team-analysis-'));
let project = join(area, '合成团队分析'); await mkdir(project);
const report = { passed: false, stage: 'launch', evidence: 'built_electron_real_pi_team_analysis_synthetic_only', requestCount: 0, screenshots: [], viewportEvidence: [], errors: [], appearance: [], syntheticRuns: [], cleanupHistory: [], readMetrics: {} };
const installedExecutable = process.env.SESTINA_TEST_INSTALLED_EXECUTABLE && resolve(process.env.SESTINA_TEST_INSTALLED_EXECUTABLE);
const installedResources = installedExecutable && join(dirname(installedExecutable), 'resources');
const piRuntimeRoot = installedResources && join(installedResources, 'native', 'windows-pi');
const executionRoot = installedResources && join(installedResources, 'native', 'windows-execution');
const piEntry = installedExecutable ? join(piRuntimeRoot, 'node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js') : join(root, 'apps/desktop/dist/windows-pi/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js');
report.evidence = installedExecutable ? 'actual_installed_electron_real_pi_team_analysis_synthetic_only' : 'built_electron_real_pi_team_analysis_synthetic_only';
report.installedExecutable = installedExecutable;
report.verificationScriptSha256 = createHash('sha256').update(await readFile(import.meta.filename)).digest('hex');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const within = (base, candidate) => { const rel = relative(base, candidate); return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel); };
const windowsProcessRows = (electronPid) => {
  assert.ok(Number.isSafeInteger(electronPid) && electronPid > 0);
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const command = `$ErrorActionPreference='Stop'; $rootPid=${electronPid}; $all=@(Get-CimInstance Win32_Process -Filter "Name='sestina-windows-execution.exe' OR Name='node.exe' OR Name='python.exe'"); $helpers=@($all | Where-Object { $_.Name -eq 'sestina-windows-execution.exe' -and $_.ParentProcessId -eq $rootPid }); $helperIds=@($helpers | ForEach-Object { $_.ProcessId }); $rows=@($helpers | Select-Object ProcessId,ParentProcessId,Name,CommandLine,ExecutablePath); $rows+=@($all | Where-Object { $helperIds -contains $_.ParentProcessId -and ($_.Name -eq 'node.exe' -or $_.Name -eq 'python.exe') } | Select-Object ProcessId,ParentProcessId,Name,CommandLine,ExecutablePath); ConvertTo-Json -InputObject $rows -Compress`;
  const output = execFileSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', windowsHide: true, timeout: 10000 }).trim();
  const decoded = output ? JSON.parse(output) : [];
  return (Array.isArray(decoded) ? decoded : [decoded]).filter((row) => row && typeof row === 'object').map((row) => ({
    pid: Number(row.ProcessId), parentPid: Number(row.ParentProcessId), name: String(row.Name), executable: String(row.ExecutablePath ?? ''), commandLine: String(row.CommandLine ?? ''),
  }));
};
const hostProcesses = (electronPid) => {
  const rows = windowsProcessRows(electronPid), helpers = rows.filter((row) => row.name.toLowerCase() === 'sestina-windows-execution.exe' && row.parentPid === electronPid);
  const helperIds = new Set(helpers.map((row) => row.pid));
  return [...helpers, ...rows.filter((row) => helperIds.has(row.parentPid) && ['node.exe', 'python.exe'].includes(row.name.toLowerCase()))];
};
const processStillRunning = (owned) => {
  const ids = [...new Set(owned.map((row) => row.pid))];
  if (!ids.length) return [];
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const command = `$ErrorActionPreference='Stop'; $ids=@(${ids.join(',')}); $rows=@(Get-Process -Id $ids -ErrorAction SilentlyContinue | Select-Object Id,ProcessName); ConvertTo-Json -InputObject $rows -Compress`;
  const output = execFileSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', windowsHide: true, timeout: 10000 }).trim();
  const decoded = output ? JSON.parse(output) : [];
  const live = new Set((Array.isArray(decoded) ? decoded : [decoded]).filter((row) => row && typeof row === 'object').map((row) => `${Number(row.Id)}:${String(row.ProcessName).toLowerCase()}`));
  return owned.filter((row) => live.has(`${row.pid}:${row.name.toLowerCase().replace(/\.exe$/u, '')}`));
};
// On Windows the Playwright child handle can be the command wrapper.
// The LPAC launchers are children of the Electron browser process itself.
const currentElectronPid = async () => {
  const runtime = await app.evaluate(() => ({
    pid: process.pid, parentPid: process.ppid, executable: process.execPath, type: process.type,
  }));
  const launcher = app.process().pid;
  assert.equal(runtime.type, 'browser');
  assert.equal(resolve(runtime.executable), resolve(options.executablePath));
  assert.ok(runtime.pid === launcher || runtime.parentPid === launcher);
  return runtime.pid;
};
const hostProcessesFor = (electronPid) => hostProcesses(electronPid);
const waitForOwnedPiProcess = async (electronPid, label) => {
  // The launcher copies the verified runtime into a per-run LPAC snapshot.
  // Discovery uses cli.js, while Node executes the sibling cli-runtime.js.
  const base = piRuntimeRoot ?? join(root, 'apps/desktop/dist/windows-pi');
  const entry = relative(base, piEntry);
  const runtime = join(dirname(entry), 'cli-runtime.js');
  const snapshot = (row) => {
    if (row.name.toLowerCase() !== 'node.exe' || !row.executable || !within(temporary, row.executable)) return;
    const folder = dirname(row.executable);
    if (!/^sestina-host-run-[^\\/]+[\\/]runtime$/u.test(relative(temporary, folder))) return;
    const args = row.commandLine.replaceAll('\\', '/').toLowerCase();
    const expected = join(folder, runtime).replaceAll('\\', '/').toLowerCase();
    if (!args.includes(expected)) return;
    return folder;
  };
  let processes = [];
  await expect.poll(() => {
    const observed = hostProcessesFor(electronPid);
    const nodes = observed.filter(row => snapshot(row));
    const helpers = observed.filter(row => row.name.toLowerCase() === 'sestina-windows-execution.exe'
      && row.parentPid === electronPid && nodes.some(child => child.parentPid === row.pid));
    processes = [...helpers, ...nodes];
    return helpers.length > 0 && nodes.length > 0;
  }, { timeout: 45000, intervals: [100, 250, 500, 1000] }).toBe(true);
  for (const row of processes.filter(row => row.name.toLowerCase() === 'node.exe')) {
    const folder = snapshot(row);
    assert.equal(resolve(row.executable), join(folder, 'node.exe'));
    for (const file of ['node.exe', entry, runtime]) {
      const staged = join(folder, file);
      assert.equal((await lstat(staged)).isFile(), true);
      assert.equal(sha256(await readFile(staged)), sha256(await readFile(join(base, file))), label + ': Pi snapshot changed');
    }
  }
  return processes;
};
const waitForAnalysisProcess = async (electronPid, label) => {
  let observed = [];
  await expect.poll(() => {
    observed = hostProcessesFor(electronPid);
    return observed.some((row) => row.name.toLowerCase() === 'python.exe' && /\\runner\.py(?:\s|"|$)/iu.test(row.commandLine));
  }, { timeout: 45000, intervals: [250, 500, 1000] }).toBe(true);
  assert.ok(observed.some((row) => row.name.toLowerCase() === 'sestina-windows-execution.exe'), `${label}: owned Windows analysis launcher must be running`);
  return observed.filter((row) => row.name.toLowerCase() === 'sestina-windows-execution.exe' || row.name.toLowerCase() === 'python.exe' && /\\runner\.py(?:\s|"|$)/iu.test(row.commandLine));
};
const waitForOwnedProcessesExit = async (owned, label) => {
  const unique = [...new Map(owned.map((row) => [`${row.pid}:${row.name.toLowerCase()}`, row])).values()];
  await expect.poll(() => processStillRunning(unique).length, { timeout: 45000, intervals: [250, 500] }).toBe(0);
  return { observedProcessCount: unique.length, processIds: unique.map((row) => row.pid), processNames: [...new Set(unique.map((row) => row.name))], exited: true, label };
};

const sourceBytes = await readFile(join(root, 'tests/agent-cycle/synthetic-team-analysis.ts'));
report.syntheticProtocolSha256 = sha256(sourceBytes);
const fixtureModule = await transform(sourceBytes.toString('utf8'), { loader: 'ts', format: 'esm' });
const { createSyntheticTeamAnalysisService } = await import('data:text/javascript,' + encodeURIComponent(fixtureModule.code));
const rows = [
  { subject: 's1', group: 'A', value: 2 },
  { subject: 's2', group: 'A', value: 4 },
  { subject: 's3', group: 'A', value: null },
  { subject: 's4', group: 'B', value: 10 },
  { subject: 's4', group: 'B', value: 10 },
  { subject: 's5', group: 'B', value: 20 },
];
const inputPath = join(area, '合成团队数据.json'); await writeFile(inputPath, JSON.stringify(rows, null, 2) + '\n');

let nextFixtureOptions = { mode: 'independent', scenario: 'correct' }, activeFixture, fixtureError;
const services = [];
const beginFixture = (options) => { nextFixtureOptions = { ...options }; activeFixture = undefined; fixtureError = undefined; };
const taskEnvelope = (body) => {
  for (const message of [...body.messages].reverse()) {
    if (message.role !== 'user' || typeof message.content !== 'string') continue;
    let value;
    try { value = JSON.parse(message.content); } catch { continue; }
    if (!value || typeof value !== 'object' || !Array.isArray(value.materials) || typeof value.candidateRootHandle !== 'string') continue;
    let goal = value;
    if (typeof value.goal === 'string') { try { goal = JSON.parse(value.goal); } catch { /* the outer envelope remains usable */ } }
    return { value, goal };
  }
  throw Error('synthetic_analysis_task_envelope_missing');
};
const server = createServer(async (req, res) => {
  try {
    let raw = ''; for await (const chunk of req) raw += chunk;
    assert.equal(req.headers.authorization, 'Bearer synthetic-ui-engineering-key');
    const body = JSON.parse(raw); report.requestCount++;
    if (!activeFixture) {
      const { value, goal } = taskEnvelope(body);
      const approvedTools = Array.isArray(goal.approvedTools) ? goal.approvedTools.map(String) : body.tools.map((tool) => tool.function.name);
      activeFixture = createSyntheticTeamAnalysisService({
        materials: value.materials,
        candidateRootHandle: value.candidateRootHandle,
        tools: approvedTools,
        budget: { requests: Number(goal.budget?.requests ?? 80) },
      }, nextFixtureOptions);
      services.push({ options: { ...nextFixtureOptions }, service: activeFixture });
    }
    const response = await activeFixture.respond(raw);
    const chunk = (delta, finish) => `data: ${JSON.stringify({ id: 'synthetic-team-analysis', object: 'chat.completion.chunk', model: 'synthetic-model', created: 1, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (response.calls.length) {
      res.write(chunk({ tool_calls: response.calls.map((call, index) => ({ index, id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.arguments) } })) }, null));
      res.write(chunk({}, 'tool_calls'));
    } else {
      res.write(chunk({ content: response.text }, null)); res.write(chunk({}, 'stop'));
    }
    res.end(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 24, completion_tokens: 24, total_tokens: 48 } })}\n\ndata: [DONE]\n\n`);
  } catch (error) { fixtureError = String(error); report.fixtureError = fixtureError; res.destroy(); }
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const home = join(area, 'home'), temporary = join(area, 'tmp'); await mkdir(home); await mkdir(temporary);
const env = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, 'config'), XDG_CACHE_HOME: join(home, 'cache'), XDG_DATA_HOME: join(home, 'data'), TEMP: temporary, TMP: temporary, TMPDIR: temporary, LANG: 'C.UTF-8', TZ: 'UTC', PATH: process.env.SystemRoot + '\\System32;' + process.env.SystemRoot + '\\System32\\WindowsPowerShell\\v1.0' };
for (const key of ['SystemRoot', 'WINDIR', 'COMSPEC']) if (process.env[key]) env[key] = process.env[key];
const options = { chromiumSandbox: true, executablePath: installedExecutable ?? createRequire(join(root, 'apps/desktop/package.json'))('electron'), args: [...(installedExecutable ? [] : [join(root, 'apps/desktop')]), '--user-data-dir=' + join(area, 'profile')], env, cwd: area };
let app, page;
const verifyInstalledPi = async (resourcesPath) => {
  assert.equal(resolve(resourcesPath), resolve(installedResources));
  for (const path of [installedExecutable, piRuntimeRoot, piEntry, join(piRuntimeRoot, 'node.exe'), join(piRuntimeRoot, 'runtime-identity.json'), join(piRuntimeRoot, 'runtime-manifest.json')]) {
    const stat = await lstat(path); assert.ok(stat.isFile() || path === piRuntimeRoot && stat.isDirectory()); assert.equal(stat.isSymbolicLink(), false);
  }
  const runtime = JSON.parse(await readFile(join(piRuntimeRoot, 'runtime-identity.json'), 'utf8'));
  const manifestBytes = await readFile(join(piRuntimeRoot, 'runtime-manifest.json'));
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const desktopRequire = createRequire(join(root, 'apps/desktop/package.json'));
  const builderRequire = createRequire(desktopRequire.resolve('electron-builder'));
  const asar = createRequire(builderRequire.resolve('app-builder-lib'))('@electron/asar');
  const identity = JSON.parse(asar.extractFile(join(installedResources, 'app.asar'), 'dist/identity.json').toString('utf8'));
  const expected = identity.windowsPiRuntime;
  assert.ok(expected); assert.equal(expected.root, 'native/windows-pi'); assert.equal(expected.manifestSha256, sha256(manifestBytes));
  assert.equal(manifest.piVersion, '0.99.1'); assert.equal(manifest.nodeVersion, '24.13.0'); assert.equal(runtime.nodeSha256, sha256(await readFile(join(piRuntimeRoot, 'node.exe'))));
  for (const item of manifest.files) {
    assert.match(item.path, /^[A-Za-z0-9@._/-]+$/); assert.ok(!item.path.startsWith('/') && !item.path.split('/').some((part) => !part || ['.', '..'].includes(part)));
    assert.match(item.sha256, /^[a-f0-9]{64}$/); const file = resolve(piRuntimeRoot, item.path); assert.ok(within(piRuntimeRoot, file));
    const stat = await lstat(file); assert.ok(stat.isFile() && !stat.isSymbolicLink()); assert.equal(sha256(await readFile(file)), item.sha256, `Pi resource hash mismatch: ${item.path}`);
  }
  assert.ok(manifest.files.some((item) => item.path === 'node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js'));
  report.packageIdentity = { sourceCommit: identity.sourceCommit, version: identity.version, maximumProjectSchema: identity.maximumProjectSchema, runtime: { piVersion: expected.piVersion, nodeVersion: expected.nodeVersion, piSourceCommit: expected.piSourceCommit, nodeSha256: expected.nodeSha256, dependencyLockSha256: expected.dependencyLockSha256, runtimeManifestSha256: expected.manifestSha256, runtimeIdentitySha256: expected.identitySha256 } };
  report.installedRuntime = { source: 'installer_resources', relativeRoot: relative(installedResources, piRuntimeRoot).replaceAll('\\', '/'), relativeEntry: relative(installedResources, piEntry).replaceAll('\\', '/'), filesVerified: manifest.files.length, entrySha256: sha256(await readFile(piEntry)), nodeSha256: sha256(await readFile(join(piRuntimeRoot, 'node.exe'))) };
};
const verifyInstalledPython = async () => {
  const pythonRoot = join(executionRoot, 'python');
  const paths = ['identity.json', 'sestina-windows-execution.exe', 'analysis-runner.py', 'pi-fetch.cjs', 'pi-managed.mjs', 'python/runtime-manifest.json'];
  for (const name of paths) { const path = join(executionRoot, name); const stat = await lstat(path); assert.ok(stat.isFile() && !stat.isSymbolicLink(), `Windows analysis resource missing: ${name}`); }
  const identity = JSON.parse(await readFile(join(executionRoot, 'identity.json'), 'utf8'));
  const executableBytes = await readFile(join(executionRoot, 'sestina-windows-execution.exe'));
  assert.equal(identity.profile, 'windows-lpac-stdio-v1'); assert.equal(identity.sha256, sha256(executableBytes));
  const manifestBytes = await readFile(join(pythonRoot, 'runtime-manifest.json'));
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  assert.equal(manifest.runtime, 'CPython'); assert.equal(manifest.version, '3.12.10'); assert.equal(manifest.dependencies, 'standard_library_only');
  assert.ok(Array.isArray(manifest.files) && manifest.files.length > 0);
  const seen = new Set();
  for (const item of manifest.files) {
    assert.match(item.path, /^[A-Za-z0-9_.\/-]+$/); assert.ok(!item.path.startsWith('/') && !item.path.split('/').some((part) => !part || ['.', '..'].includes(part)));
    assert.match(item.sha256, /^[a-f0-9]{64}$/); assert.ok(!seen.has(item.path)); seen.add(item.path);
    const path = resolve(pythonRoot, item.path); assert.ok(within(pythonRoot, path));
    const stat = await lstat(path); assert.ok(stat.isFile() && !stat.isSymbolicLink()); assert.equal(sha256(await readFile(path)), item.sha256, `Python runtime hash mismatch: ${item.path}`);
  }
  assert.ok(seen.has('python.exe') && seen.has('python312.dll') && seen.has('python312._pth'));
  const isolationProfile = { version: 'linux-single-process/1.0.0', memoryBytes: 268435456, cpuSeconds: 4, timeoutMs: 5000, maxInputBytes: 2097152, maxCodeBytes: 262144, maxOutputBytes: 1048576, maxFiles: 4, maxWritableBytes: 4194304, maxProcesses: 1, maxOpenFiles: 32, maxLogBytes: 65536 };
  const windowsProfile = { version: 'windows-lpac-stdio-v1', platform: 'win32/x64', network: 'no_network_capabilities', files: 'approved_snapshot_readonly', output: 'bounded_stdio_only', processes: 1, profile: 'removed_before_dispatch' };
  const profileDigest = sha256(JSON.stringify({ profile: windowsProfile, limits: isolationProfile, outputSlots: ['statistics.json', 'result.json', 'result.csv', 'result.txt'] }));
  const launcherDigest = sha256(JSON.stringify(identity));
  const runnerDigest = sha256(await readFile(join(executionRoot, 'analysis-runner.py')));
  const runtimeIdentityDigest = sha256(JSON.stringify({ launcher: launcherDigest, manifest, runner: runnerDigest, profile: profileDigest }));
  report.installedPython = { source: 'installer_resources', verified: true, relativeRoot: relative(installedResources, executionRoot).replaceAll('\\', '/'), runtime: manifest.runtime, version: manifest.version, dependencies: manifest.dependencies, filesVerified: manifest.files.length, manifestSha256: sha256(manifestBytes), launcherSha256: identity.sha256, pythonSha256: manifest.files.find((item) => item.path === 'python.exe')?.sha256, runtimeIdentityDigest };
  return runtimeIdentityDigest;
};
const shutdown = async (analysisProcesses = []) => {
  if (!app) return;
  const owned = app.process();
  assert.ok(page && !page.isClosed(), 'closeWindow must be invoked through this Electron instance before disposal');
  const cleanup = { closeWindowQuiesced: false, childPid: owned.pid, childExited: false, receiptDelivery: 'pending' };
  try {
    const reply = await page.evaluate(() => window.sestinaDesktop.methods.closeWindow());
    assert.equal(reply.ok, true, 'the app closeWindow API must finish quiescence successfully');
    assert.equal(reply.value?.closed, true, 'the app closeWindow API must report its own closed result');
    cleanup.receiptDelivery = 'renderer_received_closed_reply';
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('Target page, context or browser has been closed')) throw error;
    cleanup.receiptDelivery = 'renderer_closed_before_reply';
  }
  await expect.poll(() => owned.exitCode !== null || owned.signalCode !== null, { timeout: 45000, intervals: [100, 250, 500, 1000] }).toBe(true);
  cleanup.childExited = owned.exitCode !== null || owned.signalCode !== null;
  assert.equal(cleanup.childExited, true, 'the Electron child process must exit after closeWindow quiescence');
  if (analysisProcesses.length) cleanup.ownedHostProcesses = await waitForOwnedProcessesExit(analysisProcesses, 'closeWindow');
  report.cleanup = cleanup; report.cleanupHistory.push(cleanup); app = undefined; page = undefined; return cleanup;
};
const launch = async () => {
  app = await _electron.launch(options); page = await app.firstWindow(); page.setDefaultTimeout(20000); await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  page.on('pageerror', (error) => report.errors.push(error.message));
  if (installedExecutable) {
    const runtime = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, version: app.getVersion() })); assert.equal(runtime.packaged, true);
    if (!report.installedRuntime) { await verifyInstalledPi(runtime.resourcesPath); report.pythonIdentityDigest = await verifyInstalledPython(); }
    report.installation = { ...runtime, graphicsFlags: 'installed_default_chromium_configuration' };
  }
};
const shot = async (name, target = page, viewportTarget = null) => {
  let viewport;
  if (target === page && viewportTarget) {
    await expect.poll(async () => {
      viewport = await target.evaluate(async (query) => {
      const find = () => query.selector
        ? document.querySelector(query.selector)
        : [...document.querySelectorAll(query.tag)].find((element) => element.textContent?.includes(query.text)) ?? null;
      const initial = find();
      if (!initial) return null;
      initial.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await new Promise((resolve) => setTimeout(resolve, 120));
      const element = find();
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      const visible = rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
      return { visible, top: rect.top, left: rect.left, bottom: rect.bottom, right: rect.right, viewportHeight: innerHeight, viewportWidth: innerWidth };
      }, viewportTarget);
      return viewport?.visible === true;
    }, { timeout: 5000, intervals: [100, 250, 500] }).toBe(true);
    assert.ok(viewport.visible, `${name}: screenshot target must be in the actual window viewport`);
  } else {
    await target.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))); await target.waitForTimeout(120);
  }
  const png = await app.evaluate(async ({ BrowserWindow }, url) => (await BrowserWindow.getAllWindows().find((window) => window.webContents.getURL() === url).capturePage()).toPNG().toString('base64'), target.url());
  const path = join(area, `${name}.png`); await writeFile(path, Buffer.from(png, 'base64')); report.screenshots.push(path);
  if (viewport) report.viewportEvidence.push({ name, screenshot: path, ...viewport });
  return path;
};
const read = async (action, input, projection, projectionValue) => {
  const projectionActions = {
    run_status: 'agent_read',
    plan_count: 'agent_analysis_plans',
    plan_execution_status: 'agent_analysis_plans',
    review_status: 'read',
    run_goal_exists: 'agent_list',
  };
  if (projection !== undefined && projectionActions[projection] !== action)
    throw Error('invalid_read_projection');
  const started = process.hrtime.bigint();
  try {
    return await page.evaluate(async ({ action, input, projection, projectionValue }) => {
      const session = (await window.sestinaDesktop.methods.kernelStatus()).value;
      const result = await window.sestinaDesktop.commands[action]({ action, projectId: session.projectId, sessionGeneration: session.sessionGeneration, ...(action === 'read' ? { reviewId: input } : input ? { input } : {}) });
      if (!result.ok) throw Error(JSON.stringify(result.error));
      const value = result.value;
      if (projection === undefined) return value;
      if (projection === 'run_status') {
        if (typeof value?.run?.status !== 'string') throw Error('invalid_read_projection_result');
        return value.run.status;
      }
      if (projection === 'plan_count') {
        if (!Array.isArray(value)) throw Error('invalid_read_projection_result');
        return value.length;
      }
      if (projection === 'plan_execution_status') {
        if (!Array.isArray(value)) throw Error('invalid_read_projection_result');
        const status = value[0]?.team?.execution?.status;
        if (status !== undefined && typeof status !== 'string') throw Error('invalid_read_projection_result');
        return status ?? null;
      }
      if (projection === 'review_status') {
        if (typeof value?.review?.status !== 'string') throw Error('invalid_read_projection_result');
        return value.review.status;
      }
      if (projection === 'run_goal_exists') {
        if (!Array.isArray(value) || typeof projectionValue !== 'string') throw Error('invalid_read_projection_result');
        return value.some((run) => run?.goal === projectionValue);
      }
      throw Error('invalid_read_projection');
    }, { action, input, projection, projectionValue });
  } finally {
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    const metric = report.readMetrics[action] ??= { count: 0, totalMs: 0, maxMs: 0, byProjection: {} };
    const projectionMetric = metric.byProjection[projection ?? 'full'] ??= { count: 0, totalMs: 0, maxMs: 0 };
    for (const bucket of [metric, projectionMetric]) {
      bucket.count++;
      bucket.totalMs = Number((bucket.totalMs + elapsedMs).toFixed(3));
      bucket.maxMs = Math.max(bucket.maxMs, Number(elapsedMs.toFixed(3)));
    }
  }
};
const pick = async () => { await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project); await page.getByRole('button', { name: '选择文件夹', exact: true }).click(); };
const trusted = async (trigger, required, name, cancel = false, next = false) => {
  const pending = app.waitForEvent('window'); await trigger(); const modal = await pending; await modal.waitForURL(/trusted-preview\.html$/);
  for (const text of required) await expect(modal.locator('pre')).toContainText(text);
  assert.equal(await modal.evaluate(() => typeof window.sestinaDesktop), 'undefined'); await shot(name, modal);
  const following = next ? app.waitForEvent('window') : undefined; await modal.locator(cancel ? '#cancel' : '#confirm').click(); await expect.poll(() => modal.isClosed()).toBe(true); return following;
};
const clickWithSyntheticDraftNavigation = async (target) => {
  await target.click();
  const discard = page.getByRole('button', { name: /^(?:放弃修改并离开|Discard changes and leave)$/u });
  if (await discard.isVisible()) {
    await expect(page.getByRole('dialog')).toContainText(/未保存的文字只保留在当前窗口|Unsaved text is held only in this window/u);
    await discard.click();
    await expect(discard).not.toBeVisible();
    report.syntheticDraftNavigationDiscards = (report.syntheticDraftNavigationDiscards ?? 0) + 1;
  }
};
const openRunDetails = async () => {
  const summary = page.locator('details > summary').filter({ hasText: /^(运行详情|Run details)$/u });
  await expect(summary).toBeVisible();
  if (!(await summary.evaluate(element => element.parentElement.open))) await summary.click();
};
const selectRun = async (goal) => {
  await clickWithSyntheticDraftNavigation((await projectSection(page, "研究任务", clickWithSyntheticDraftNavigation)));
  await showTaskList(page, clickWithSyntheticDraftNavigation);
  const button = page.getByRole('button').filter({ hasText: goal }).first(); await clickWithSyntheticDraftNavigation(button);
};
const ensurePiExecutionHost = async () => {
  const discover = page.getByRole('button', { name: '发现本机入口', exact: true });
  if (!(await discover.isVisible())) await openHostPanel(page);
  await discover.click();
  const card = page.getByRole('region', { name: 'Pi CLI', exact: true });
  await card.getByRole('button', { name: '选择用于候选交接', exact: true }).click();
  if (!(await card.innerText()).includes('可运行（任务须批准）')) {
    await page.getByLabel('可选：指定已安装可执行文件（用于连接探测）', { exact: true }).fill(piEntry);
    await trusted(() => card.getByRole('button', { name: '探测可用协议（不调用模型）', exact: true }).click(), ['pi-cli'], 'restored-host-probe');
    await expect(card).toContainText('运行时可用，认证未配置', { timeout: 45000 });
    await card.getByText('本次会话的网络与 API 凭证', { exact: true }).click();
    await card.getByLabel('允许一个明确接收方（或本地合成服务）', { exact: true }).check();
    await card.getByLabel('接收方来源（不含路径）', { exact: true }).fill(origin);
    await card.getByLabel('请求模型标识（实际模型未经核验）', { exact: true }).fill('synthetic-model');
    await card.getByLabel('最长连接窗口（毫秒，1–300000）', { exact: true }).fill('300000');
    await card.getByLabel('最多双向字节数（1–16777216）', { exact: true }).fill('8388608');
    await card.getByLabel('在独立原生窗口输入自己的 API 密钥（当前联网配方必需）', { exact: true }).check();
    const key = await trusted(() => card.getByRole('button', { name: '原生确认后使用此会话配置', exact: true }).click(), [origin, '本地合成工程服务'], 'restored-host-session', false, true);
    await key.waitForURL(/trusted-preview\.html$/);
    await key.getByLabel('API 密钥', { exact: true }).fill('synthetic-ui-engineering-key'); await key.locator('#confirm').click();
  }
  await expect(card).toContainText('可运行（任务须批准）', { timeout: 90000 });
  await card.getByRole('button', { name: '选为任务执行 Host（需单独授权与能力核验）', exact: true }).click();
};
const saveTask = async (goal, mode = 'independent') => {
  await clickWithSyntheticDraftNavigation((await projectSection(page, "研究任务", clickWithSyntheticDraftNavigation)));
  await ensurePiExecutionHost();
  const input = page.getByLabel('待核查论断或任务目标', { exact: true });
  if (!(await input.isVisible())) await ensureTaskWorkflow(page, "general");
  await input.fill(goal); await page.getByRole('group', { name: '建立任务', exact: true }).getByLabel('合成团队数据.json · 当前版本', { exact: true }).check();
  await page.getByLabel('请求授权方式', { exact: true }).selectOption('delegated_task'); await page.getByLabel('协作方式', { exact: true }).selectOption(mode);
  const analysis = page.getByLabel('允许团队分配一名分析负责人（方案仍须逐项确认）', { exact: true });
  await expect(analysis).toBeVisible(); if (!(await analysis.isChecked())) await analysis.check();
  await page.getByRole('group', { name: '建立任务', exact: true }).getByLabel('模型请求总次数', { exact: true }).fill('80');
  await page.getByRole('group', { name: '建立任务', exact: true }).getByLabel('工具调用总次数', { exact: true }).fill('120');
  await page.getByLabel('同时在途模型请求上限', { exact: true }).fill('2'); await page.getByLabel('累计 token 保守预留上限', { exact: true }).fill('10000000');
  await page.getByRole('button', { name: '保存任务草稿', exact: true }).click();
  await expect.poll(() => read('agent_list', undefined, 'run_goal_exists', goal)).toBe(true);
  return (await read('agent_list')).find((run) => run.goal === goal);
};
const approveScopeAndStart = async (run, stage) => {
  const preview = await read('agent_preview', { runId: run.id });
  assert.ok(preview.run.scope.tools.includes('propose_analysis') && preview.run.scope.tools.includes('execute_analysis') && preview.run.scope.tools.includes('read_analysis'));
  await trusted(() => page.getByRole('button', { name: '批准任务范围', exact: true }).click(), ['propose_analysis', 'execute_analysis', 'read_analysis', 'read_source'], `${stage}-scope`);
  await page.getByRole('button', { name: '开始任务', exact: true }).click();
};
const waitPlan = async (runId) => {
  await expect.poll(() => read('agent_analysis_plans', { runId }, 'plan_count'), { timeout: 180000, intervals: [1000, 2000, 5000] }).toBeGreaterThan(0);
  const plans = await read('agent_analysis_plans', { runId }); return plans.at(-1);
};
const planReview = async (runId, name) => {
  await selectRun((await read('agent_read', { runId })).run.goal);
  const summary = page.getByRole('group', { name, exact: true }); await summary.scrollIntoViewIfNeeded();
  await clickWithSyntheticDraftNavigation(summary.getByRole('button', { name: '进入审议', exact: true })); await page.waitForURL(/\/project\/reviews\/[^/]+$/);
  const reviewId = decodeURIComponent(new URL(page.url()).pathname.split('/').at(-1)); assert.equal((await read('read', reviewId)).review.status, 'draft'); return reviewId;
};
const setAppearance = async (en, theme) => {
  const width = theme === 'high-contrast' ? 1100 : 1440;
  const contentWidth = await app.evaluate(({ BrowserWindow }, nextWidth) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.setContentSize(nextWidth, 900);
    return window.getContentSize()[0];
  }, width);
  await openPreferences(page);
  const radio = theme === 'high-contrast' ? en ? 'High contrast' : '高对比' : theme === 'dark' ? en ? 'Dark' : '深色' : en ? 'Light' : '浅色';
  await page.getByRole('radio', { name: radio, exact: true }).check(); await page.getByRole('button', { name: en ? 'Apply appearance' : '应用外观', exact: true }).click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme.replaceAll('-', '_'));
  return contentWidth;
};

try {
  await launch(); await pick(); await page.getByText('在此文件夹创建项目', { exact: true }).click();
  await page.getByLabel('项目名称', { exact: true }).fill('Windows Pi 团队分析合成验收'); await page.getByRole('checkbox').check(); await page.getByRole('button', { name: '创建项目', exact: true }).click();
  report.stage = 'synthetic-project-brief';
  await page.getByRole('link', { name: '项目', exact: true }).click();
  await page.getByRole('button', { name: '研究简报', exact: true }).click();
  await page.getByRole('textbox', { name: '研究问题', exact: true }).fill('按预先确认的去重与缺失处理规则，怎样核对合成数据的描述统计与解释边界？');
  await page.getByRole('textbox', { name: '当前任务', exact: true }).fill('由分析负责人执行一次批准的合成分析，检查者复核真实输入、代码和结果，由用户决定是否采纳汇总。');
  await page.getByLabel('本次修改的理由', { exact: true }).fill('仅用于Windows安装态团队分析验收，不使用真实研究资料，不作因果推断。');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect(page.getByText('草稿已保存，请核对修改后再确认。', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '查看修改并确认', exact: true }).click();
  await page.waitForURL(/\/project\/reviews\/[^/]+$/);
  const briefReviewId = decodeURIComponent(new URL(page.url()).pathname.split('/').at(-1));
  await expect(page.getByRole('heading', { name: '待确认的修改', exact: true })).toBeVisible();
  await trusted(() => page.getByRole('button', { name: '确认并保存', exact: true }).click(), ['合成数据', 'patch_brief'], 'synthetic-project-brief');
  await expect(page.getByRole('heading', { name: '保存结果', exact: true })).toBeVisible();
  const briefReview = await read('read', briefReviewId);
  assert.equal(briefReview.review.status, 'committed'); assert.ok(briefReview.review.terminalOutcome?.receiptId);
  assert.ok(briefReview.review.terminalOutcome.resultingObjects.some((object) => object.kind === 'brief'));
  report.syntheticBrief = { reviewId: briefReviewId, receiptId: briefReview.review.terminalOutcome.receiptId };
  report.stage = 'material'; await (await projectSection(page, "材料与来源")).click();
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, inputPath);
  await ensureMaterialMode(page, "file"); await page.getByRole('button', { name: '选择本地文件', exact: true }).click(); await page.getByRole('button', { name: '准备采纳审议', exact: true }).click();
  await trusted(() => page.getByRole('button', { name: '确认并保存', exact: true }).click(), ['合成团队数据.json'], 'material');
  await (await projectSection(page, "研究任务")).click(); await openHostPanel(page); await page.getByRole('button', { name: '发现本机入口', exact: true }).click();
  const card = page.getByRole('region', { name: 'Pi CLI', exact: true }); await card.getByRole('button', { name: '选择用于候选交接', exact: true }).click();
  await page.getByLabel('可选：指定已安装可执行文件（用于连接探测）', { exact: true }).fill(piEntry);
  await trusted(() => card.getByRole('button', { name: '探测可用协议（不调用模型）', exact: true }).click(), ['pi-cli'], 'probe'); await expect(card).toContainText('运行时可用，认证未配置', { timeout: 45000 });
  await card.getByText('本次会话的网络与 API 凭证', { exact: true }).click(); await card.getByLabel('允许一个明确接收方（或本地合成服务）', { exact: true }).check();
  await card.getByLabel('接收方来源（不含路径）', { exact: true }).fill(origin); await card.getByLabel('请求模型标识（实际模型未经核验）', { exact: true }).fill('synthetic-model');
  await card.getByLabel('最长连接窗口（毫秒，1–300000）', { exact: true }).fill('300000'); await card.getByLabel('最多双向字节数（1–16777216）', { exact: true }).fill('8388608');
  await card.getByLabel('在独立原生窗口输入自己的 API 密钥（当前联网配方必需）', { exact: true }).check();
  const key = await trusted(() => card.getByRole('button', { name: '原生确认后使用此会话配置', exact: true }).click(), [origin, '本地合成工程服务'], 'session', false, true);
  await key.waitForURL(/trusted-preview\.html$/); await key.getByLabel('API 密钥', { exact: true }).fill('synthetic-ui-engineering-key'); await key.locator('#confirm').click();
  await expect(card).toContainText('可运行（任务须批准）', { timeout: 90000 }); await card.getByRole('button', { name: '选为任务执行 Host（需单独授权与能力核验）', exact: true }).click();

  report.stage = 'correct-team-analysis'; beginFixture({ mode: 'independent', scenario: 'correct', executionDelayMs: 1200 });
  const correct = await saveTask('核对合成数据去重、缺失处理与组别均值'); report.runId = correct.id;
  assert.equal((await read('agent_preview', { runId: correct.id })).outboundRequest, null);
  await expect(page.getByLabel('允许团队分配一名分析负责人（方案仍须逐项确认）', { exact: true })).toBeChecked();
  await approveScopeAndStart(correct, 'correct');
  let correctPlan = await waitPlan(correct.id); report.planId = correctPlan.plan.planId;
  assert.equal(correctPlan.approved, false); assert.equal(correctPlan.team.execution.status, 'not_started');
  assert.match(correctPlan.plan.input.snapshotDigest, /^[a-f0-9]{64}$/);
  if (installedExecutable) assert.equal(correctPlan.plan.environment.runtimeIdentityDigest, report.pythonIdentityDigest);
  const analysisPanel = page.getByRole('region', { name: '任务内分析', exact: true });
  await expect(analysisPanel).toContainText('等待分析负责人执行'); await expect(analysisPanel).toContainText('subject_group_value_keep_first');
  await expect(analysisPanel).toContainText('源材料摘要'); await expect(analysisPanel).toContainText('执行输入快照摘要');
  await expect(analysisPanel).toContainText(correctPlan.plan.input.digest); await expect(analysisPanel).toContainText(correctPlan.plan.input.snapshotDigest);
  await expect(analysisPanel).toContainText('等待分析结果');
  await expect(analysisPanel.getByLabel('待批准分析代码')).toContainText('seen');
  const teamAnalysisStatus = analysisPanel.getByRole('region', { name: '团队分析状态', exact: true });
  await shot('awaiting-team-plan', page, { selector: '[aria-label="团队分析状态"]' });
  const approvePlan = () => page.getByRole('button', { name: '确认分析方案并继续', exact: true }).click();
  await trusted(approvePlan, ['input', 'codeDigest', 'statistics.json', '本次仅批准本地执行'], 'analysis-declined', true);
  const declinedPlan = (await read('agent_analysis_plans', { runId: correct.id }))[0];
  assert.equal(declinedPlan.approved, false); assert.equal(declinedPlan.plan.planId, correctPlan.plan.planId); assert.equal(declinedPlan.planDigest, correctPlan.planDigest);
  await trusted(approvePlan, ['input', 'codeDigest', 'statistics.json', '本次仅批准本地执行'], 'analysis-approved');
  const approvedPlan = (await read('agent_analysis_plans', { runId: correct.id }))[0];
  assert.equal(approvedPlan.approved, true); assert.equal(approvedPlan.plan.planId, correctPlan.plan.planId); assert.equal(approvedPlan.planDigest, correctPlan.planDigest);
  assert.ok(approvedPlan.team.approvalMessageId);
  const currentPlanSummary = analysisPanel.locator('details > summary').filter({ hasText: '已批准' }).last();
  if (!(await currentPlanSummary.evaluate((element) => element.parentElement?.getAttribute('open') !== null))) await currentPlanSummary.click();
  await expect(teamAnalysisStatus).toBeVisible();
  const executionStates = [];
  await expect.poll(async () => {
    const status = await read('agent_analysis_plans', { runId: correct.id }, 'plan_execution_status');
    if (status && executionStates.at(-1) !== status) executionStates.push(status);
    return status === 'running' || status === 'completed';
  }, { timeout: 90000, intervals: [1000, 2000, 5000] }).toBe(true);
  const observedExecutionStatus = (await read('agent_analysis_plans', { runId: correct.id }))[0].team.execution.status;
  assert.ok(observedExecutionStatus === 'running' || observedExecutionStatus === 'completed');
  if (observedExecutionStatus === 'running') await expect(analysisPanel).toContainText('正在分析');
  else await expect(analysisPanel).toContainText('分析作业已完成，等待团队复核');
  if (observedExecutionStatus === 'running') await expect(analysisPanel).toContainText('等待分析结果');
  await shot(observedExecutionStatus === 'running' ? 'analysis-running' : 'analysis-job-complete-awaiting-review', page, { selector: '[aria-label="团队分析状态"]' });
  await expect.poll(() => read('agent_read', { runId: correct.id }, 'run_status'), { timeout: 300000, intervals: [1000, 2000, 5000] }).toBe('completed');
  assert.equal(fixtureError, undefined);
  const correctDetail = await read('agent_read', { runId: correct.id }); assert.equal(correctDetail.budget.analysis.jobs, 1); assert.equal(correctDetail.budget.analysis.unknownJobs, 0);
  correctPlan = (await read('agent_analysis_plans', { runId: correct.id }))[0]; assert.equal(correctPlan.team.execution.status, 'completed');
  const correctServiceEntry = services.findLast((entry) => entry.options.scenario === 'correct'); assert.ok(correctServiceEntry);
  const correctEvents = correctServiceEntry.service.events;
  const proposal = correctEvents.find((event) => event.kind === 'plan_proposed'); assert.ok(proposal); assert.equal(proposal.planId, correctPlan.plan.planId);
  const ownerAssignment = correctEvents.find((event) => event.kind === 'task_assigned' && event.taskId === correctServiceEntry.service.ownerTaskId); const reviewerAssignment = correctEvents.find((event) => event.kind === 'task_assigned' && event.taskId === correctServiceEntry.service.reviewerTaskId);
  assert.ok(ownerAssignment && reviewerAssignment);
  assert.ok(ownerAssignment.tools.includes('propose_analysis') && ownerAssignment.tools.includes('execute_analysis') && ownerAssignment.tools.includes('read_analysis'));
  assert.ok(reviewerAssignment.tools.includes('read_analysis') && !reviewerAssignment.tools.includes('propose_analysis') && !reviewerAssignment.tools.includes('execute_analysis'));
  const ownerReads = correctEvents.filter((event) => event.kind === 'analysis_read' && event.agentId === ownerAssignment.agentId);
  const reviewerReads = correctEvents.filter((event) => event.kind === 'analysis_read' && event.agentId === reviewerAssignment.agentId);
  assert.ok(ownerReads.some((event) => event.artifactName === 'analysis.py' && event.text.includes('def analyze')));
  assert.ok(reviewerReads.some((event) => event.artifactName === 'analysis.py' && event.text.includes('def analyze')));
  const reviewerStatsRead = reviewerReads.find((event) => event.artifactName === 'statistics.json'); assert.ok(reviewerStatsRead);
  const realStats = JSON.parse(reviewerStatsRead.text); assert.equal(realStats.inputRows, 6); assert.equal(realStats.uniqueRows, 5); assert.equal(realStats.duplicateRows, 1); assert.equal(realStats.missingValueRows, 1); assert.equal(realStats.sum, 36); assert.equal(realStats.mean, 9);
  assert.equal(correctEvents.filter((event) => event.kind === 'tool_result' && event.agentId === ownerAssignment.agentId && event.toolName === 'execute_analysis').length, 1);
  const summary = correctDetail.records.find((record) => record.kind === 'candidate' && record.payload.name === '团队分析复核汇总.md' && record.agentId === 'coordinator'); assert.ok(summary);
  assert.ok(Array.isArray(summary.payload.analysisRefs) && summary.payload.analysisRefs.length >= 3);
  const planArtifacts = correctPlan.team.artifacts;
  for (const ref of summary.payload.analysisRefs) assert.ok(planArtifacts.some((artifact) => artifact.candidateId === ref.candidateId && artifact.digest === ref.digest && artifact.name === ref.artifactName));
  assert.ok(Array.isArray(summary.payload.sources) && summary.payload.sources.some((source) => source.artifactId === correctPlan.plan.request.artifactId && source.revisionId === correctPlan.plan.request.revisionId));
  report.analysis = { executionCount: correctDetail.budget.analysis.jobs, planId: correctPlan.plan.planId, approvalMessageId: correctPlan.team.approvalMessageId, ownerTaskId: correctPlan.team.ownerTaskId, ownerAgentId: correctPlan.team.ownerAgentId,
    reviewerReadCode: reviewerReads.some((event) => event.artifactName === 'analysis.py'), reviewerReadResult: reviewerReads.some((event) => event.artifactName === 'statistics.json'),
    coordinatorArtifactRefs: summary.payload.analysisRefs.length >= 3, jobCompleted: correctPlan.team.execution.status === 'completed', ownerExecutionCount: 1,
    observedExecutionStates: [...new Set(executionStates)],
    reviewerReadEvidence: reviewerReads.map(({ artifactName, candidateId, digest, bytes }) => ({ artifactName, candidateId, digest, bytes })) };

  await openRunDetails();
  const approvedSummary = analysisPanel.locator('details > summary').filter({ hasText: '已批准' }).last();
  await expect(approvedSummary).toBeVisible();
  if (!(await approvedSummary.evaluate(element => element.parentElement.open))) await approvedSummary.click();
  const reviewerDelivered = analysisPanel.getByRole('listitem').filter({ hasText: '复核候选已交付' }).first();
  await expect(reviewerDelivered).toBeVisible();
  await shot('analysis-review-complete', page, { tag: 'li', text: '复核候选已交付' });

  report.stage = 'candidate-source-and-artifact-links'; await selectRun(correct.goal);
  const summaryGroup = page.getByRole('group', { name: '团队分析复核汇总.md', exact: true }); await summaryGroup.scrollIntoViewIfNeeded();
  await summaryGroup.getByText('来源版本与核查状态', { exact: true }).click();
  const sourceLink = summaryGroup.getByRole('link', { name: '查看来源材料与版本', exact: true }).first(); await expect(sourceLink).toBeVisible();
  const sourceHref = await sourceLink.getAttribute('href'); assert.ok(sourceHref);
  const sourceTarget = new URL(sourceHref, page.url());
  assert.equal(sourceTarget.searchParams.get('artifact'), correctPlan.plan.request.artifactId); assert.equal(sourceTarget.searchParams.get('revision'), correctPlan.plan.request.revisionId);
  await clickWithSyntheticDraftNavigation(sourceLink);
  await expect((await projectSection(page, "材料与来源"))).toBeVisible(); await expect(page.getByText('合成团队数据.json', { exact: false }).first()).toBeVisible();
  assert.equal(new URL(page.url()).searchParams.get('artifact'), correctPlan.plan.request.artifactId); assert.equal(new URL(page.url()).searchParams.get('revision'), correctPlan.plan.request.revisionId);
  const materialCard = page.locator('article').filter({ has: page.getByRole('heading', { name: /合成团队数据\.json/u }) }).first();
  await expect(materialCard.getByRole('button').filter({ hasText: /^v1/u }).first()).toHaveAttribute('aria-pressed', 'true');
  const materialReader = page.getByRole('region', { name: '材料阅读区', exact: true });
  await expect(materialReader).toContainText('sestina-json/1');
  await expect(materialReader.getByRole('heading', { name: '合成团队数据.json', exact: true })).toBeVisible();
  await shot('source-return-link', page, { selector: '[aria-label="材料阅读区"] h2' });
  await selectRun(correct.goal);
  const analysisRegion = page.getByRole('region', { name: '任务内分析', exact: true });
  for (const artifactName of ['analysis.py', 'statistics.json']) {
    const refsSummary = summaryGroup.getByText('关联的分析计划与产物', { exact: true });
    if (!(await refsSummary.evaluate((element) => element.parentElement?.getAttribute('open') !== null))) await refsSummary.click();
    const summaryArtifactLink = summaryGroup.getByRole('link', { name: artifactName, exact: true }); await expect(summaryArtifactLink).toBeVisible();
    const artifact = correctPlan.team.artifacts.find((item) => item.name === artifactName); assert.ok(artifact);
    await summaryArtifactLink.click();
    const artifactRow = page.locator(`[id="analysis-artifact-${encodeURIComponent(artifact.candidateId)}"]`);
    await expect(artifactRow).toBeInViewport();
    const artifactShotName = artifactName === 'analysis.py' ? 'summary-link-to-analysis-code' : 'summary-link-to-analysis-results';
    await shot(artifactShotName, page, { selector: `[id="analysis-artifact-${encodeURIComponent(artifact.candidateId)}"]` });
    await artifactRow.getByRole('button', { name: `查看 ${artifactName}`, exact: true }).click();
    const artifactPreview = analysisRegion.getByRole('region', { name: '分析产物预览', exact: true }); await expect(artifactPreview).toContainText('已核对候选字节与摘要'); await expect(artifactPreview).toContainText(artifactName);
    if (artifactName === 'analysis.py') {
      const actualCode = await artifactPreview.locator('pre').innerText(); assert.ok(actualCode.includes('def analyze') && actualCode.length > 1024);
    }
    const returnLink = artifactRow.getByRole('link', { name: '团队分析复核汇总.md', exact: true }); await expect(returnLink).toBeVisible(); await returnLink.click();
    await expect(summaryGroup).toBeInViewport();
    await shot(artifactName === 'analysis.py' ? 'analysis-code-return-to-summary' : 'analysis-results-return-to-summary', page, { selector: '[role="group"][aria-label="团队分析复核汇总.md"]' });
  }
  report.reviewId = await planReview(correct.id, '团队分析复核汇总.md');
  await expect.poll(() => read('read', report.reviewId, 'review_status')).toBe('draft');
  await page.getByRole('button', { name: '跳过评估，继续处理', exact: true }).click();
  await page.getByRole('combobox', { name: '研究操作', exact: true }).selectOption('create_decision');
  await page.getByRole('textbox', { name: '具体内容', exact: true }).fill('采纳合成团队分析复核汇总；保留去重与缺失处理边界，不作因果推断。');
  await page.getByRole('textbox', { name: '理由', exact: true }).fill('用户已核对原材料版本、实际执行清单、代码、统计结果及团队分歧后，决定采纳此有边界的汇总。');
  await page.getByRole('button', { name: '查看修改', exact: true }).click();
  await expect(page.getByRole('heading', { name: '待确认的修改', exact: true })).toBeVisible();
  await trusted(() => page.getByRole('button', { name: '确认并保存', exact: true }).click(), ['采纳合成团队分析复核汇总'], 'adopt-team-analysis-review');
  await expect(page.getByRole('heading', { name: '保存结果', exact: true })).toBeVisible();
  const correctReview = await read('read', report.reviewId); assert.equal(correctReview.review.status, 'committed'); assert.ok(correctReview.review.terminalOutcome?.receiptId);
  const formalObject = correctReview.review.terminalOutcome.resultingObjects.find((object) => object.kind === 'decision'); assert.ok(formalObject);
  report.correctReviewApplied = true; report.formalObjectId = formalObject.id; report.formalObjectVersion = formalObject.version;
  report.formalObjectKind = formalObject.kind; report.correctReviewReceiptId = correctReview.review.terminalOutcome.receiptId;
  report.correctReviewOutcome = correctReview.review.terminalOutcome;

  report.stage = 'synthetic-method-error'; beginFixture({ mode: 'independent', scenario: 'method_error' });
  const errorRun = await saveTask('明确的 synthetic_method_error：核对批准去重规则是否实际执行'); report.methodErrorRunId = errorRun.id;
  await approveScopeAndStart(errorRun, 'method-error'); await waitPlan(errorRun.id);
  const errorApprove = () => page.getByRole('button', { name: '确认分析方案并继续', exact: true }).click();
  await trusted(errorApprove, ['input', 'codeDigest', 'statistics.json', '本次仅批准本地执行'], 'method-error-approved');
  await expect.poll(() => read('agent_read', { runId: errorRun.id }, 'run_status'), { timeout: 300000, intervals: [1000, 2000, 5000] }).toBe('completed');
  const errorDetail = await read('agent_read', { runId: errorRun.id }); assert.equal(errorDetail.budget.analysis.jobs, 1);
  const errorEntry = services.findLast((entry) => entry.options.scenario === 'method_error'); assert.ok(errorEntry);
  const errorEvents = errorEntry.service.events;
  const errorReviewerAssignment = errorEvents.find((event) => event.kind === 'task_assigned' && event.taskId === errorEntry.service.reviewerTaskId); assert.ok(errorReviewerAssignment);
  const errorStatsEvent = errorEvents.find((event) => event.kind === 'analysis_read' && event.agentId === errorReviewerAssignment.agentId && event.artifactName === 'statistics.json'); assert.ok(errorStatsEvent);
  const errorStats = JSON.parse(errorStatsEvent.text); assert.equal(errorStats.inputRows, 6); assert.equal(errorStats.uniqueRows, 6); assert.equal(errorStats.duplicateRows, 0); assert.equal(errorStats.sum, 46); assert.equal(errorStats.mean, 9.2);
  const issueCandidate = errorDetail.records.find((record) => record.kind === 'candidate' && record.payload.name === '核查者方法复核.md'); assert.ok(issueCandidate);
  const issueText = (await read('agent_candidate', { runId: errorRun.id, candidateId: issueCandidate.id, offset: 0, limit: 12000 })).text;
  assert.match(issueText, /bypasses the duplicate check|绕过/u);
  const errorSummary = errorDetail.records.find((record) => record.kind === 'candidate' && record.payload.name === '团队分析复核汇总.md' && record.agentId === 'coordinator'); assert.ok(errorSummary);
  const summaryText = (await read('agent_candidate', { runId: errorRun.id, candidateId: errorSummary.id, offset: 0, limit: 12000 })).text;
  assert.match(summaryText, /真实受限 Python 作业成功退出/u); assert.match(summaryText, /保留分歧|不自动/u); assert.match(summaryText, /46|9\.2/u);
  const finding = errorEvents.find((event) => event.kind === 'review_finding'); assert.ok(finding && finding.scenario === 'method_error' && !finding.methodMatches && !finding.statsMatch);
  const disagreement = errorEvents.some((event) => event.kind === 'message_sent' && event.agentId === errorReviewerAssignment.agentId && event.recipientId === 'coordinator' && /bypasses the duplicate check/u.test(event.body)); assert.equal(disagreement, true);
  assert.deepEqual((await read('read', report.reviewId)).review.terminalOutcome, report.correctReviewOutcome);
  report.syntheticMethodError = { label: 'synthetic_method_error', executionCount: errorDetail.budget.analysis.jobs, issueCandidatePreserved: true, issueCandidateId: issueCandidate.id,
    disagreementPreserved: disagreement && /实际输出|真实受限/u.test(summaryText), reviewPending: true, formalResultUnchanged: true,
    actualStats: { inputRows: errorStats.inputRows, uniqueRows: errorStats.uniqueRows, duplicateRows: errorStats.duplicateRows, sum: errorStats.sum, mean: errorStats.mean } };
  report.errorReviewId = await planReview(errorRun.id, '团队分析复核汇总.md');
  assert.equal((await read('read', report.errorReviewId)).review.status, 'draft'); report.syntheticMethodError.reviewPending = true;

  report.stage = 'appearance'; await selectRun(correct.goal);
  await openRunDetails();
  for (const en of [false, true]) {
    await switchLanguage(page, en ? "en" : "zh-CN");
    const uiAnalysis = page.getByRole('region', { name: en ? 'Task analysis' : '任务内分析', exact: true });
    for (const theme of ['light', 'dark', 'high-contrast']) {
      const desktopWidth = await setAppearance(en, theme);
      const baselineFontPx = await page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).fontSize));
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      const openSummary = uiAnalysis.locator('details > summary').filter({ hasText: en ? 'Approved' : '已批准' }).last();
      if (!(await openSummary.evaluate((element) => element.parentElement?.getAttribute('open') !== null))) await openSummary.click();
      await expect(uiAnalysis.getByRole('region', { name: en ? 'Team analysis status' : '团队分析状态', exact: true })).toBeVisible();
      await expect(uiAnalysis).toContainText(en ? 'Source material digest' : '源材料摘要');
      await expect(uiAnalysis).toContainText(en ? 'Execution input snapshot digest' : '执行输入快照摘要');
      const viewCode = uiAnalysis.getByRole('button', { name: en ? 'View analysis.py' : '查看 analysis.py', exact: true }); await viewCode.click();
      const preview = uiAnalysis.getByRole('region', { name: en ? 'Analysis artifact preview' : '分析产物预览', exact: true });
      await expect(preview).toContainText(en ? 'Candidate bytes and digest verified' : '已核对候选字节与摘要');
      const visibleCode = await preview.locator('pre').innerText(); assert.ok(visibleCode.length > 1024 && visibleCode.includes('def analyze'));
      const screenshot = await shot(`team-analysis-${en ? 'en' : 'zh-CN'}-${theme}-200`, page, { selector: `[aria-label="${en ? 'Analysis artifact preview' : '分析产物预览'}"]` });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const focusable = en ? 'View analysis.py' : '查看 analysis.py'; const focusTarget = uiAnalysis.getByRole('button', { name: focusable, exact: true }); await focusTarget.focus();
      const before = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent);
      await page.keyboard.press('Tab'); const after = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent);
      assert.ok(after && after !== before && await page.evaluate(() => document.activeElement !== document.body));
      const textFontPx = await page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).fontSize));
      const text200Percent = Number.isFinite(baselineFontPx) && Number.isFinite(textFontPx) && Math.abs(textFontPx / baselineFontPx - 2) < 0.02;
      report.appearance.push({ locale: en ? 'en' : 'zh-CN', theme, screenshot, desktopWidths: [desktopWidth], keyboard: true, longContent: visibleCode.length > 1024, text200Percent, viewportVisible: report.viewportEvidence.some((evidence) => evidence.screenshot === screenshot && evidence.visible), baselineFontPx, textFontPx });
      assert.ok(report.appearance.at(-1).longContent && report.appearance.at(-1).text200Percent);
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    }
  }
  await switchLanguage(page, "zh-CN");
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');

  report.stage = 'reopen-no-replay'; const requestsBeforeReopen = report.requestCount; const jobsBeforeReopen = (await read('agent_read', { runId: correct.id })).budget.analysis.jobs;
  await shutdown(); await launch(); await pick(); await page.getByRole('button', { name: '打开项目', exact: true }).click();
  await expect.poll(async () => (await page.evaluate(() => window.sestinaDesktop.methods.kernelStatus())).value?.projectId).toBeTruthy(); await page.waitForTimeout(2500);
  assert.equal(report.requestCount, requestsBeforeReopen); assert.equal((await read('agent_read', { runId: correct.id })).budget.analysis.jobs, jobsBeforeReopen);
  const reopenedCorrectReview = await read('read', report.reviewId); assert.equal(reopenedCorrectReview.review.status, 'committed');
  const reopenedFormalObject = reopenedCorrectReview.review.terminalOutcome.resultingObjects.find((object) => object.id === report.formalObjectId);
  assert.ok(reopenedFormalObject); assert.equal(reopenedFormalObject.version, report.formalObjectVersion); assert.equal(reopenedFormalObject.kind, report.formalObjectKind);
  assert.equal((await read('read', report.errorReviewId)).review.status, 'draft');
  const reopenedPlan = (await read('agent_analysis_plans', { runId: correct.id }))[0]; assert.equal(reopenedPlan.team.execution.status, 'completed'); assert.equal(reopenedPlan.team.execution.jobAttemptId, correctPlan.team.execution.jobAttemptId);
  const reopenedDetail = await read('agent_read', { runId: correct.id });
  const reopenedSummary = reopenedDetail.records.find((record) => record.kind === 'candidate' && record.payload.name === '团队分析复核汇总.md' && record.agentId === 'coordinator'); assert.ok(reopenedSummary);
  assert.deepEqual(reopenedSummary.payload.analysisRefs, summary.payload.analysisRefs);
  assert.ok(reopenedSummary.payload.analysisRefs.some((ref) => ref.artifactName === 'execution-manifest.json'));
  for (const ref of reopenedSummary.payload.analysisRefs) assert.ok(reopenedPlan.team.artifacts.some((artifact) => artifact.candidateId === ref.candidateId && artifact.digest === ref.digest && artifact.name === ref.artifactName));
  await selectRun(correct.goal);
  const reopenedSummaryGroup = page.getByRole('group', { name: '团队分析复核汇总.md', exact: true });
  const reopenedRefsSummary = reopenedSummaryGroup.getByText('关联的分析计划与产物', { exact: true }); await reopenedRefsSummary.click();
  for (const artifactName of [...new Set(reopenedSummary.payload.analysisRefs.map((ref) => ref.artifactName))]) {
    const link = reopenedSummaryGroup.getByRole('link', { name: artifactName, exact: true }); await expect(link).toBeVisible(); await link.click();
    const artifact = reopenedPlan.team.artifacts.find((item) => item.name === artifactName); assert.ok(artifact);
    const artifactRow = page.locator(`[id="analysis-artifact-${encodeURIComponent(artifact.candidateId)}"]`); await expect(artifactRow).toBeInViewport();
    await artifactRow.getByRole('button', { name: `查看 ${artifactName}`, exact: true }).click();
    const reopenedPreview = page.getByRole('region', { name: '任务内分析', exact: true }).getByRole('region', { name: '分析产物预览', exact: true });
    await expect(reopenedPreview).toContainText(artifactName); await expect(reopenedPreview).toContainText('已核对候选字节与摘要');
    if (artifactName === 'execution-manifest.json') {
      const executionManifest = JSON.parse(await reopenedPreview.locator('pre').innerText());
      assert.equal(executionManifest.status, 'completed'); assert.equal(executionManifest.executionIdentity, reopenedPlan.team.execution.executionIdentity);
      if (installedExecutable) assert.equal(executionManifest.identity.environment.runtimeIdentityDigest, report.pythonIdentityDigest);
    }
    const returnLink = artifactRow.getByRole('link', { name: '团队分析复核汇总.md', exact: true }); await expect(returnLink).toBeVisible(); await returnLink.click(); await expect(reopenedSummaryGroup).toBeInViewport();
    if (!(await reopenedRefsSummary.evaluate((element) => element.parentElement?.getAttribute('open') !== null))) await reopenedRefsSummary.click();
  }
  report.reopenedArtifactRefs = true;
  report.reopenedWithoutReplay = true; report.reopenedWithoutRecompute = true;

  report.stage = 'cancel-active-analysis'; beginFixture({ mode: 'independent', scenario: 'correct', executionDelayMs: 25000 });
  const cancelRun = await saveTask('合成受限分析执行期间取消'); report.cancelRunId = cancelRun.id; await approveScopeAndStart(cancelRun, 'cancel-active');
  await waitPlan(cancelRun.id); await trusted(() => page.getByRole('button', { name: '确认分析方案并继续', exact: true }).click(), ['codeDigest', 'statistics.json'], 'cancel-analysis-plan');
  await expect.poll(() => read('agent_analysis_plans', { runId: cancelRun.id }, 'plan_execution_status'), { timeout: 90000 }).toBe('running');
  const cancelElectronPid = await currentElectronPid();
  const cancelPiProcesses = await waitForOwnedPiProcess(cancelElectronPid, 'cancel-active-pi');
  const cancelAnalysisProcesses = await waitForAnalysisProcess(cancelElectronPid, 'cancel-active-analysis');
  const requestsBeforeCancel = report.requestCount;
  await page.getByRole('button', { name: '取消任务', exact: true }).click();
  await expect.poll(() => read('agent_read', { runId: cancelRun.id }, 'run_status'), { timeout: 90000 }).toBe('cancelled');
  report.cancelledPiProcesses = await waitForOwnedProcessesExit(cancelPiProcesses, 'cancel-active-pi');
  report.cancelledAnalysisProcesses = await waitForOwnedProcessesExit(cancelAnalysisProcesses, 'cancel-active-analysis');
  assert.equal(report.requestCount, requestsBeforeCancel, 'cancelling must not replay the active Pi request');
  const cancelledDetail = await read('agent_read', { runId: cancelRun.id }); const cancelledPlan = (await read('agent_analysis_plans', { runId: cancelRun.id }))[0];
  assert.equal(cancelledDetail.run.status, 'cancelled');
  assert.equal(cancelledDetail.budget.analysis.jobs, 1);
  assert.equal(cancelledDetail.budget.analysis.unknownJobs, 0, 'a cancelled analysis must have a known terminal host result');
  assert.equal(cancelledPlan.team.execution.status, 'failed');
  assert.ok(cancelledPlan.team.execution.jobAttemptId);
  assert.ok(cancelledDetail.tasks.every((task) => ['completed', 'cancelled', 'superseded'].includes(String(task.payload.state))));
  report.cancelledAnalysisEvidence = { runStatus: cancelledDetail.run.status, jobAttemptId: cancelledPlan.team.execution.jobAttemptId,
    executionStatus: cancelledPlan.team.execution.status, analysisJobs: cancelledDetail.budget.analysis.jobs,
    unknownJobs: cancelledDetail.budget.analysis.unknownJobs, taskStates: cancelledDetail.tasks.map((task) => task.payload.state) };
  report.cancelledAnalysisStopped = true;

  report.stage = 'close-active-analysis'; beginFixture({ mode: 'independent', scenario: 'correct', executionDelayMs: 25000 });
  const closeRun = await saveTask('合成受限分析执行期间关闭窗口'); report.closeRunId = closeRun.id; await approveScopeAndStart(closeRun, 'close-active');
  await waitPlan(closeRun.id); await trusted(() => page.getByRole('button', { name: '确认分析方案并继续', exact: true }).click(), ['codeDigest', 'statistics.json'], 'close-analysis-plan');
  await expect.poll(() => read('agent_analysis_plans', { runId: closeRun.id }, 'plan_execution_status'), { timeout: 90000 }).toBe('running');
  const closeElectronPid = await currentElectronPid();
  const closePiProcesses = await waitForOwnedPiProcess(closeElectronPid, 'close-active-pi');
  const closeAnalysisProcesses = await waitForAnalysisProcess(closeElectronPid, 'close-active-analysis');
  const requestsBeforeClose = report.requestCount; report.closeActiveCleanup = await shutdown([...closePiProcesses, ...closeAnalysisProcesses]);
  assert.equal(report.closeActiveCleanup.childExited, true);
  await launch(); await pick(); await page.getByRole('button', { name: '打开项目', exact: true }).click();
  await expect.poll(async () => (await page.evaluate(() => window.sestinaDesktop.methods.kernelStatus())).value?.projectId).toBeTruthy(); await page.waitForTimeout(2500);
  const closedDetail = await read('agent_read', { runId: closeRun.id }); const closedPlan = (await read('agent_analysis_plans', { runId: closeRun.id }))[0];
  assert.equal(closedDetail.run.status, 'paused');
  assert.equal(closedDetail.budget.analysis.jobs, 1);
  assert.equal(closedDetail.budget.analysis.unknownJobs, 0, 'a closed app must quiesce the active analysis host before exit');
  assert.ok(closedPlan.team.execution.status === 'failed' && closedPlan.team.execution.jobAttemptId);
  assert.ok(closedDetail.tasks.every((task) => String(task.payload.state) !== 'running'));
  assert.deepEqual(processStillRunning([...closePiProcesses, ...closeAnalysisProcesses]), [], 'Pi and native analysis processes captured before close must be gone after restart');
  assert.equal(report.requestCount, requestsBeforeClose, 'closing and reopening must not replay the active Pi request');
  report.closeActiveCleanup.closeWindowQuiesced = closedDetail.run.status === 'paused' &&
    closedPlan.team.execution.status === 'failed' && Boolean(closedPlan.team.execution.jobAttemptId) &&
    closedDetail.budget.analysis.jobs === 1 && closedDetail.budget.analysis.unknownJobs === 0 &&
    closedDetail.tasks.every((task) => ['completed', 'cancelled', 'superseded'].includes(String(task.payload.state))) &&
    report.closeActiveCleanup.childExited && report.closeActiveCleanup.ownedHostProcesses?.exited === true;
  assert.equal(report.closeActiveCleanup.closeWindowQuiesced, true, 'native close must converge Pi, analysis job, parent run and known ledger before restart');
  report.closedAnalysisEvidence = { runStatus: closedDetail.run.status, jobAttemptId: closedPlan.team.execution.jobAttemptId,
    executionStatus: closedPlan.team.execution.status, analysisJobs: closedDetail.budget.analysis.jobs,
    unknownJobs: closedDetail.budget.analysis.unknownJobs, taskStates: closedDetail.tasks.map((task) => task.payload.state),
    closeWindowQuiesced: report.closeActiveCleanup.closeWindowQuiesced, receiptDelivery: report.closeActiveCleanup.receiptDelivery,
    ownedPiProcesses: closePiProcesses.map((process) => process.pid), ownedAnalysisProcesses: closeAnalysisProcesses.map((process) => process.pid),
    childExited: report.closeActiveCleanup.childExited };
  report.closedAnalysisStopped = true;

  if (installedExecutable) {
    report.stage = 'schema36-backup-restore'; await shutdown();
    const previous = resolve(process.env.SESTINA_TEST_PREVIOUS_SCHEMA36_PROJECT ?? '.tmp/agent-cycle/windows-pi-team-ui-dnpnae/合成多步研究');
    assert.ok(within(join(root, '.tmp'), previous));
    const oldReport = JSON.parse(await readFile(join(dirname(previous), 'report.json'), 'utf8')); assert.equal(oldReport.passed, true);
    const sourcePath = join(previous, '.sestina/state.sqlite'); const originalSource = await readFile(sourcePath);
    const sourceDb = new DatabaseSync(sourcePath, { readOnly: true }); const sourceVersion = sourceDb.prepare('SELECT max(version) v FROM migrations').get().v;
    const priorRunIds = sourceDb.prepare('SELECT run_id FROM research_agent_runs').all().map((row) => row.run_id); sourceDb.close(); assert.equal(sourceVersion, 36);
    project = join(area, 'schema36-copy'); await cp(previous, project, { recursive: true, errorOnExist: true, force: false });
    await launch(); await pick(); const recovery = page.locator('.desktop-recovery');
    await recovery.locator('summary').first().click(); await recovery.getByRole('button', { name: '创建备份', exact: true }).click();
    await expect(recovery.getByRole('status')).toContainText('备份已创建并验证', { timeout: 30000 }); await shot('schema36-before-upgrade-backup');
    await page.getByRole('button', { name: '打开项目', exact: true }).click(); await expect((await projectSection(page, "研究任务"))).toBeVisible();
    const version = () => { const db = new DatabaseSync(join(project, '.sestina/state.sqlite'), { readOnly: true }); try { return db.prepare('SELECT max(version) v FROM migrations').get().v; } finally { db.close(); } };
    assert.equal(version(), report.packageIdentity.maximumProjectSchema); const upgradedRuns = await read('agent_list'); for (const id of priorRunIds) assert.ok(upgradedRuns.some((run) => run.id === id));
    await page.evaluate(() => window.sestinaDesktop.methods.closeProject()); await page.reload(); await pick();
    const restore = page.locator('.desktop-recovery'); await restore.locator('summary').first().click(); await restore.getByRole('button', { name: '检查已有备份', exact: true }).click();
    await expect(restore.locator('.backup-list > li').first()).toBeVisible();
    const backupStatus = await page.evaluate(async (projectPath) => { const session = await window.sestinaDesktop.methods.kernelStatus(); const result = await window.sestinaDesktop.methods.maintenance({ action: 'backup_status', projectPath, sessionGeneration: session.value.sessionGeneration }); if (!result.ok) throw Error(JSON.stringify(result.error)); return result.value; }, project);
    const backupIndex = backupStatus.backups.findIndex((backup) => backup.databaseSchemaVersion === 36 && backup.valid); assert.ok(backupIndex >= 0);
    await restore.locator('.backup-list > li').nth(backupIndex).getByRole('button', { name: '预览恢复', exact: true }).click(); const preview = restore.getByRole('region', { name: '恢复预览', exact: true }); await expect(preview).toBeVisible(); await preview.locator('summary').click(); await expect(preview).toContainText('Schema 36'); await shot('schema36-restore-preview');
    await app.evaluate(({ dialog }, projectPath) => { const original = dialog.showMessageBox; dialog.showMessageBox = async (_parent, config) => { dialog.showMessageBox = original; if (config.type !== 'warning' || config.title !== 'Sestina' || config.message !== '应用已核对的恢复或迁移？' || config.detail !== `项目文件夹：${projectPath}\n\n项目服务会在修改文件前再次核对来源。来源已变化时，操作会停止。` || JSON.stringify(config.buttons) !== JSON.stringify(['取消', '应用已核对的修改'])) throw Error('unexpected_native_recovery_confirmation'); return { response: 1, checkboxChecked: false }; }; }, project);
    await expect(preview).toContainText(backupStatus.backups[backupIndex].backupId);
    await preview.getByRole('button', { name: '恢复此备份', exact: true }).click(); await expect(restore.getByRole('status')).toContainText('备份已恢复并验证', { timeout: 30000 });
    const restoredVersion = version(); assert.equal(restoredVersion, 36);
    report.schemaUpgrade = { from: 36, to: report.packageIdentity.maximumProjectSchema, backupRestored: true, priorRunsPreserved: priorRunIds.length,
      sourceDatabaseSha256: sha256(originalSource), sourceDatabaseUnchanged: sha256(await readFile(sourcePath)) === sha256(originalSource), restoredSchemaBeforeReopen: restoredVersion };
    assert.equal(report.schemaUpgrade.sourceDatabaseUnchanged, true);
    await page.evaluate(() => window.sestinaDesktop.methods.closeProject()); await page.reload(); await pick(); await page.getByRole('button', { name: '打开项目', exact: true }).click();
    await expect((await projectSection(page, "研究任务"))).toBeVisible();
    assert.equal(version(), report.packageIdentity.maximumProjectSchema);
    const restoredRunsAfterUpgrade = await read('agent_list'); for (const id of priorRunIds) assert.ok(restoredRunsAfterUpgrade.some((run) => run.id === id));
    report.schemaUpgrade.upgradedAgainAfterRestore = true; report.schemaUpgrade.restoredSchemaAfterReopen = version();
    await page.evaluate(() => window.sestinaDesktop.methods.closeProject()); await shutdown();
    // Check the current build's precise future-schema guidance separately.
    // The historical 36 reader predates this translation. Require both its
    // original alert and the exact IPC refusal, never just any failed open.
    report.stage = 'current-writer-refuses-next-schema';
    const upgraded = project;
    project = join(area, 'future-schema-copy');
    await cp(upgraded, project, { recursive: true, errorOnExist: true, force: false });
    const newerPath = join(project, '.sestina/state.sqlite');
    const newerDb = new DatabaseSync(newerPath);
    try {
      newerDb.prepare("INSERT INTO migrations(version,name,status,runtime_version,started_at,finished_at) VALUES(?,'synthetic-future','completed','synthetic',1,1)")
        .run(report.packageIdentity.maximumProjectSchema + 1);
    } finally { newerDb.close(); }
    const newerDigest = sha256(await readFile(newerPath));
    await launch(); await pick();
    await page.getByRole('button', { name: '打开项目', exact: true }).click();
    await expect(page.getByText('此项目由更新的版本保存，请使用对应版本打开。', { exact: true })).toBeVisible();
    assert.equal((await page.evaluate(() => window.sestinaDesktop.methods.kernelStatus())).value.projectId, null);
    await shot('current-writer-refuses-next-schema');
    await shutdown();
    assert.equal(sha256(await readFile(newerPath)), newerDigest);
    report.nextSchemaRefused = report.packageIdentity.maximumProjectSchema + 1;
    project = upgraded;
    report.stage = 'schema36-old-writer-refused'; const oldExecutable = resolve(process.env.SESTINA_TEST_SCHEMA36_EXECUTABLE ?? '.tmp/windows-pi-team-20261009/install-accepted/installed/Sestina.exe');
    assert.ok(within(join(root, '.tmp'), oldExecutable));
    const oldManifest = JSON.parse(await readFile(join(root, '.tmp/windows-pi-team-20261009/artifacts-final/candidate-manifest.json'), 'utf8'));
    assert.equal(oldManifest.maximumProjectSchema, 36);
    const desktopRequire = createRequire(join(root, 'apps/desktop/package.json'));
    const builderRequire = createRequire(desktopRequire.resolve('electron-builder'));
    const asar = createRequire(builderRequire.resolve('app-builder-lib'))('@electron/asar');
    const oldIdentity = JSON.parse(asar.extractFile(join(dirname(oldExecutable), 'resources', 'app.asar'), 'dist/identity.json').toString('utf8'));
    assert.equal(oldIdentity.maximumProjectSchema, 36); assert.equal(oldIdentity.sourceCommit, oldManifest.sourceCommit);
    const beforeOldWriter = sha256(await readFile(join(project, '.sestina/state.sqlite')));
    app = await _electron.launch({ ...options, executablePath: oldExecutable, args: ['--user-data-dir=' + join(area, 'old-schema36-profile')] }); page = await app.firstWindow(); page.setDefaultTimeout(20000); await page.waitForFunction(() => Boolean(window.sestinaDesktop));
    await pick(); await page.getByRole('button', { name: '打开项目', exact: true }).click();
    assert.equal(oldIdentity.sourceCommit, 'aca9e4257e2c9990ba7bd4e332be895d6122f81a');
    await expect(page.getByRole('alert')).toHaveText('未能打开项目。请检查文件夹、访问权限或下方恢复选项。已有文件仍保留。');
    await shot('schema36-original-alert');
    await pick();
    const refusal = await page.evaluate(path => window.sestinaDesktop.methods.open({ projectPath: path, readOnly: false }), project);
    assert.equal(refusal.ok, false);
    assert.equal(refusal.error.code, 'future_schema');
    report.oldWriterError = refusal.error.code;
    const oldWriterStatus = await page.evaluate(() => window.sestinaDesktop.methods.kernelStatus()); assert.equal(oldWriterStatus.value.projectId, null); await shot('schema36-old-writer-refused');
    await shutdown(); const afterOldWriter = sha256(await readFile(join(project, '.sestina/state.sqlite')));
    report.oldWriter = { passed: beforeOldWriter === afterOldWriter, sourceCommit: oldIdentity.sourceCommit, oldIdentityMaximumSchema: oldIdentity.maximumProjectSchema,
      rejectedSchema: report.packageIdentity.maximumProjectSchema, oldWriterMaximumSchema: 36, kernelProjectIdAfterRefusal: oldWriterStatus.value.projectId,
      databaseSha256Before: beforeOldWriter, databaseSha256After: afterOldWriter };
    assert.equal(report.oldWriter.passed, true);
  }
  assert.deepEqual(report.errors, []); assert.equal(report.appearance.length, 6); assert.equal(fixtureError, undefined); report.passed = true; report.stage = 'complete';
} catch (error) {
  report.failure = String(error); report.fixtureError = fixtureError;
  if (page && !page.isClosed()) { report.visibleFailure = await page.locator('body').innerText().catch(() => 'unavailable'); await shot('failure').catch(() => {}); }
  throw error;
} finally {
  await shutdown().catch((error) => { report.cleanupError = String(error); });
  server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
  await writeFile(join(area, 'report.json'), JSON.stringify(report, null, 2)); await mkdir(join(root, '.tmp/agent-cycle'), { recursive: true });
  await writeFile(join(root, '.tmp/agent-cycle/electron-windows-pi-team-analysis.json'), JSON.stringify(report, null, 2)); console.log(join(area, 'report.json'));
}
