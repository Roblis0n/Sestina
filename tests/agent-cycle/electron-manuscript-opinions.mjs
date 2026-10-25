import { _electron, expect as baseExpect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const expect = baseExpect.configure({ timeout: 45_000 });
const root = resolve(import.meta.dirname, "../..");
const option = (name) => process.argv.find((arg) => arg.startsWith("--" + name + "="))?.slice(name.length + 3);
const resumePath = option("resume-from") ? resolve(option("resume-from")) : undefined;
const runId = new Date().toISOString().replace(/[:.]/g, "-");
const sampleRoot = join(root, ".tmp/agent-cycle/manuscript-opinions-20261025");
const project = resolve(option("project") ?? join(sampleRoot, "合成研究项目"));
const docxPath = resolve(option("docx") ?? join(sampleRoot, "交付样例/Word普通批注验收-带真实批注.docx"));
const runArea = resumePath ? resolve(JSON.parse(await readFile(resumePath, "utf8")).runArea) : resolve(option("area") ?? join(sampleRoot, "desktop-opinions-" + runId));
const profile = join(runArea, "profile");
const output = join(runArea, "artifacts");
const reportPath = resumePath ?? join(runArea, "report.json");
const electronExecutable = resolve(option("electron-executable") ?? createRequire(join(root, "apps/desktop/package.json"))("electron"));
const require = createRequire(join(root, "packages/core/package.json"));
const { unzipSync } = require("fflate");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

let report = resumePath ? JSON.parse(await readFile(resumePath, "utf8")) : {
  passed: false,
  stage: "prepare",
  area: sampleRoot,
  project,
  docxPath,
  runArea,
  screenshots: [],
  errors: [],
  cleanupErrors: [],
  processIds: [],
  processShutdowns: [],
  reviewReceipts: [],
};
if (resumePath) {
  assert.equal(report.project, project, "Resume must use the same isolated synthetic project.");
  assert.equal(report.docxPath, docxPath, "Resume must use the same immutable Word copy.");
  report.previousFailures ??= [];
  if (report.failure) report.previousFailures.push({ stage: report.stage, failure: report.failure });
  delete report.failure;
  report.errors = [];
  report.cleanupErrors = [];
  report.passed = false;
}
report.externalRequests ??= [];
report.desktopSessions ??= [];
const sessionDiagnostics = {
  startedAt: new Date().toISOString(),
  rendererPageErrors: [],
  rendererConsoleErrors: [],
  electronConsole: [],
  stderr: "",
};
await mkdir(runArea, { recursive: true });
await mkdir(output, { recursive: true });

let app;
let appProcess;
let page;
let manuscriptId = option("manuscript-id") ?? report.manuscriptId;
let baselineDraftId = option("baseline-draft-id") ?? report.baselineDraftId;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const panel = () => page.getByRole("region", { name: "研究稿件", exact: true });
const externalPanel = () => panel().getByTestId("manuscript-external-panel");
const opinionPanel = () => page.getByRole("region", { name: "意见处理与逐条回复", exact: true });
const command = async (action, input) => {
  const started = Date.now();
  try {
    return await page.evaluate(async ({ action: currentAction, input: currentInput }) => {
      const session = (await window.sestinaDesktop.methods.kernelStatus()).value;
      const request = { action: currentAction, projectId: session.projectId, sessionGeneration: session.sessionGeneration };
      if (currentAction === "read") request.reviewId = currentInput;
      else if (currentInput !== undefined) request.input = currentInput;
      const result = await window.sestinaDesktop.commands[currentAction](request);
      if (!result.ok) throw Error(JSON.stringify(result.error));
      return result.value;
    }, { action, input });
  } finally {
    report.commandTimings ??= [];
    report.commandTimings.push({ action, elapsedMs: Date.now() - started });
    if (report.commandTimings.length > 240) report.commandTimings.splice(0, report.commandTimings.length - 240);
  }
};
const checkpoint = async (stage) => {
  report.stage = stage;
  report.updatedAt = new Date().toISOString();
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  process.stdout.write(stage + "\n");
};
const screenshot = async (name, target = page) => {
  await target.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const base64 = await app.evaluate(({ BrowserWindow }, url) => {
    const window = BrowserWindow.getAllWindows().find((entry) => entry.webContents.getURL() === url);
    if (!window) throw Error("task_owned_window_missing");
    return window.capturePage().then((image) => image.toPNG().toString("base64"));
  }, target.url());
  const path = join(runArea, name + ".png");
  await writeFile(path, Buffer.from(base64, "base64"));
  report.screenshots.push(path);
  return path;
};
const observe = (target) => {
  target.on("pageerror", (error) => { report.errors.push("renderer:" + error.message); sessionDiagnostics.rendererPageErrors.push(error.message); });
  target.on("console", (message) => {
    if (message.type() === "error") {
      report.rendererErrors = [...(report.rendererErrors ?? []), message.text()].slice(-80);
      sessionDiagnostics.rendererConsoleErrors.push(message.text());
    }
  });
  target.on("request", (request) => {
    if (!/^https?:/i.test(request.url())) return;
    try {
      const host = new URL(request.url()).hostname.toLowerCase();
      if (!["localhost", "127.0.0.1", "::1", "sestina.local"].includes(host)) report.externalRequests.push(request.url());
    } catch { report.externalRequests.push(request.url()); }
  });
};
const launch = async () => {
  app = await _electron.launch({
    executablePath: electronExecutable,
    chromiumSandbox: true,
    args: [join(root, "apps/desktop/dist/main.cjs"), "--user-data-dir=" + profile, "--force-device-scale-factor=1"],
    env,
  });
  appProcess = app.process();
  report.processIds.push(appProcess.pid);
  sessionDiagnostics.pid = appProcess.pid;
  appProcess.stderr?.on("data", (chunk) => {
    const text = chunk.toString();
    report.electronStderr = ((report.electronStderr ?? "") + text).slice(-12_000);
    sessionDiagnostics.stderr = (sessionDiagnostics.stderr + text).slice(-12_000);
  });
  app.on("console", (message) => {
    report.electronConsole = [...(report.electronConsole ?? []), message.text()].slice(-80);
    sessionDiagnostics.electronConsole.push(message.text());
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(45_000);
  observe(page);
  try {
    await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  } catch (error) {
    report.launchPage = await page.evaluate(() => ({
      url: window.location.href,
      title: document.title,
      body: document.body?.innerText.slice(0, 1600) ?? "",
      html: document.documentElement.outerHTML.slice(0, 3000),
    })).catch((failure) => ({ inspectionError: String(failure) }));
    await page.screenshot({ path: join(runArea, "launch-page-failed.png") }).catch(() => {});
    throw error;
  }
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.show();
    window.restore();
    window.setContentSize(1440, 1000);
    window.focus();
    window.webContents.focus();
  });
  await page.waitForFunction(() => window.innerWidth === 1440 && window.innerHeight >= 950);
  if (await page.getByRole("button", { name: "中文", exact: true }).count()) {
    await page.getByRole("button", { name: "中文", exact: true }).click();
  }
};
const shutdown = async () => {
  if (!app && !appProcess) return;
  const current = app;
  const processHandle = appProcess;
  app = undefined;
  appProcess = undefined;
  if (current) {
    await current.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {});
    await current.close().catch(() => {});
  }
  if (processHandle && processHandle.exitCode === null) {
    await Promise.race([once(processHandle, "close"), new Promise((done) => setTimeout(done, 7000))]);
  }
  if (processHandle && processHandle.exitCode === null) processHandle.kill();
  if (processHandle && processHandle.exitCode === null) {
    await Promise.race([once(processHandle, "close"), new Promise((done) => setTimeout(done, 5000))]);
  }
  const result = { pid: processHandle?.pid ?? null, exitCode: processHandle?.exitCode ?? null, signalCode: processHandle?.signalCode ?? null };
  report.processShutdowns.push(result);
  if (!processHandle || (result.exitCode === null && result.signalCode === null)) {
    report.cleanupErrors.push("Task-owned Electron process did not exit.");
  }
};
const openProject = async () => {
  let loaded = false;
  try {
    await command("manuscripts");
    loaded = true;
  } catch { /* A fresh profile opens on the project picker. */ }
  if (loaded) return;
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect(page.getByRole("button", { name: "研究任务", exact: true })).toBeVisible({ timeout: 120_000 });
  await expect.poll(async () => { try { await command("manuscripts"); return true; } catch { return false; } }, { timeout: 120_000 }).toBe(true);
};
const readManuscript = (draftId) => command("manuscript_read", {
  manuscriptId,
  ...(draftId ? { draftId } : {}),
});
const manuscriptCatalog = () => command("manuscripts");
const currentManuscript = async () => {
  const listed = await command("materials");
  const heads = listed.artifacts.flatMap((artifact) => {
    if (!artifact.activeRevisionId) return [];
    const revision = artifact.revisions.find((item) => item.id === artifact.activeRevisionId);
    const marker = revision?.managedMaterial?.manuscript;
    return marker?.manuscriptId === manuscriptId ? [{ artifact, revision, marker }] : [];
  });
  assert.equal(heads.length, 1, "The target manuscript must have exactly one active adopted material revision.");
  const head = heads[0];
  assert.ok(head, "The active manuscript material revision must resolve.");
  const read = await readManuscript(head.marker.draftId);
  assert.equal(read.manuscript.manuscriptId, manuscriptId);
  assert.equal(read.manuscript.draftId, head.marker.draftId);
  assert.equal(read.adoption?.artifactId, head.artifact.id, "The active material revision must have a matching adoption receipt.");
  assert.equal(read.adoption?.revisionId, head.revision.id);
  assert.ok(read.adoption?.receiptId, "The formal manuscript head must retain its real adoption receipt.");
  return read;
};
const allBlocks = (read) => read.manuscript.sections.flatMap((section) =>
  section.blocks.map((block) => ({ ...block, sectionId: section.id, sectionTitle: section.title, sectionKind: section.kind })),
);
const blockById = (read, blockId) => {
  const matches = allBlocks(read).filter((block) => block.id === blockId);
  assert.equal(matches.length, 1, "Expected exactly one manuscript block " + blockId);
  return matches[0];
};
const pipeCell = (read, target) => {
  const block = blockById(read, target.blockId);
  const rows = [];
  let width;
  for (const line of block.text.split(/\r?\n/u).filter((value) => value.includes("|"))) {
    assert.ok(!line.includes("\\|"), "Escaped pipe tables are unsupported for exact opinion targets.");
    const trimmed = line.trim();
    assert.ok(trimmed.startsWith("|") && trimmed.endsWith("|"), "Only complete Markdown pipe rows are supported.");
    const cells = trimmed.slice(1, -1).split("|").map((cell) => cell.trim());
    assert.ok(cells.length >= 2, "A supported rule-table row needs at least two cells.");
    if (cells.every((cell) => /^:?-{3,}:?$/u.test(cell))) continue;
    if (width !== undefined) assert.equal(cells.length, width, "Supported rule-table rows must remain rectangular.");
    width = cells.length;
    rows.push(cells);
  }
  const cells = rows[target.cell.row];
  assert.ok(cells, "Expected the exact logical Markdown table row to remain available.");
  assert.ok(target.cell.column < cells.length);
  return cells[target.cell.column];
};
const targetValue = (read, target) => {
  const block = blockById(read, target.blockId);
  if (target.field === "tableCell") return pipeCell(read, target);
  if (target.field === "figureCaption") return block.figureCaption ?? "";
  if (target.field === "figureAuthorExplanation") return block.figureAuthorExplanation ?? "";
  return block.text;
};
const enterExactTargetRange = async (item, selection) => {
  const range = item.getByTestId("opinion-target-range-inputs");
  await expect(range).toBeVisible();
  const start = range.locator("input[type=number]").nth(0);
  const end = range.locator("input[type=number]").nth(1);
  await start.fill("");
  await start.pressSequentially(String(selection.start));
  await end.fill("");
  await end.pressSequentially(String(selection.end));
  const quote = range.locator(".opinion-selected-quote");
  await expect(quote).toHaveText(selection.quote);
  const actual = { start: Number(await start.inputValue()), end: Number(await end.inputValue()), quote: await quote.innerText() };
  assert.deepEqual(actual, { start: selection.start, end: selection.end, quote: selection.quote }, "The range controls must show the exact offsets and quote entered through the real UI.");
  await expect(item.locator(".opinion-location")).toContainText("UTF-16 " + selection.start + "–" + selection.end);
};const firstTextRangeOutside = (value, start, end) => {
  const after = value.slice(end);
  const afterMatch = /[\p{L}\p{N}]{2,}/u.exec(after);
  if (afterMatch?.index !== undefined) return { start: end + afterMatch.index, end: end + afterMatch.index + afterMatch[0].length, quote: afterMatch[0] };
  const before = value.slice(0, start);
  const beforeMatches = [...before.matchAll(/[\p{L}\p{N}]{2,}/gu)];
  const beforeMatch = beforeMatches.at(-1);
  if (beforeMatch?.index !== undefined) return { start: beforeMatch.index, end: beforeMatch.index + beforeMatch[0].length, quote: beforeMatch[0] };
  return undefined;
};
const applyExactEdits = (value, edits) => [...edits].sort((left, right) => right.start - left.start).reduce(
  (current, edit) => current.slice(0, edit.start) + edit.replacement + current.slice(edit.end), value,
);
const openManuscript = async () => {
  if (!page.url().includes("/project/manuscript")) {
    await checkpoint("navigating-to-manuscript-panel");
    await page.getByRole("button", { name: "研究稿件", exact: true }).click();
    await page.waitForURL(/\/project\/manuscript(?:\?|$)/u, { timeout: 120_000 });
  }
  await expect(panel()).toBeVisible({ timeout: 120_000 });
  await expect(panel().getByRole("heading", { name: "章节结构", exact: true })).toBeVisible({ timeout: 120_000 });
  await checkpoint("manuscript-panel-opened");
  const list = panel().locator(".manuscript-list");
  if (await list.count()) {
    await expect(list).toBeVisible({ timeout: 120_000 });
    const catalog = await manuscriptCatalog();
    const item = catalog.manuscripts.find((entry) => entry.manuscriptId === manuscriptId);
    assert.ok(item, "Manuscript must be listed after the project opens.");
    const selectButton = list.getByRole("button", { name: item.title, exact: true });
    if (await selectButton.getAttribute("aria-pressed") !== "true") await selectButton.click();
  }
  const current = await currentManuscript();
  assert.equal(current.manuscript.manuscriptId, manuscriptId, "The manuscript view must still be bound to the chosen identity.");
  return panel();
};
const clickExact = async (scope, name) => {
  const button = scope.getByRole("button", { name, exact: true });
  await button.scrollIntoViewIfNeeded();
  await expect(button).toBeEnabled({ timeout: 120_000 });
  await button.click({ timeout: 120_000 });
};
const openRound = async (candidateId) => {
  const taskNav = page.getByRole("button", { name: "研究任务", exact: true });
  await expect(taskNav).toBeVisible();
  if (await taskNav.getAttribute("aria-pressed") !== "true") await taskNav.click({ timeout: 120_000, noWaitAfter: true });
  const current = opinionPanel();
  await expect(current).toBeVisible();
  const details = current.locator("details").first();
  if (!(await details.evaluate((element) => element.open))) await details.locator("summary").click();
  if (candidateId) {
    await current.locator(".opinion-round-open select").selectOption(candidateId);
    await clickExact(current, "打开意见处置矩阵");
  }
  await expect(current.locator(".opinion-source-comments")).toBeVisible({ timeout: 120_000 });
  return current;
};
const workspace = (candidateId = report.roundCandidateId) => command("workflow_opinions_read", { candidateId });
const recordOpinionDraftProjection = async (label, candidateId = report.roundCandidateId) => {
  const rows = await command("workflow_opinions_list");
  const listRow = rows.find((entry) => (entry.roundCandidateId ?? entry.candidateId) === candidateId);
  const readValue = await command("workflow_opinions_read", { candidateId });
  const explicitRead = typeof listRow?.draftId === "string"
    ? await command("workflow_opinions_read", { candidateId, draftId: listRow.draftId })
    : readValue;
  const text = await opinionPanel().innerText();
  const uiMatch = /意见轮次版本[:：]?\s*(\d+)\s*·\s*编辑草稿[:：]?\s*(\S+)/u.exec(text);
  const projection = {
    label,
    listDraftId: listRow?.draftId ?? null,
    listVersion: listRow?.version ?? null,
    readDraftId: readValue.draftId,
    readVersion: readValue.round.version,
    explicitReadDraftId: explicitRead.draftId,
    uiDraftId: uiMatch?.[2] ?? null,
    uiVersion: uiMatch ? Number(uiMatch[1]) : null,
  };
  report.opinionDraftProjectionChecks ??= [];
  report.opinionDraftProjectionChecks.push(projection);
  assert.equal(projection.listDraftId, projection.readDraftId, "Opinion list and default read must expose the same latest draft: " + JSON.stringify(projection));
  assert.equal(projection.explicitReadDraftId, projection.readDraftId, "Explicit and default opinion reads must expose the same latest draft: " + JSON.stringify(projection));
  if (projection.uiDraftId) assert.equal(projection.uiDraftId, projection.readDraftId, "The UI, list, and Kernel read must expose the same latest draft: " + JSON.stringify(projection));
  return { projection, read: readValue };
};
const trustedReview = async (kind, name) => {
  let reviewId = report.pendingTrustedReview?.purpose === name && report.pendingTrustedReview.kind === kind
    ? report.pendingTrustedReview.reviewId
    : undefined;
  if (reviewId) {
    const priorReview = (await command("read", reviewId)).review;
    assert.ok(priorReview, "The exact previously prepared Review must remain readable after restart.");
    const priorReceiptId = priorReview?.terminalOutcome?.receiptId ?? priorReview?.receiptId;
    if (priorReceiptId) {
      report.reviewReceipts.push({ reviewId, kind, status: priorReview.status, terminalOutcome: priorReview.terminalOutcome ?? null, receiptId: priorReceiptId, recovered: true });
      report.lastTrustedReview = report.pendingTrustedReview;
      report.pendingTrustedReview = null;
      await checkpoint(name + "-existing-trusted-review-receipt-recovered");
      return reviewId;
    }
    assert.equal(priorReview.status, "manifest_confirmed", "Resume must continue the exact prepared Review rather than create another one.");
    const route = "/project/reviews/" + encodeURIComponent(reviewId);
    if (new URL(page.url()).pathname !== route) {
      await page.goto("sestina://app" + route, { waitUntil: "domcontentloaded", timeout: 120_000 });
      await page.waitForURL((url) => url.pathname === route, { timeout: 120_000 });
      await page.waitForFunction(() => Boolean(window.sestinaDesktop), { timeout: 120_000 });
    }
  } else {
    if (!/\/project\/reviews\/[^/]+$/u.test(new URL(page.url()).pathname)) {
      const prepareAlert = page.getByRole("alert").filter({ hasText: /操作未完成|operation_failed|The operation did not finish/iu }).first();
      const [routeResult, alertResult] = await Promise.race([
        page.waitForURL(/\/project\/reviews\/[^/]+$/u, { timeout: 120_000 }).then(() => ["review", null], (error) => ["timeout", String(error)]),
        prepareAlert.waitFor({ state: "visible", timeout: 120_000 }).then(async () => ["alert", await prepareAlert.innerText()], (error) => ["timeout", String(error)]),
      ]);
      if (routeResult === "alert") {
        report.reviewPreparationError = { purpose: name, alert: alertResult, url: page.url(), observedAt: new Date().toISOString() };
        await checkpoint(name + "-review-preparation-alert-captured");
        throw Error("review_preparation_alert: " + alertResult);
      }
      if (routeResult !== "review") throw Error("review_preparation_timeout: " + alertResult);
    }
    reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  }
  const view = (await command("read", reviewId)).review;
  assert.equal(view.status, "manifest_confirmed", "The UI must present a confirmed Review before trusted acceptance.");
  assert.equal(view.effectDraft?.payload?.kind ?? view.effectDraft?.kind, kind, "Review must have the expected Kernel effect.");
  report.pendingTrustedReview = { reviewId, kind, purpose: name, manifestStatus: view.status, startedAt: new Date().toISOString() };
  await checkpoint(name + "-trusted-review-prepared");
  const trustedWindowPending = app.waitForEvent("window", { timeout: 120_000 });
  await page.getByRole("button", { name: "确认并保存", exact: true }).click();
  const trustedWindow = await trustedWindowPending;
  observe(trustedWindow);
  await trustedWindow.waitForURL(/trusted-preview\.html$/u);
  await expect(trustedWindow.locator("pre")).toContainText(kind);
  assert.equal(await trustedWindow.evaluate(() => typeof window.sestinaDesktop), "undefined", "Trusted preview must remain isolated from the desktop bridge.");
  await screenshot(name, trustedWindow);
  const trustedConfirm = trustedWindow.locator("#confirm");
  await expect(trustedConfirm).toBeEnabled({ timeout: 120_000 });
  await trustedConfirm.click({ timeout: 120_000, noWaitAfter: true });
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible({ timeout: 120_000 });
  let committedReview;
  await expect.poll(async () => {
    committedReview = (await command("read", reviewId)).review;
    return Boolean(committedReview?.terminalOutcome?.receiptId);
  }, { timeout: 120_000 }).toBe(true);
  report.reviewReceipts.push({ reviewId, kind, status: committedReview.status, terminalOutcome: committedReview.terminalOutcome });
  report.lastTrustedReview = report.pendingTrustedReview;
  report.pendingTrustedReview = null;
  await checkpoint(name + "-trusted-review-receipt-read-back");
  return reviewId;
};
const exportDownload = async (scope, buttonName, path) => {
  await app.evaluate(({ BrowserWindow }, targetPath) => {
    BrowserWindow.getAllWindows()[0].webContents.session.once("will-download", (_event, item) => item.setSavePath(targetPath));
  }, path);
  await clickExact(scope, buttonName);
  await expect.poll(async () => { try { return (await readFile(path)).length; } catch { return 0; } }, { timeout: 120_000 }).toBeGreaterThan(0);
};
const recoverCommittedRevisionAfterRestart = async () => {
  if (report.revisionAdopted || !report.revisionCandidate?.draftId || !report.roundCandidateId) return false;
  const candidate = await readManuscript(report.revisionCandidate.draftId);
  const reviewId = report.revisionReviewId ?? /\/reviews\/(rrvw_[A-Z0-9]{26})$/u.exec(report.failureView?.url ?? "")?.[1];
  assert.ok(reviewId, "A committed opinion revision must retain its exact existing Review identity for recovery.");
  const reviewRead = await command("read", reviewId);
  const review = reviewRead.review;
  assert.ok(review, "The existing manuscript Review must remain readable after restart.");
  assert.equal(review.effectDraft?.payload?.kind ?? review.effectDraft?.kind, "append_revision");
  const activeSession = await page.evaluate(async () => (await window.sestinaDesktop.methods.kernelStatus()).value);
  const terminalReceiptId = review.terminalOutcome?.receiptId ?? review.receiptId ?? null;
  report.revisionReviewRecoveryEvidence = {
    projectId: activeSession.projectId,
    reviewId,
    reviewStatus: review.status,
    terminalOutcome: review.terminalOutcome ?? null,
    terminalReceiptId,
    candidateDraftId: candidate.manuscript.draftId,
    candidateAdoption: candidate.adoption ?? null,
  };
  await checkpoint("existing-review-and-manuscript-receipt-reread-after-timeout");
  assert.ok(candidate.adoption?.artifactId && candidate.adoption.revisionId && candidate.adoption.receiptId,
    "The formal manuscript read after desktop restart must expose the real adoption receipt before opinion association recovery.");
  const reviewReceiptId = review.terminalOutcome?.receiptId ?? review.receiptId ?? candidate.adoption.receiptId;
  assert.equal(reviewReceiptId, candidate.adoption.receiptId, "Review terminal outcome and candidate must share the same real receipt.");
  report.revisionReviewId = reviewId;
  report.revisionReviewRecovery = {
    reviewId,
    reviewStatus: review.status,
    terminalOutcome: review.terminalOutcome ?? null,
    receiptId: reviewReceiptId,
    candidateDraftId: candidate.manuscript.draftId,
    revisionId: candidate.adoption.revisionId,
    recoveryStartedAfterDesktopRestart: true,
  };

  const before = await readManuscript(report.revisionCandidate.baseDraftId);
  const formalHead = await currentManuscript();
  assert.equal(formalHead.manuscript.draftId, candidate.manuscript.draftId);
  assert.equal(formalHead.adoption?.revisionId, candidate.adoption.revisionId);
  assert.equal(formalHead.adoption?.receiptId, candidate.adoption.receiptId);
  const bodyItemId = report.revisionCandidate.bodyItemId;
  const tableItemId = report.revisionCandidate.tableItemId;
  const deferredItemId = report.revisionCandidate.deferredItemId;
  const beforeLink = await workspace(report.roundCandidateId);
  const pending = beforeLink.pendingRevisionLinks.find((link) => link.receiptId === candidate.adoption?.receiptId);
  if (pending) {
    assert.ok(pending.itemIds.includes(bodyItemId));
    assert.ok(!pending.itemIds.includes(tableItemId), "The unchecked table edit must not be linked during receipt recovery.");
    assert.ok(!pending.itemIds.includes(deferredItemId));
    const roundPanel = await openRound(report.roundCandidateId);
    const recoverySection = roundPanel.locator('section[aria-label="恢复已提交修订关联"]');
    const recoveryRow = recoverySection.locator("li").filter({ hasText: candidate.adoption.receiptId });
    await expect(recoveryRow).toBeVisible({ timeout: 120_000 });
    await screenshot("committed-revision-link-pending-recovery");
    await clickExact(recoveryRow, "恢复此已提交修订关联");
    await expect.poll(async () => {
      const current = await workspace(report.roundCandidateId);
      return current.round.items.find((item) => item.id === bodyItemId)?.changes.some((change) =>
        change.newRevisionId === candidate.adoption?.revisionId && change.receiptId === candidate.adoption?.receiptId,
      ) ?? false;
    }, { timeout: 120_000 }).toBe(true);
  }

  const after = await workspace(report.roundCandidateId);
  const bodyItem = after.round.items.find((item) => item.id === bodyItemId);
  const tableItem = after.round.items.find((item) => item.id === tableItemId);
  const deferredItem = after.round.items.find((item) => item.id === deferredItemId);
  assert.ok(bodyItem?.changes.some((change) => change.newRevisionId === candidate.adoption?.revisionId && change.receiptId === candidate.adoption?.receiptId));
  assert.ok(!tableItem?.changes.some((change) => change.newRevisionId === candidate.adoption?.revisionId));
  assert.equal(deferredItem?.disposition.kind, "defer");
  const bodyTarget = bodyItem.target.structured;
  const tableTarget = tableItem.target.structured;
  const additionalTarget = report.revisionCandidate.additionalTarget;
  assert.ok(bodyTarget && tableTarget);
  assert.equal(targetValue(formalHead, bodyTarget), report.revisionCandidate.bodyAfter);
  assert.equal(targetValue(formalHead, additionalTarget), report.revisionCandidate.additionalAfter);
  assert.equal(targetValue(formalHead, tableTarget), report.revisionCandidate.tableFormalValue);
  assert.equal(blockById(formalHead, report.parallelEdit.blockId).text, report.parallelEdit.afterText);
  for (const target of [bodyTarget, additionalTarget]) {
    const baseBlock = blockById(before, target.blockId);
    const adoptedBlock = blockById(formalHead, target.blockId);
    assert.deepEqual(adoptedBlock.sourceRefs, baseBlock.sourceRefs);
    assert.deepEqual(adoptedBlock.citations, baseBlock.citations);
    assert.deepEqual(adoptedBlock.resultRefs, baseBlock.resultRefs);
    assert.deepEqual(adoptedBlock.figureRef, baseBlock.figureRef);
  }
  const catalog = await manuscriptCatalog();
  const summary = catalog.manuscripts.find((entry) => entry.manuscriptId === manuscriptId);
  assert.ok(summary);
  const priorDraftIds = report.preSaveManuscriptDraftState?.draftIds ?? [];
  assert.ok(priorDraftIds.every((draftId) => summary.draftIds.includes(draftId)), "Receipt recovery must preserve all pre-existing drafts.");
  assert.ok(summary.draftIds.includes(candidate.manuscript.draftId));
  report.previouslyRegisteredDraftIdsRetainedAfterAdoption = priorDraftIds;
  report.revisionAdoption = {
    manuscriptId,
    draftId: candidate.manuscript.draftId,
    artifactId: candidate.adoption.artifactId,
    revisionId: candidate.adoption.revisionId,
    receiptId: candidate.adoption.receiptId,
    bodyItemId,
    tableItemId,
    sectionId: bodyTarget.sectionId,
    blockId: bodyTarget.blockId,
    editTargets: [
      { sectionId: bodyTarget.sectionId, blockId: bodyTarget.blockId, field: bodyTarget.field },
      { sectionId: additionalTarget.sectionId, blockId: additionalTarget.blockId, field: additionalTarget.field },
    ],
    parallelBlockId: report.parallelEdit.blockId,
    parallelText: report.parallelEdit.afterText,
    recoveredAssociationThroughExistingUi: Boolean(pending),
  };
  report.revisionAdopted = true;
  await checkpoint("committed-revision-and-opinion-link-recovered-after-restart");
  return true;
};
const verifyUiStateAppearance = async (stateName, state, focus) => {
  const screenshots = new Set();
  const rangeInputs = state.locator(".opinion-range-controls input[type=number]");
  const rangeValues = await rangeInputs.count() ? await rangeInputs.evaluateAll((elements) => elements.map((element) => element.value)) : null;
  for (const english of [false, true]) {
    await page.getByRole("button", { name: english ? "EN" : "中文", exact: true }).click();
    if (rangeValues) {
      await expect(state).toBeVisible({ timeout: 30_000 });
      assert.deepEqual(await rangeInputs.evaluateAll((elements) => elements.map((element) => element.value)), rangeValues,
        "Changing interface language must keep the exact manuscript target range without reloading or confirming it.");
    }
    for (const [theme, zh, en] of [
      ["light", "浅色", "Light"],
      ["dark", "深色", "Dark"],
      ["high_contrast", "高对比", "High contrast"],
    ]) {
      for (const width of [1100, 1440]) {
        await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size, 1000), width);
        await page.getByRole("button", { name: english ? "Appearance" : "外观", exact: true }).click();
        await page.getByRole("radio", { name: english ? en : zh, exact: true }).check();
        await page.getByRole("button", { name: english ? "Apply appearance" : "应用外观", exact: true }).click();
        await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
        await expect(state).toBeVisible({ timeout: 30_000 });
        await expect(focus).toBeVisible({ timeout: 30_000 });
        await focus.scrollIntoViewIfNeeded();
        await focus.focus();
        await page.keyboard.press("Tab");
        assert.ok(await page.evaluate(() => document.activeElement !== document.body), "Keyboard focus must remain on an interactive control: " + stateName);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2), "The 200% text view must not overflow horizontally: " + stateName + "/" + english + "/" + theme + "/" + width);
        const screenshotName = !english && theme === "light" && width === 1440 || english && theme === "high_contrast" && width === 1100
          ? stateName + "-" + (english ? "en-high-contrast-1100" : "zh-light-1440-200")
          : undefined;
        if (screenshotName && !screenshots.has(screenshotName)) {
          await screenshot(screenshotName);
          screenshots.add(screenshotName);
        }
        await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
      }
    }
  }
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await page.getByRole("button", { name: "外观", exact: true }).click();
  await page.getByRole("radio", { name: "浅色", exact: true }).check();
  await page.getByRole("button", { name: "应用外观", exact: true }).click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000));
  await expect(state).toBeVisible({ timeout: 30_000 });
  if (rangeValues) {
    assert.deepEqual(await rangeInputs.evaluateAll((elements) => elements.map((element) => element.value)), rangeValues,
      "Returning to the original language must keep the exact manuscript target range.");
    if (stateName === "structured-target-range-inputs") report.targetRangeLanguagePersistenceVerified = true;
  }
};
const verifyReplyBasisReviewAppearance = async (state, focus) => {
  const combinations = [
    { english: false, theme: "light", labelZh: "浅色", labelEn: "Light", width: 1440, suffix: "zh-light-1440-200" },
    { english: true, theme: "high_contrast", labelZh: "高对比", labelEn: "High contrast", width: 1100, suffix: "en-high-contrast-1100" },
  ];
  for (const combo of combinations) {
    const languageButton = page.getByRole("button", { name: combo.english ? "EN" : "中文", exact: true });
    if (await languageButton.getAttribute("aria-pressed") !== "true") await languageButton.click();
    await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 1000), combo.width);
    await page.getByRole("button", { name: combo.english ? "Appearance" : "外观", exact: true }).click();
    await page.getByRole("radio", { name: combo.english ? combo.labelEn : combo.labelZh, exact: true }).check();
    await page.getByRole("button", { name: combo.english ? "Apply appearance" : "应用外观", exact: true }).click();
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await expect(state).toBeVisible({ timeout: 30_000 });
    await expect(focus).toBeVisible({ timeout: 30_000 });
    await focus.scrollIntoViewIfNeeded();
    await focus.focus();
    await page.keyboard.press("Tab");
    assert.ok(await page.evaluate(() => document.activeElement !== document.body), "Reply-basis review controls must remain keyboard reachable.");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2), "Reply-basis review must fit at 200% text in " + combo.suffix);
    await screenshot("reply-basis-review-" + combo.suffix);
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  }
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await page.getByRole("button", { name: "外观", exact: true }).click();
  await page.getByRole("radio", { name: "浅色", exact: true }).check();
  await page.getByRole("button", { name: "应用外观", exact: true }).click();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000));
  await expect(state).toBeVisible({ timeout: 30_000 });
};
const docxOriginOf = (comment) => comment.docxOrigin ?? comment.origin;
const findOpinionItem = (round, externalCommentId) => {
  const comment = round.round.comments.find((entry) => docxOriginOf(entry)?.commentId === externalCommentId);
  assert.ok(comment, "Imported DOCX comment not found in the selected opinion round: " + externalCommentId);
  return round.round.items.find((item) => item.commentId === comment.id);
};
const findImportedOpinionRound = async (snapshotCandidateId, externalCommentIds) => {
  const rows = await command("workflow_opinions_list");
  for (const row of rows) {
    if (row.status === "unavailable") continue;
    const candidateId = row.roundCandidateId ?? row.candidateId;
    if (typeof candidateId !== "string") continue;
    let value;
    try { value = await command("workflow_opinions_read", { candidateId }); } catch { continue; }
    const comments = value.round?.comments;
    if (!Array.isArray(comments)) continue;
    const imported = comments.filter((comment) => docxOriginOf(comment)?.snapshotCandidateId === snapshotCandidateId);
    if (externalCommentIds.every((commentId) => imported.some((comment) => docxOriginOf(comment)?.commentId === commentId))) return value;
  }
  return undefined;
};
const chooseImportedComments = (preview) => {
  const comments = preview.comments;
  const body = comments.find((item) => item.mapping.field === "text" && item.mapping.status === "confirmed_candidate");
  const table = comments.find((item) => item.mapping.field === "tableCell" && item.mapping.status === "confirmed_candidate");
  const deferred = comments.find((item) => item.commentId !== body?.commentId && item.commentId !== table?.commentId);
  assert.ok(body, "The Word sample must contain a uniquely mapped ordinary body-range comment.");
  assert.ok(table?.mapping.cell, "The Word sample must contain a uniquely mapped supported table-cell comment.");
  assert.ok(deferred, "The Word sample must include a third issue to remain unexecuted.");
  return { body, table, deferred };
};
const setIssueDisposition = async (roundPanel, itemId, kind, reason) => {
  const item = roundPanel.locator(".opinion-item").filter({ hasText: itemId });
  await expect(item).toBeVisible();
  await item.getByRole("combobox", { name: "作者处置", exact: true }).selectOption(kind);
  await item.getByLabel("必要理由", { exact: true }).fill(reason);
};
const confirmCandidateTarget = async (roundPanel, itemId, inspectAppearance = false) => {
  const item = roundPanel.locator(".opinion-item").filter({ hasText: itemId });
  await clickExact(item, "读取所选稿件以确认位置");
  const confirm = item.getByRole("button", { name: "确认此稿件结构定位", exact: true });
  await expect(confirm).toBeEnabled({ timeout: 60_000 });
  if (inspectAppearance) {
    const stableItem = page.locator(".opinion-workflow .opinion-item").filter({ hasText: itemId });
    await verifyUiStateAppearance("structured-target-location", stableItem, stableItem.locator(".opinion-range-controls input[type=number]").first());
    report.targetLocationAppearanceVerified = true;
    await checkpoint("structured-target-location-appearance-checked");
  }
  await confirm.click();
};
const reviewTargetOnCurrentHead = async (roundPanel, itemId, target, currentRead) => {
  const item = roundPanel.locator(".opinion-item").filter({ hasText: itemId });
  await clickExact(item, "读取当前稿件以定向复核");
  const value = targetValue(currentRead, target.structured);
  assert.equal(value.slice(target.start, target.end), target.quote, "Old offsets cannot be reused unless the exact target text still matches.");
  const source = item.getByLabel("当前结构字段原文（可拖选范围）", { exact: true });
  await expect(source).toHaveValue(value);
  await enterExactTargetRange(item, { start: target.start, end: target.end, quote: target.quote });
  const location = item.locator(".opinion-location");
  await expect(location).toContainText("UTF-16 " + target.start + "–" + target.end);
  const reason = itemId === report.issueIds.body
    ? "作者在R6重新核对 Word 的外部范围与当前结构块；只确认批注实际引用的前缀仍在原位置，不扩展外部引用。候选说明将放在原句之前，以保留完整的 descriptive-statistics/2.0.0 版本号。"
    : itemId === report.issueIds.table
      ? "作者在R6重新核对 Word 的表格范围与当前规则单元格；外部批注只引用3.，当前完整单元格为3.5。保留原始范围与数值，未选中的表格候选不作为数值或单位核验。"
      : "作者检查了 Word 外部定位与当前正式稿同一结构块；目标原文仍逐字匹配。";
  await item.getByLabel("重新定位理由（必填）", { exact: true }).fill(reason);
  await clickExact(item, "确认新稿位置并仅复核此项");
  report.targetReviewChoices ??= {};
  report.targetReviewChoices[itemId] = { revisionId: currentRead.adoption.revisionId, sectionId: target.structured.sectionId,
    blockId: target.structured.blockId, field: target.structured.field, cell: target.structured.cell ?? null,
    start: target.start, end: target.end, externalQuote: target.quote, currentFieldValue: value, reason };
};
const prepareManuscriptCandidate = async (candidateId, comments, roundPanel) => {
  let current = await workspace(candidateId);
  const bodyItem = findOpinionItem(current, comments.body.commentId);
  const tableItem = findOpinionItem(current, comments.table.commentId);
  const deferredItem = findOpinionItem(current, comments.deferred.commentId);
  assert.ok(bodyItem?.target.status === "confirmed" && bodyItem.target.structured);
  assert.ok(tableItem?.target.status === "confirmed" && tableItem.target.structured?.field === "tableCell");
  const beforeFormal = await currentManuscript();
  const bodyTarget = bodyItem.target.structured;
  const tableTarget = tableItem.target.structured;
  const bodyBefore = targetValue(beforeFormal, bodyTarget);
  const cellBefore = targetValue(beforeFormal, tableTarget);
  const bodyQuote = bodyItem.target.quote;
  const tableQuote = tableItem.target.quote;
  assert.equal(bodyBefore.slice(bodyItem.target.start, bodyItem.target.end), bodyQuote);
  assert.equal(cellBefore.slice(tableItem.target.start, tableItem.target.end), tableQuote);
  const bodyReplacement = "作者补充：本稿方法版本为 descriptive-statistics/2.0.0；下方原句保持完整。数值与解释仍须依据对应已采纳 Results／Run 单独核对。\n\n" + bodyQuote;
  const additionalRange = firstTextRangeOutside(bodyBefore, bodyItem.target.start, bodyItem.target.end);
  let additionalTarget;
  if (additionalRange) {
    additionalTarget = { ...bodyTarget, field: "text", start: additionalRange.start, end: additionalRange.end, quote: additionalRange.quote };
  } else {
    const fallback = allBlocks(beforeFormal).find((block) => block.kind === "prose" && block.sectionKind !== "references" && block.id !== bodyTarget.blockId && block.text.trim().length >= 2);
    assert.ok(fallback, "The synthetic manuscript needs another author prose range for an explicitly linked second edit.");
    const range = firstTextRangeOutside(fallback.text, 0, 0);
    assert.ok(range, "The additional prose block must contain an exact selectable text range.");
    additionalTarget = { ...bodyTarget, sectionId: fallback.sectionId, blockId: fallback.id, field: "text", start: range.start, end: range.end, quote: range.quote };
  }
  const additionalBefore = targetValue(beforeFormal, additionalTarget);
  const additionalReplacement = additionalTarget.quote + "（作者补充说明）";
  const expectedBody = bodyTarget.blockId === additionalTarget.blockId
    ? applyExactEdits(bodyBefore, [
      { start: bodyItem.target.start, end: bodyItem.target.end, replacement: bodyReplacement },
      { start: additionalTarget.start, end: additionalTarget.end, replacement: additionalReplacement },
    ])
    : applyExactEdits(bodyBefore, [{ start: bodyItem.target.start, end: bodyItem.target.end, replacement: bodyReplacement }]);
  assert.ok(expectedBody.includes("descriptive-statistics/2.0.0。"), "The prepended explanation must preserve the full method version in the original sentence.");
  const expectedAdditional = bodyTarget.blockId === additionalTarget.blockId
    ? expectedBody
    : applyExactEdits(additionalBefore, [{ start: additionalTarget.start, end: additionalTarget.end, replacement: additionalReplacement }]);
  const tableEditReplacement = "【未采纳候选：此数值与单位尚未核对】" + tableQuote;
  const tableCandidate = cellBefore.slice(0, tableItem.target.start) + tableEditReplacement + cellBefore.slice(tableItem.target.end);
  assert.ok(tableCandidate.endsWith(cellBefore), "The unaccepted table-cell text must leave the complete original value intact.");
  const parallel = report.parallelEdit;
  assert.ok(parallel, "The separately reviewed parallel local change must be recorded.");
  assert.equal(blockById(beforeFormal, parallel.blockId).text, parallel.afterText);
  const bodyArticle = roundPanel.locator(".opinion-item").filter({ hasText: bodyItem.id });
  const tableArticle = roundPanel.locator(".opinion-item").filter({ hasText: tableItem.id });
  for (const article of [bodyArticle, tableArticle]) {
    const selection = article.getByRole("checkbox", { name: /选择此处理项/u });
    if (!(await selection.isChecked())) await selection.check();
  }
  await clickExact(roundPanel, "为所选已确认意见打开定点修订");
  const bodyEdit = roundPanel.locator(".opinion-revision > fieldset").filter({ hasText: bodyTarget.blockId }).first();
  const tableEdit = roundPanel.locator(".opinion-revision > fieldset").filter({ hasText: tableTarget.blockId }).first();
  await expect(bodyEdit).toBeVisible();
  await expect(tableEdit).toBeVisible();
  await bodyEdit.getByLabel("作者编辑的替换文字", { exact: true }).fill(bodyReplacement);
  await bodyEdit.getByLabel("此处修改理由", { exact: true }).fill("回应方法版本意见；说明文字放在原句前，保留完整的2.0.0版本号及原句，来源与Results绑定保持不变。数值和科学解释仍需独立核验。");
  await tableEdit.getByLabel("作者编辑的替换文字", { exact: true }).fill(tableEditReplacement);
  await tableEdit.getByLabel("此处修改理由", { exact: true }).fill("展示针对完整3.5单元格的未采纳说明；本次不纳入该替换，数值、单位和Results来源仍待核对。");
  const tableInclude = tableEdit.getByRole("checkbox", { name: /纳入此替换/u });
  if (await tableInclude.isChecked()) await tableInclude.uncheck();
  const bodyInclude = bodyEdit.getByRole("checkbox", { name: /纳入此替换/u });
  if (!(await bodyInclude.isChecked())) await bodyInclude.check();
  await clickExact(bodyArticle, "为此意见添加另一处稿件修改");
  const location = bodyArticle.locator(".opinion-location");
  await expect(location).toBeVisible({ timeout: 60_000 });
  const sectionSelect = location.getByLabel("稿件章节", { exact: true });
  if (await sectionSelect.inputValue() !== additionalTarget.sectionId) await sectionSelect.selectOption(additionalTarget.sectionId);
  const blockSelect = location.getByLabel("结构块", { exact: true });
  if (await blockSelect.inputValue() !== additionalTarget.blockId) await blockSelect.selectOption(additionalTarget.blockId);
  const exactText = location.getByLabel("当前结构字段原文（可拖选范围）", { exact: true });
  await expect(exactText).toHaveValue(additionalBefore);
  await enterExactTargetRange(bodyArticle, additionalTarget);
  await expect(location).toContainText(additionalTarget.quote);
  const relations = location.locator("fieldset").filter({ hasText: "明确关联到哪些意见" });
  const bodyRelation = relations.getByRole("checkbox", { name: new RegExp(bodyItem.id, "u") });
  const tableRelation = relations.getByRole("checkbox", { name: new RegExp(tableItem.id, "u") });
  await expect(bodyRelation).toBeChecked();
  if (await tableRelation.isChecked()) await tableRelation.uncheck();
  await location.getByLabel("此处拟议修改理由（必填）", { exact: true }).fill("同一意见还需对这一处原文作出单独澄清；只关联正文意见，不关联表格意见。");
  await clickExact(location, "添加此处定点修改候选");
  const additionalEdit = roundPanel.locator(".opinion-revision > fieldset").last();
  await expect(additionalEdit).toContainText(additionalTarget.blockId);
  await expect(additionalEdit).toContainText(bodyItem.id);
  const additionalInclude = additionalEdit.getByRole("checkbox", { name: /纳入此替换/u });
  await expect(additionalInclude).toBeChecked();
  await additionalEdit.getByLabel("作者编辑的替换文字", { exact: true }).fill(additionalReplacement);
  const additionalTableRelation = additionalEdit.getByRole("checkbox", { name: new RegExp(tableItem.id, "u") });
  await expect(additionalTableRelation).not.toBeChecked();
  await verifyUiStateAppearance("multi-edit-revision", page.locator(".opinion-revision"), page.locator(".opinion-revision > fieldset textarea").last());
  report.multiEditUiVerified = true;
  await checkpoint("one-opinion-multiple-explicit-edits-reviewed");
  await clickExact(roundPanel, "保存修订候选与差异");
  await expect(roundPanel.getByRole("button", { name: "保存修订候选与差异", exact: true })).toBeDisabled();
  current = await workspace(candidateId);
  assert.equal(current.round.items.find((item) => item.id === bodyItem.id)?.changes.length, 0, "A saved candidate must not create an adopted change.");
  assert.equal(current.round.items.find((item) => item.id === tableItem.id)?.changes.length, 0);
  const formalHeadBeforeReview = await currentManuscript();
  assert.equal(formalHeadBeforeReview.manuscript.draftId, beforeFormal.manuscript.draftId);
  assert.equal(targetValue(formalHeadBeforeReview, bodyTarget), bodyBefore);
  assert.equal(targetValue(formalHeadBeforeReview, tableTarget), cellBefore);
  const savedStatus = roundPanel.locator(".opinion-revision p[role=status]").filter({ hasText: "结构化稿件候选已保存" });
  const candidateDraftMatch = (await savedStatus.innerText()).match(/md_[a-f0-9]{32}/u);
  assert.ok(candidateDraftMatch, "Structured candidate should display its safe manuscript draft identifier.");
  const candidateDraft = await readManuscript(candidateDraftMatch[0]);
  assert.equal(targetValue(candidateDraft, bodyTarget), expectedBody);
  assert.equal(targetValue(candidateDraft, additionalTarget), expectedAdditional, "Both explicitly selected edits for the body opinion must appear in its manuscript draft.");
  assert.equal(targetValue(candidateDraft, tableTarget), cellBefore, "Unchecked table replacement must remain outside the saved manuscript candidate.");
  const originalBodyBlock = blockById(beforeFormal, bodyTarget.blockId);
  const savedBodyBlock = blockById(candidateDraft, bodyTarget.blockId);
  report.candidateBodyReviewState = {
    kind: savedBodyBlock.kind,
    basis: savedBodyBlock.basis,
    updateStatus: savedBodyBlock.updateStatus,
    bindingStatus: savedBodyBlock.bindingStatus,
    hasBoundEvidence: Boolean(originalBodyBlock.sourceRefs.length || originalBodyBlock.citations.length || originalBodyBlock.resultRefs.length || originalBodyBlock.bindings.length),
  };
  if (report.candidateBodyReviewState.hasBoundEvidence) {
    assert.notEqual(savedBodyBlock.updateStatus, "current", "Changing text attached to research evidence cannot remain current without Kernel review.");
  }
  assert.equal(blockById(candidateDraft, parallel.blockId).text, parallel.afterText);
  for (const blockId of new Set([bodyTarget.blockId, additionalTarget.blockId])) {
    const source = blockById(beforeFormal, blockId), candidate = blockById(candidateDraft, blockId);
    assert.deepEqual(candidate.sourceRefs, source.sourceRefs, "Selective structured edits must keep each block's source versions.");
    assert.deepEqual(candidate.citations, source.citations, "Selective structured edits must keep citation bindings.");
    assert.deepEqual(candidate.resultRefs, source.resultRefs, "Selective structured edits must keep Results bindings.");
    assert.deepEqual(candidate.figureRef, source.figureRef, "Selective structured edits must keep frozen figure references.");
  }
  report.revisionCandidate = {
    draftId: candidateDraft.manuscript.draftId,
    baseDraftId: beforeFormal.manuscript.draftId,
    bodyItemId: bodyItem.id,
    tableItemId: tableItem.id,
    deferredItemId: deferredItem.id,
    bodyBefore,
    bodyAfter: expectedBody,
    additionalTarget,
    additionalBefore,
    additionalAfter: expectedAdditional,
    additionalReplacement,
    tableUnacceptedCandidate: tableCandidate,
    tableFormalValue: cellBefore,
  };
  assert.equal(candidateDraft.adoption, null, "The saved structured opinion candidate must remain unadopted until formal Review.");
  const manuscriptCatalogAfterCandidate = await manuscriptCatalog();
  const manuscriptSummaryAfterCandidate = manuscriptCatalogAfterCandidate.manuscripts.find((entry) => entry.manuscriptId === manuscriptId);
  assert.ok(manuscriptSummaryAfterCandidate, "The target manuscript must remain in the catalog after candidate save.");
  const priorDraftIds = report.preSaveManuscriptDraftState?.draftIds ?? [];
  assert.ok(priorDraftIds.every((draftId) => manuscriptSummaryAfterCandidate.draftIds.includes(draftId)),
    "Saving an opinion candidate must preserve all pre-existing manuscript drafts.");
  assert.ok(manuscriptSummaryAfterCandidate.draftIds.includes(candidateDraft.manuscript.draftId),
    "The safe candidate draft must be registered without replacing prior drafts.");
  report.manuscriptDraftsAfterCandidateSave = {
    retainedPriorDraftIds: priorDraftIds,
    newUnadoptedDraftId: candidateDraft.manuscript.draftId,
    latestDraftId: manuscriptSummaryAfterCandidate.draftId,
    latestDraftAdoption: manuscriptSummaryAfterCandidate.adoption,
    formalHeadDraftId: formalHeadBeforeReview.manuscript.draftId,
    formalHeadRevisionId: formalHeadBeforeReview.adoption?.revisionId,
  };
  await checkpoint("structured-revision-candidate-saved-only");
  await roundPanel.getByLabel("修订采纳理由", { exact: true }).fill("只采纳正文意见中的表达澄清；表格替换仍是未采纳候选，数字与科学解释仍须独立核验。");
  await clickExact(roundPanel, "将定点修订送入正式审议");
  report.revisionReviewId = await trustedReview("append_revision", "revision-trusted-review");
  const adoptedDraft = await readManuscript(candidateDraft.manuscript.draftId);
  assert.ok(adoptedDraft.adoption?.revisionId && adoptedDraft.adoption.receiptId, "Formal manuscript adoption must return a real revision and receipt.");
  const latest = await currentManuscript();
  assert.equal(latest.manuscript.draftId, adoptedDraft.manuscript.draftId);
  assert.equal(latest.adoption?.revisionId, adoptedDraft.adoption.revisionId);
  const manuscriptCatalogAfterAdoption = await manuscriptCatalog();
  const manuscriptSummaryAfterAdoption = manuscriptCatalogAfterAdoption.manuscripts.find((entry) => entry.manuscriptId === manuscriptId);
  assert.ok(manuscriptSummaryAfterAdoption, "The target manuscript must remain in the catalog after formal adoption.");
  const oldDraftIds = report.preSaveManuscriptDraftState?.draftIds ?? [];
  assert.ok(oldDraftIds.every((draftId) => manuscriptSummaryAfterAdoption.draftIds.includes(draftId)),
    "Formal adoption must preserve all previously registered manuscript drafts.");
  report.previouslyRegisteredDraftIdsRetainedAfterAdoption = oldDraftIds;
  assert.equal(targetValue(latest, bodyTarget), expectedBody);
  assert.equal(targetValue(latest, tableTarget), cellBefore, "The unchecked table edit must not be adopted.");
  assert.equal(blockById(latest, parallel.blockId).text, parallel.afterText, "The separate parallel local change must survive selective adoption.");
  const afterRound = await workspace(candidateId);
  const adoptedBodyItem = afterRound.round.items.find((item) => item.id === bodyItem.id);
  const untouchedTableItem = afterRound.round.items.find((item) => item.id === tableItem.id);
  assert.ok(adoptedBodyItem?.changes.some((change) =>
    change.newRevisionId === adoptedDraft.adoption?.revisionId && change.receiptId === adoptedDraft.adoption?.receiptId,
  ), "Opinion must bind to the true adopted manuscript revision and receipt.");
  assert.ok(!untouchedTableItem?.changes.some((change) => change.newRevisionId === adoptedDraft.adoption?.revisionId),
    "An unchecked edit cannot become a completed opinion change.");
  report.revisionAdoption = {
    manuscriptId,
    draftId: adoptedDraft.manuscript.draftId,
    artifactId: adoptedDraft.adoption.artifactId,
    revisionId: adoptedDraft.adoption.revisionId,
    receiptId: adoptedDraft.adoption.receiptId,
    bodyItemId: bodyItem.id,
    tableItemId: tableItem.id,
    sectionId: bodyTarget.sectionId,
    blockId: bodyTarget.blockId,
    editTargets: [
      { sectionId: bodyTarget.sectionId, blockId: bodyTarget.blockId, field: bodyTarget.field },
      { sectionId: additionalTarget.sectionId, blockId: additionalTarget.blockId, field: additionalTarget.field },
    ],
    parallelBlockId: parallel.blockId,
    parallelText: parallel.afterText,
  };
  report.revisionAdopted = true;
  await checkpoint("body-revision-adopted-and-linked-to-real-receipt");
  return { current: latest, bodyItemId: bodyItem.id, tableItemId: tableItem.id, deferredItemId: deferredItem.id };
};

const main = async () => {
  assert.ok(await stat(join(project, ".sestina", "state.sqlite")).then(() => true, () => false), "The isolated synthetic project is missing: " + project);
  assert.ok(await stat(docxPath).then(() => true, () => false), "The Word sample is missing: " + docxPath);
  const docxHash = sha256(await readFile(docxPath));
  if (report.docxSha256) assert.equal(report.docxSha256, docxHash, "The resume file must be byte-identical to the previously frozen DOCX.");
  else report.docxSha256 = docxHash;
  await launch();
  await openProject();
  await checkpoint("project-open");
  const catalog = await manuscriptCatalog();
  if (!manuscriptId) {
    const adopted = catalog.manuscripts.filter((entry) => entry.adoption?.receiptId);
    assert.equal(adopted.length, 1, "Pass --manuscript-id when the synthetic project contains multiple adopted manuscripts.");
    manuscriptId = adopted[0].manuscriptId;
  }
  const summary = catalog.manuscripts.find((entry) => entry.manuscriptId === manuscriptId);
  assert.ok(summary, "The chosen built-in manuscript must exist.");
  if (!baselineDraftId) baselineDraftId = summary.draftId;
  const baseline = await readManuscript(baselineDraftId);
  assert.equal(baseline.manuscript.manuscriptId, manuscriptId);
  assert.ok(baseline.adoption?.artifactId && baseline.adoption.revisionId && baseline.adoption.receiptId,
    "DOCX import must begin from a truly adopted structured manuscript.");
  if (report.baselineIdentity) assert.deepEqual(
    { manuscriptId, draftId: baseline.manuscript.draftId, artifactId: baseline.adoption.artifactId, revisionId: baseline.adoption.revisionId, receiptId: baseline.adoption.receiptId },
    report.baselineIdentity,
  );
  report.manuscriptId = manuscriptId;
  report.baselineDraftId = baseline.manuscript.draftId;
  report.baselineIdentity = {
    manuscriptId,
    draftId: baseline.manuscript.draftId,
    artifactId: baseline.adoption.artifactId,
    revisionId: baseline.adoption.revisionId,
    receiptId: baseline.adoption.receiptId,
  };
  await checkpoint("exact-structured-baseline-verified");
  await recoverCommittedRevisionAfterRestart();
  const beforeRuns = await command("agent_list");
  report.analysisRunIdsBefore ??= beforeRuns.filter((run) => run.scope?.workflow?.kind === "analysis").map((run) => run.id).sort();

  if (!report.manuscriptEntryUsed) {
    await openManuscript();
    await clickExact(panel(), "处理此已采纳稿件的意见");
    const opinions = opinionPanel();
    await expect(opinions).toBeVisible();
    const selected = await opinions.getByLabel("选择已采纳稿件版本", { exact: true }).inputValue();
    assert.ok(selected.includes(baseline.manuscript.draftId) || selected.includes(baseline.adoption.receiptId),
      "Manuscript entry must initialize opinion handling with the exact adopted structured version.");
    report.manuscriptEntryUsed = true;
    report.structuredEntrySelection = selected;
    await screenshot("structured-manuscript-opinion-entry");
    await checkpoint("structured-manuscript-opinion-entry-opened");
  }
  if (!report.commentsImported) {
    await checkpoint("opening-manuscript-for-docx-import");
    await openManuscript();
    const external = externalPanel();
    await expect(external).toBeVisible();
    await checkpoint("external-panel-opened-for-docx-import");
    const baselineSelect = external.getByLabel("导出时的确切本地基线", { exact: true });
    if ((await baselineSelect.locator("option").count()) <= 1) await clickExact(external, "读取基线与已存候选");
    await baselineSelect.selectOption(baseline.manuscript.draftId);
    await checkpoint("exact-docx-baseline-selected");
    const candidatesBefore = await command("manuscript_external_list", { manuscriptId });
    const matching = candidatesBefore.candidates.find((candidate) =>
      candidate.rawDigest === docxHash && candidate.baselineDraftId === baseline.manuscript.draftId && candidate.format === "docx",
    );
    if (matching) {
      await external.getByLabel("恢复已存外部候选", { exact: true }).selectOption(matching.candidateId);
      report.docxCandidateId = matching.candidateId;
      report.frozenSnapshotReused = true;
    } else {
      await app.evaluate(({ dialog }, path) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
      }, docxPath);
      await clickExact(external, "选择外部 Markdown／DOCX");
      await expect(external).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
      const alert = external.getByRole("alert");
      if (await alert.count()) throw Error("DOCX import failed: " + await alert.innerText());
      const candidates = await command("manuscript_external_list", { manuscriptId });
      const created = candidates.candidates.find((candidate) =>
        candidate.rawDigest === docxHash && candidate.baselineDraftId === baseline.manuscript.draftId && candidate.format === "docx",
      );
      assert.ok(created, "Selecting a DOCX must save a frozen candidate tied to the exact manuscript baseline.");
      report.docxCandidateId = created.candidateId;
    }
    await expect(external).toHaveAttribute("aria-busy", "false", { timeout: 120_000 });
    const externalAlert = external.getByRole("alert");
    if (await externalAlert.count()) throw Error("Frozen DOCX comparison failed: " + await externalAlert.innerText());
    await expect(external.getByTestId("manuscript-external-comments")).toBeVisible({ timeout: 120_000 });
    await expect(external.locator(".manuscript-external-comment").first()).toBeVisible({ timeout: 120_000 });
    await checkpoint("docx-import-snapshot-frozen-and-comments-previewed");
    const preview = await command("workflow_opinions_docx_preview", { candidateId: report.docxCandidateId });
    assert.equal(preview.candidateId, report.docxCandidateId);
    assert.equal(preview.fileDigest, docxHash);
    assert.equal(preview.manuscript.manuscriptId, manuscriptId);
    assert.equal(preview.manuscript.draftId, baseline.manuscript.draftId);
    assert.ok(preview.comments.length >= 3, "Synthetic Word sample must include body, table-cell and separate deferred comments.");
    const chosen = chooseImportedComments(preview);
    report.docxComments = chosen;
    await checkpoint("docx-comments-previewed");
    for (const comment of preview.comments) {
      const row = external.locator(".manuscript-external-comment").filter({ hasText: comment.text }).first();
      await expect(row).toBeVisible();
      await expect(row).toContainText(comment.text);
      if (comment.externalQuote) await expect(row).toContainText(comment.externalQuote);
      await expect(row).toContainText("原文与结构匹配，待作者确认");
      if (comment.mapping.sectionId) {
        const baselineBlock = allBlocks(baseline).find((block) => block.id === comment.mapping.blockId);
        assert.ok(baselineBlock, "Mapped comments must refer to exact baseline structure block IDs.");
      }
    }
    const tableCommentRow = external.locator(".manuscript-external-comment").filter({ hasText: report.docxComments.table.text });
    await expect(tableCommentRow).toContainText("第 2 行，第 3 列（表头计入行号）");
    for (const checkbox of await external.locator(".manuscript-external-comment-select input[type=checkbox]").all()) {
      await checkbox.check();
    }
    await verifyUiStateAppearance("docx-comment-preview", page.getByTestId("manuscript-external-comments"), page.locator(".manuscript-external-comment-select input[type=checkbox]").first());
    report.docxCommentPreviewAppearanceVerified = true;
    await checkpoint("docx-comment-preview-inspected");
    await clickExact(external, "把所选批注加入意见处理");
    await expect(opinionPanel().locator(".opinion-source-comments")).toBeVisible({ timeout: 120_000 });
    let importedRound;
    await expect.poll(async () => {
      importedRound = await findImportedOpinionRound(report.docxCandidateId, Object.values(report.docxComments).map((comment) => comment.commentId));
      return Boolean(importedRound);
    }, { timeout: 120_000 }).toBe(true);
    report.roundCandidateId = importedRound.roundCandidateId ?? importedRound.candidateId;
    assert.equal(typeof report.roundCandidateId, "string", "The DOCX import must resolve to a separate Sestina opinion-round identity.");
    report.commentsImported = true;
    await checkpoint("selected-word-comments-imported-to-opinion-round");
  }

  if (!report.docxCommentPreviewAppearanceVerified) {
    await openManuscript();
    const external = externalPanel();
    await expect(external).toBeVisible();
    const baselineSelect = external.getByLabel("导出时的确切本地基线", { exact: true });
    if ((await baselineSelect.locator("option").count()) <= 1) await clickExact(external, "读取基线与已存候选");
    await baselineSelect.selectOption(report.baselineDraftId);
    await external.getByLabel("恢复已存外部候选", { exact: true }).selectOption(report.docxCandidateId);
    await expect(external.getByTestId("manuscript-external-comments")).toBeVisible({ timeout: 120_000 });
    const comments = external.locator(".manuscript-external-comment");
    await expect(comments).toHaveCount(3);
    await verifyUiStateAppearance("docx-comment-preview", page.getByTestId("manuscript-external-comments"), page.locator(".manuscript-external-comment-select input[type=checkbox]").first());
    report.docxCommentPreviewAppearanceVerified = true;
    await checkpoint("docx-comment-preview-appearance-checked");
  }

  await openRound(report.roundCandidateId);

  let round = await workspace();
  report.roundCandidateId = round.candidateId;
  if (!report.opinionDraftProjectionChecks?.some((entry) => entry.label === "before-issue-recovery-or-save")) {
    round = (await recordOpinionDraftProjection("before-issue-recovery-or-save")).read;
  }
  if (!report.issuesPersisted) {
    const persistedItems = [
      findOpinionItem(round, report.docxComments.body.commentId),
      findOpinionItem(round, report.docxComments.table.commentId),
      findOpinionItem(round, report.docxComments.deferred.commentId),
    ];
    const persistedReasons = [
      "采纳文字澄清；本次不核验新的科学解释或数值。",
      "只保存为表格单元格修改候选；实际采纳前需要研究者复核口径与数字。",
      "所需补充证据当前不存在；保留为未执行事项，不创建分析任务。",
    ];
    if (persistedItems.every((item, index) => item?.disposition.kind === (index === 2 ? "defer" : "partial") && item.disposition.reason === persistedReasons[index])) {
      const [bodyItem, tableItem, deferredItem] = persistedItems;
      assert.ok(bodyItem && tableItem && deferredItem);
      report.issueIds = { body: bodyItem.id, table: tableItem.id, deferred: deferredItem.id };
      report.issuesPersisted = true;
      await checkpoint("comment-issues-and-explicit-dispositions-recovered-from-saved-round");
    }
  }
  if (!report.issuesPersisted) {
    const issueIds = new Map();
    for (const comment of Object.values(report.docxComments)) {
      const sourceComment = round.round.comments.find((entry) => docxOriginOf(entry)?.commentId === comment.commentId);
      assert.ok(sourceComment, "Imported source comment must remain in round: " + comment.commentId);
      const existingItem = round.round.items.find((item) => item.commentId === sourceComment.id);
      if (existingItem) issueIds.set(comment.commentId, existingItem.id);
      if (!existingItem) {
        const card = opinionPanel().locator(".opinion-source-comments article").filter({ hasText: comment.text }).first();
        const countBefore = await opinionPanel().locator(".opinion-item").count();
        await clickExact(card, "从整条原意见创建处理项");
        const issue = opinionPanel().locator(".opinion-item").filter({ hasText: comment.text }).first();
        await expect(opinionPanel().locator(".opinion-item")).toHaveCount(countBefore + 1, { timeout: 60_000 });
        const issueId = /\bopn_item_[0-9a-f]{32}\b/u.exec(await issue.innerText())?.[0];
        assert.ok(issueId, "A newly created issue must expose its own stable identifier in the author-facing card.");
        issueIds.set(comment.commentId, issueId);
      }
    }
    const savedBodyItem = findOpinionItem(round, report.docxComments.body.commentId);
    const savedTableItem = findOpinionItem(round, report.docxComments.table.commentId);
    const savedDeferredItem = findOpinionItem(round, report.docxComments.deferred.commentId);
    const bodyItemId = savedBodyItem?.id ?? issueIds.get(report.docxComments.body.commentId);
    const tableItemId = savedTableItem?.id ?? issueIds.get(report.docxComments.table.commentId);
    const deferredItemId = savedDeferredItem?.id ?? issueIds.get(report.docxComments.deferred.commentId);
    assert.ok(bodyItemId && tableItemId && deferredItemId && new Set([bodyItemId, tableItemId, deferredItemId]).size === 3, "Author-created issue rows must remain separate.");
    if ((savedBodyItem?.target.status ?? "needs_confirmation") !== "confirmed") await confirmCandidateTarget(opinionPanel(), bodyItemId, true);
    if ((savedTableItem?.target.status ?? "needs_confirmation") !== "confirmed") await confirmCandidateTarget(opinionPanel(), tableItemId);
    await setIssueDisposition(opinionPanel(), bodyItemId, "partial", "采纳文字澄清；本次不核验新的科学解释或数值。");
    await setIssueDisposition(opinionPanel(), tableItemId, "partial", "只保存为表格单元格修改候选；实际采纳前需要研究者复核口径与数字。");
    await setIssueDisposition(opinionPanel(), deferredItemId, "defer", "所需补充证据当前不存在；保留为未执行事项，不创建分析任务。");
    const previous = round.draftId;
    await clickExact(opinionPanel(), "保存处置矩阵草稿");
    await expect.poll(async () => {
      const ui = await opinionPanel().innerText();
      return /意见轮次版本[:：]?\s*\d+\s*·\s*编辑草稿[:：]?\s*(\S+)/u.exec(ui)?.[1] ?? null;
    }, { timeout: 120_000 }).not.toBe(previous);
    round = (await recordOpinionDraftProjection("after-disposition-save")).read;
    const bodyItem = findOpinionItem(round, report.docxComments.body.commentId);
    const tableItem = findOpinionItem(round, report.docxComments.table.commentId);
    const deferredItem = findOpinionItem(round, report.docxComments.deferred.commentId);
    assert.ok(bodyItem && tableItem && deferredItem && new Set([bodyItem.id, tableItem.id, deferredItem.id]).size === 3, "All three author-created issue rows must persist separately.");
    assert.equal(findOpinionItem(round, report.docxComments.body.commentId)?.target.status, "confirmed");
    assert.equal(findOpinionItem(round, report.docxComments.table.commentId)?.target.structured?.field, "tableCell");
    assert.equal(findOpinionItem(round, report.docxComments.deferred.commentId)?.disposition.kind, "defer");
    report.issueIds = {
      body: findOpinionItem(round, report.docxComments.body.commentId).id,
      table: findOpinionItem(round, report.docxComments.table.commentId).id,
      deferred: findOpinionItem(round, report.docxComments.deferred.commentId).id,
    };
    report.issuesPersisted = true;
    await checkpoint("comment-issues-and-explicit-dispositions-saved");
  }

  if (!report.parallelReviewAdopted) {
    await openManuscript();
    const current = await currentManuscript();
    assert.equal(current.manuscript.draftId, report.baselineDraftId, "The parallel local edit starts from the original baseline.");
    const mappedIds = new Set(Object.values(report.docxComments).map((comment) => comment.mapping.blockId).filter(Boolean));
    const safeBlock = allBlocks(current).find((block) =>
      block.kind === "prose" && block.sectionKind !== "references" && block.text.trim() &&
      !mappedIds.has(block.id) && block.citations.length === 0 && block.resultRefs.length === 0 &&
      block.bindings.length === 0 && !block.figureRef,
    );
    assert.ok(safeBlock, "Synthetic manuscript must provide an unrelated author block for the protected local parallel edit.");
    if (!report.unsavedPageEditProtected) {
      const scratchArticle = panel().locator(".manuscript-block").filter({ hasText: safeBlock.id }).first();
      const scratchEditor = scratchArticle.getByLabel("作者可编辑文字", { exact: true });
      const unsavedText = safeBlock.text + "\n\n[UNSAVED_PAGE_EDIT_MUST_SURVIVE_STAY_20261025]";
      await scratchEditor.fill(unsavedText);
      await page.getByRole("button", { name: "研究任务", exact: true }).click();
      const leaveDialog = page.getByRole("dialog", { name: "离开前保存修改？", exact: true });
      await expect(leaveDialog).toBeVisible();
      await clickExact(leaveDialog, "留在此处");
      await expect(scratchEditor).toHaveValue(unsavedText);
      assert.equal((await currentManuscript()).manuscript.draftId, current.manuscript.draftId, "Leaving is canceled without saving the local edit.");
      await scratchEditor.fill(safeBlock.text);
      report.unsavedPageEditProtected = { blockId: safeBlock.id, stayedText: unsavedText, formalHeadUnchanged: true };
      await checkpoint("unsaved-manuscript-page-edit-preserved-after-canceling-navigation");
    }
    const conflictBlock = blockById(current, report.docxComments.body.mapping.blockId);
    assert.ok(["prose", "methods"].includes(conflictBlock.kind), "The ordinary body comment must map to an editable author-text manuscript block.");
    report.bodyTargetBlock = {
      blockId: conflictBlock.id,
      sectionId: report.docxComments.body.mapping.sectionId,
      kind: conflictBlock.kind,
      basis: conflictBlock.basis,
      bindingStatus: conflictBlock.bindingStatus,
      updateStatus: conflictBlock.updateStatus,
      citationCount: conflictBlock.citations.length,
      resultRefCount: conflictBlock.resultRefs.length,
      sourceRefCount: conflictBlock.sourceRefs.length,
    };
    const conflictBefore = conflictBlock.text;
    const conflictAfter = conflictBefore + "\n\n本地并行目标块修改（合成验收）：这条内容需要意见定位重新复核。";
    const article = panel().locator(".manuscript-block").filter({ hasText: safeBlock.id }).first();
    const editor = article.getByLabel("作者可编辑文字", { exact: true });
    const beforeText = safeBlock.text;
    const afterText = beforeText + "\n\n本地并行修改（合成验收）：作者在 Word 意见导入后补充此段。";
    await editor.fill(afterText);
    const conflictArticle = panel().locator(".manuscript-block").filter({ hasText: conflictBlock.id }).first();
    await conflictArticle.getByLabel("作者可编辑文字", { exact: true }).fill(conflictAfter);
    await clickExact(panel(), "保存稿件草稿");
    await expect.poll(async () => (await currentManuscript()).manuscript.draftId).not.toBe(report.baselineDraftId);
    const savedParallel = await currentManuscript();
    assert.equal(blockById(savedParallel, safeBlock.id).text, afterText);
    const savedConflictBlock = blockById(savedParallel, conflictBlock.id);
    assert.equal(savedConflictBlock.text, conflictAfter);
    assert.deepEqual(savedConflictBlock.sourceRefs, conflictBlock.sourceRefs, "Parallel prose changes must keep their source-version references.");
    assert.deepEqual(savedConflictBlock.citations, conflictBlock.citations, "Parallel prose changes must keep their citation locations.");
    assert.deepEqual(savedConflictBlock.resultRefs, conflictBlock.resultRefs, "Parallel prose changes must keep their Results bindings.");
    assert.deepEqual(savedConflictBlock.figureRef, conflictBlock.figureRef, "Parallel prose changes must keep any figure reference.");
    await panel().getByLabel("采纳理由", { exact: true }).fill("研究者独立保存的并行本地文字修改，需在意见修订中完整保留。");
    await clickExact(panel(), "准备正式采纳 Review");
    report.parallelReviewId = await trustedReview("append_revision", "parallel-local-review-trusted-window");
    const parallelFormal = await currentManuscript();
    assert.equal(blockById(parallelFormal, safeBlock.id).text, afterText);
    assert.equal(blockById(parallelFormal, conflictBlock.id).text, conflictAfter);
    assert.deepEqual(blockById(parallelFormal, conflictBlock.id).sourceRefs, conflictBlock.sourceRefs);
    assert.deepEqual(blockById(parallelFormal, conflictBlock.id).citations, conflictBlock.citations);
    assert.deepEqual(blockById(parallelFormal, conflictBlock.id).resultRefs, conflictBlock.resultRefs);
    assert.deepEqual(blockById(parallelFormal, conflictBlock.id).figureRef, conflictBlock.figureRef);
    assert.ok(parallelFormal.adoption?.receiptId && parallelFormal.adoption.receiptId !== baseline.adoption.receiptId);
    report.parallelEdit = {
      blockId: safeBlock.id,
      sectionId: safeBlock.sectionId,
      beforeText,
      afterText,
      draftId: parallelFormal.manuscript.draftId,
      artifactId: parallelFormal.adoption.artifactId,
      revisionId: parallelFormal.adoption.revisionId,
      receiptId: parallelFormal.adoption.receiptId,
    };
    report.parallelConflictEdit = {
      blockId: conflictBlock.id,
      sectionId: conflictBlock.sectionId,
      beforeText: conflictBefore,
      afterText: conflictAfter,
    };
    report.parallelReviewAdopted = true;
    await checkpoint("parallel-local-change-adopted-through-manuscript-review");
  }

  if (!report.parallelConflictReviewState && report.parallelConflictEdit && report.parallelEdit) {
    const adoptedParallel = await readManuscript(report.parallelEdit.draftId);
    assert.equal(adoptedParallel.adoption?.revisionId, report.parallelEdit.revisionId);
    assert.equal(adoptedParallel.adoption?.receiptId, report.parallelEdit.receiptId);
    const reviewedBlock = blockById(adoptedParallel, report.parallelConflictEdit.blockId);
    assert.equal(reviewedBlock.text, report.parallelConflictEdit.afterText);
    report.parallelConflictReviewState = {
      manuscriptId: adoptedParallel.manuscript.manuscriptId,
      draftId: adoptedParallel.manuscript.draftId,
      artifactId: adoptedParallel.adoption.artifactId,
      revisionId: adoptedParallel.adoption.revisionId,
      receiptId: adoptedParallel.adoption.receiptId,
      blockId: reviewedBlock.id,
      kind: reviewedBlock.kind,
      basis: reviewedBlock.basis,
      bindingStatus: reviewedBlock.bindingStatus,
      updateStatus: reviewedBlock.updateStatus,
      resultRefCount: reviewedBlock.resultRefs.length,
      sourceRefCount: reviewedBlock.sourceRefs.length,
      citationCount: reviewedBlock.citations.length,
      text: reviewedBlock.text,
    };
    if (reviewedBlock.resultRefs.length || reviewedBlock.sourceRefs.length || reviewedBlock.citations.length || reviewedBlock.bindings.length) {
      assert.notEqual(reviewedBlock.updateStatus, "current", "The changed result-linked block must remain marked for review after its real manuscript receipt.");
    }
    await checkpoint("parallel-target-block-review-status-confirmed-from-real-receipt");
  }

  round = await workspace();
  let roundPanel = await openRound(round.candidateId);
  if (!report.staleConflictPreviewChecked) {
    const bodyRecord = round.round.items.find((item) => item.id === report.issueIds.body);
    const bodyItem = roundPanel.locator(".opinion-item").filter({ hasText: report.issueIds.body });
    assert.equal(bodyRecord?.target.revisionId, report.baselineIdentity.revisionId,
      "The imported location remains bound to its original manuscript revision until the author re-reviews it.");
    const selectIssue = bodyItem.getByRole("checkbox", { name: /选择此处理项/u });
    if (!(await selectIssue.isChecked())) await selectIssue.check();
    await clickExact(roundPanel, "为所选已确认意见打开定点修订");
    const revision = roundPanel.locator(".opinion-revision");
    const proposedEdit = revision.locator(":scope > fieldset").filter({ hasText: report.parallelConflictEdit.blockId }).first();
    await expect(proposedEdit).toBeVisible();
    const includeEdit = proposedEdit.getByRole("checkbox", { name: /纳入此替换/u });
    if (!(await includeEdit.isChecked())) await includeEdit.check();
    const replacement = proposedEdit.locator("label").filter({ hasText: "作者编辑的替换文字" }).locator("textarea").first();
    const attemptedText = (await replacement.inputValue()) + "（旧定位冲突候选，不得套用到新稿件）";
    await replacement.fill(attemptedText);
    await proposedEdit.locator("label").filter({ hasText: "此处修改理由" }).locator("textarea").fill("验证旧稿件定位在正式稿推进后必须冲突并被阻止。此文本不得进入新版本。");
    await clickExact(revision, "保存修订候选与差异");
    const comparison = revision.locator('.opinion-location-history section[role="alert"]');
    await expect(comparison).toBeVisible({ timeout: 120_000 });
    await expect(comparison).toContainText("定点修改比较结果");
    await expect(comparison).toContainText(report.parallelConflictEdit.blockId);
    await expect(comparison).toContainText("conflict");
    await expect(comparison).toContainText(attemptedText);
    await expect(comparison).toContainText("不能保存或送审");
    await expect(revision.getByRole("button", { name: "保存修订候选与差异", exact: true })).toBeDisabled();
    await expect(revision.getByRole("button", { name: "将定点修订送入正式审议", exact: true })).toBeDisabled();
    const staleCandidate = await workspace();
    assert.equal(staleCandidate.round.items.find((item) => item.id === report.issueIds.body)?.changes.length, 0,
      "A stale proposal must not be recorded as an adopted opinion change.");
    assert.equal((await currentManuscript()).manuscript.draftId, report.parallelEdit.draftId,
      "A conflicting proposal must not create or advance a manuscript draft.");
    await verifyUiStateAppearance(
      "structured-revision-conflict",
      page.locator(".opinion-revision .opinion-location-history"),
      page.locator(".opinion-revision > fieldset input[type=checkbox]").first(),
    );
    report.staleRevisionConflict = {
      oldRevisionId: bodyRecord.target.revisionId,
      currentRevisionId: report.parallelEdit.revisionId,
      blockId: report.parallelConflictEdit.blockId,
      attemptedText,
      conflictCount: await comparison.locator("li").count(),
      manuscriptDraftIdAfterAttempt: report.parallelEdit.draftId,
      saveDisabled: await revision.getByRole("button", { name: "保存修订候选与差异", exact: true }).isDisabled(),
      reviewDisabled: await revision.getByRole("button", { name: "将定点修订送入正式审议", exact: true }).isDisabled(),
    };
    await screenshot("stale-structured-revision-conflict", page);
    report.staleConflictPreviewChecked = true;
    await checkpoint("selected-stale-proposal-conflicted-and-was-blocked");
  }
  if (!report.targetReviewsOnCurrentHead) {
    for (const key of ["body", "table"]) {
      const itemId = report.issueIds[key];
      const item = round.round.items.find((entry) => entry.id === itemId);
      assert.ok(item?.target.structured);
      const formal = await currentManuscript();
      if (formal.adoption?.revisionId !== item.target.revisionId) {
        await reviewTargetOnCurrentHead(roundPanel, itemId, item.target, formal);
        round = await workspace();
      }
    }
    round = await workspace();
    const bodyTarget = findOpinionItem(round, report.docxComments.body.commentId)?.target;
    const tableTarget = findOpinionItem(round, report.docxComments.table.commentId)?.target;
    assert.ok(bodyTarget?.status === "confirmed" && tableTarget?.status === "confirmed");
    assert.equal(bodyTarget.revisionId, report.parallelEdit.revisionId);
    assert.equal(tableTarget.revisionId, report.parallelEdit.revisionId);
    report.targetReviewsOnCurrentHead = true;
    await checkpoint("current-head-targets-explicitly-reviewed");
  }

  if (!report.targetRangeInputsAppearanceVerified || !report.targetRangeLanguagePersistenceVerified) {
    await openRound(report.roundCandidateId);
    round = await workspace();
    const bodyTargetItem = findOpinionItem(round, report.docxComments.body.commentId);
    assert.ok(bodyTargetItem?.target.status === "confirmed" && bodyTargetItem.target.structured);
    const selection = { start: bodyTargetItem.target.start, end: bodyTargetItem.target.end, quote: bodyTargetItem.target.quote };
    assert.equal(targetValue(await currentManuscript(), bodyTargetItem.target.structured).slice(selection.start, selection.end), selection.quote);
    const stableItem = page.locator(".opinion-workflow .opinion-item").filter({ hasText: bodyTargetItem.id });
    const openTarget = async (english) => {
      await clickExact(stableItem, english ? "Read selected manuscript to confirm location" : "读取所选稿件以确认位置");
      const location = stableItem.locator(".opinion-location");
      await expect(location).toBeVisible({ timeout: 60_000 });
      await enterExactTargetRange(stableItem, selection);
    };
    await openTarget(false);
    const location = stableItem.locator(".opinion-location");
    const rangeInputs = stableItem.getByTestId("opinion-target-range-inputs");
    await verifyUiStateAppearance(
      "structured-target-range-inputs",
      location,
      rangeInputs.locator("input[type=number]").first(),
    );
    report.targetRangeInputsAppearanceVerified = true;
    await checkpoint("utf16-target-range-controls-appearance-checked");
  }

  if (!report.preSaveManuscriptDraftState) {
    const catalogBeforeCandidate = await manuscriptCatalog();
    const summaryBeforeCandidate = catalogBeforeCandidate.manuscripts.find((entry) => entry.manuscriptId === manuscriptId);
    assert.ok(summaryBeforeCandidate, "The target manuscript must remain in the catalog before opinion edits are saved.");
    const activeFormalHead = await currentManuscript();
    assert.equal(activeFormalHead.adoption?.revisionId, report.parallelEdit.revisionId, "The active artifact revision must remain the adopted R6 manuscript.");
    const latestDraft = await readManuscript(summaryBeforeCandidate.draftId);
    assert.equal(latestDraft.manuscript.draftId, summaryBeforeCandidate.draftId);
    assert.equal(latestDraft.adoption, null, "The latest saved draft is separate from the active adopted manuscript head.");
    report.preSaveManuscriptDraftState = {
      latestDraftId: latestDraft.manuscript.draftId,
      latestDraftAdoption: latestDraft.adoption,
      activeFormalHeadDraftId: activeFormalHead.manuscript.draftId,
      activeFormalHeadArtifactId: activeFormalHead.adoption?.artifactId,
      activeFormalHeadRevisionId: activeFormalHead.adoption?.revisionId,
      activeFormalHeadReceiptId: activeFormalHead.adoption?.receiptId,
      draftIds: summaryBeforeCandidate.draftIds,
    };
    await checkpoint("existing-unadopted-draft-and-active-r6-recorded");
  }

  if (!report.revisionAdopted) {
    roundPanel = await openRound(round.candidateId);
    const result = await prepareManuscriptCandidate(round.candidateId, report.docxComments, roundPanel);
    report.bodyItemId = result.bodyItemId;
    report.tableItemId = result.tableItemId;
    report.deferredItemId = result.deferredItemId;
  }

  if (!report.matrixAdopted) {
    roundPanel = await openRound(report.roundCandidateId);
    round = await workspace();
    const deferred = round.round.items.find((item) => item.id === report.issueIds.deferred);
    assert.equal(deferred?.disposition.kind, "defer");
    await clickExact(roundPanel, "保存处置矩阵草稿");
    await clickExact(roundPanel, "查看完整矩阵与回复预览");
    const matrixPreview = await command("workflow_opinions_preview", { candidateId: round.candidateId, draftId: (await workspace()).draftId });
    assert.ok(matrixPreview.matrixMarkdown.includes("暂缓") || matrixPreview.matrixMarkdown.toLowerCase().includes("defer"));
    await roundPanel.getByLabel("矩阵采纳理由", { exact: true }).fill("矩阵保留真实稿件回执、未采纳表格修改与缺少证据的暂缓事项。");
    await clickExact(roundPanel, "将矩阵送入正式审议");
    report.matrixReviewId = await trustedReview("register_material", "matrix-trusted-review");
    round = await workspace();
    const adoptedMatrix = round.availableMatrices.find((matrix) => matrix.roundCandidateId === round.candidateId && matrix.receiptId);
    assert.ok(adoptedMatrix, "The formal matrix must be linked to a real adoption receipt.");
    report.matrix = adoptedMatrix;
    report.matrixAdopted = true;
    await checkpoint("opinion-matrix-formally-adopted");
  }

  roundPanel = await openRound(report.roundCandidateId);
  round = await workspace();
  if (!report.repliesAdopted) {
    const adoptedMatrix = report.matrix ?? round.availableMatrices.find((matrix) => matrix.roundCandidateId === round.candidateId && matrix.receiptId);
    assert.ok(adoptedMatrix?.artifactId && adoptedMatrix.revisionId && adoptedMatrix.receiptId);
    const bodyItemId = report.issueIds.body;
    const tableItemId = report.issueIds.table;
    const deferredItemId = report.issueIds.deferred;
    const responseByItem = new Map(round.round.responses.map((response) => [response.itemIds[0], response]));
    const bodyResponse = responseByItem.get(bodyItemId);
    const tableResponse = responseByItem.get(tableItemId);
    const deferredResponse = responseByItem.get(deferredItemId);
    assert.ok(bodyResponse && tableResponse && deferredResponse, "Each author issue needs a separate point-by-point response row.");
    const change = report.revisionAdoption;
    const textById = new Map([
      [bodyResponse.id, "We clarified two exact passages in the formally adopted manuscript at " + change.editTargets.map((target) => target.sectionId + "/" + target.blockId).join(" and ") + ", revision " + change.revisionId + " (receipt " + change.receiptId + "). These are wording clarifications only; they do not verify a new scientific interpretation or the numerical values."],
      [tableResponse.id, "The table-cell replacement remains an unaccepted candidate. No table value was changed in the adopted manuscript, and its scientific meaning and units remain unverified."],
      [deferredResponse.id, "This evidence request remains deferred because the required evidence is not available in this project. No analysis was run and no completion is claimed."],
    ]);
    const responseSupplement = "\n\n作者补充：此项记录保留原始批注和可核查状态。" + "长文本界面核对。".repeat(8);
    const finalTextById = new Map([...textById].map(([id, text]) => [id, text + responseSupplement]));
    report.replyTexts = Object.fromEntries(finalTextById);
    const responseFields = roundPanel.locator(".opinion-responses > fieldset");
    const responseFieldset = (response) => responseFields.filter({ hasText: response.itemIds.join(", ") });
    const existingReplyReadback = await Promise.all(round.round.responses.map(async (response) => {
      const fieldset = responseFieldset(response);
      await expect(fieldset).toHaveCount(1);
      const editorText = await fieldset.getByLabel("作者逐条回复", { exact: true }).inputValue();
      return {
        id: response.id,
        status: response.status,
        staleReasons: response.staleReasons,
        savedText: response.text,
        uiText: editorText,
        expectedText: finalTextById.get(response.id) ?? null,
      };
    }));
    const existingRepliesMatch = existingReplyReadback.every((row) => row.expectedText === null || row.savedText === row.expectedText && row.uiText === row.expectedText);
    report.replyReadbackBeforeSave = { draftId: round.draftId, version: round.round.version, rows: existingReplyReadback, reusedPreviouslySavedReplies: existingRepliesMatch };
    await checkpoint("point-by-point-replies-formal-read-before-write");
    if (!existingRepliesMatch) {
      for (const response of round.round.responses) {
        const responseText = finalTextById.get(response.id);
        if (!responseText) continue;
        const fieldset = responseFieldset(response);
        const checkbox = fieldset.getByRole("checkbox", { name: /纳入本次回复/u });
        if (!(await checkbox.isChecked())) await checkbox.check();
        await fieldset.getByLabel("作者逐条回复", { exact: true }).fill(responseText);
      }
    }
    await roundPanel.getByLabel("本次回复依据的正式采纳矩阵", { exact: true }).selectOption(
      adoptedMatrix.artifactId + ":" + adoptedMatrix.revisionId + ":" + adoptedMatrix.receiptId,
    );
    if (!existingRepliesMatch) {
      await clickExact(roundPanel, "保存回复草稿并预览");
      await expect(roundPanel.locator(".opinion-preview")).toBeVisible({ timeout: 120_000 });
      const previousDraftId = round.draftId;
      const previousVersion = round.round.version;
      let latestRead;
      await expect.poll(async () => {
        latestRead = await workspace();
        return latestRead.round.responses.every((response) => {
          const expectedText = finalTextById.get(response.id);
          return expectedText === undefined || response.text === expectedText;
        });
      }, { timeout: 120_000, intervals: [2_000, 5_000, 10_000] }).toBe(true);
      round = latestRead;
      const savedRows = round.round.responses.map((response) => ({
        id: response.id,
        text: response.text,
        status: response.status,
        expectedText: finalTextById.get(response.id) ?? null,
      }));
      report.replySaveReadback = {
        previousDraftId,
        previousVersion,
        draftId: round.draftId,
        version: round.round.version,
        rows: savedRows,
      };
      await checkpoint("point-by-point-replies-saved-and-read-back");
    }
    const reviewableStaleReplies = round.round.responses.filter((response) =>
      response.staleReasons.length === 1 && response.staleReasons[0] === "author_disposition_or_selected_basis_changed",
    );
    if (reviewableStaleReplies.length > 0 && !report.replyBasisReviewAppearanceVerified) {
      const response = reviewableStaleReplies[0];
      const stableFieldset = page.locator(".opinion-workflow .opinion-responses > fieldset").filter({ hasText: response.itemIds.join(", ") });
      const basisPanel = stableFieldset.locator(".opinion-response-basis-review");
      await verifyReplyBasisReviewAppearance(basisPanel, basisPanel.locator("textarea").first());
      report.replyBasisReviewAppearanceVerified = true;
      await checkpoint("reply-basis-review-english-chinese-200-percent-checked");
    }
    report.replyBasisReviewReadbacks ??= [];
    for (const response of reviewableStaleReplies) {
      const fieldset = responseFieldset(response);
      const includeResponse = fieldset.getByRole("checkbox", { name: /纳入本次回复/u });
      assert.equal(await includeResponse.isChecked(), true, "The exact response must be selected before its basis can be reviewed.");
      const reason = "I rechecked the linked author disposition, the confirmed manuscript target and its adopted receipt, and the adopted matrix. Adopted wording is recorded; scientific interpretation and numerical values remain unverified, and deferred or unaccepted work remains incomplete.";
      await fieldset.getByLabel("本条回复依据复核理由（必填）", { exact: true }).fill(reason);
      const previousDraftId = round.draftId;
      const previousVersion = round.round.version;
      await clickExact(fieldset, "仅复核此条回复的当前依据");
      let reviewed;
      await expect.poll(async () => {
        reviewed = await workspace();
        const savedResponse = reviewed.round.responses.find((entry) => entry.id === response.id);
        return reviewed.draftId !== previousDraftId && savedResponse?.basisReview?.reason === reason &&
          !savedResponse.staleReasons.includes("author_disposition_or_selected_basis_changed");
      }, { timeout: 120_000, intervals: [2_000, 5_000, 10_000] }).toBe(true);
      round = reviewed;
      const reviewedResponse = round.round.responses.find((entry) => entry.id === response.id);
      assert.ok(reviewedResponse?.basisReview, "Only an explicit server review record can refresh a stale reply basis.");
      assert.equal(reviewedResponse.status, "needs_calibration", "Reviewing the changed basis must not verify scientific claims.");
      assert.ok(reviewedResponse.itemIds.every((id) => reviewedResponse.basisReview?.itemIds.includes(id)));
      report.replyBasisReviewReadbacks.push({
        responseId: response.id,
        itemIds: reviewedResponse.itemIds,
        previousDraftId,
        previousVersion,
        draftId: round.draftId,
        version: round.round.version,
        status: reviewedResponse.status,
        staleReasons: reviewedResponse.staleReasons,
        basisReview: reviewedResponse.basisReview,
      });
      await checkpoint("reply-basis-explicitly-reviewed-" + response.id);
    }
    assert.equal(round.round.responses.filter((response) => response.selected && response.staleReasons.length > 0).length, 0,
      "Selected stale replies must be explicitly reviewed before entering formal Review.");
    for (const responseId of textById.keys()) {
      const saved = round.round.responses.find((response) => response.id === responseId);
      assert.equal(saved?.text, finalTextById.get(responseId), "The exact manual reply must be saved before it can be reviewed.");
    }
    assert.equal(round.round.items.find((item) => item.id === tableItemId)?.changes.some((change) => change.newRevisionId), false);
    assert.equal(round.round.items.find((item) => item.id === deferredItemId)?.disposition.kind, "defer");
    const replyPreview = await command("workflow_opinions_preview", { candidateId: round.candidateId, draftId: round.draftId });
    assert.ok(replyPreview.repliesMarkdown.includes(change.receiptId), "Reply preview must cite the real manuscript adoption receipt.");
    assert.match(replyPreview.repliesMarkdown, /unaccepted|未采纳|not.*adopt/iu);
    assert.match(replyPreview.repliesMarkdown, /deferred|暂缓/iu);
    await roundPanel.getByLabel("回复采纳理由", { exact: true }).fill(
      "逐条回复只把已采纳正文修改写作完成事项；表格候选和缺失证据分别标为未采纳与暂缓。",
    );
    if (report.pendingTrustedReview?.purpose === "replies-trusted-review" && report.pendingTrustedReview.reviewId) {
      const existingReview = (await command("read", report.pendingTrustedReview.reviewId)).review;
      if (existingReview?.terminalOutcome?.receiptId || existingReview?.receiptId) {
        report.replyReviewId = await trustedReview("register_material", "replies-trusted-review");
      } else {
        assert.equal(existingReview?.status, "manifest_confirmed", "A saved reply Review must be resumed by its existing Review identity.");
        report.replyReviewId = await trustedReview("register_material", "replies-trusted-review");
      }
    } else {
      await clickExact(roundPanel, "将所选逐条回复送入正式审议");
      report.replyReviewId = await trustedReview("register_material", "replies-trusted-review");
    }
    report.repliesAdopted = true;
    await checkpoint("point-by-point-replies-formally-adopted");
  }

  await shutdown();
  await checkpoint("desktop-closed-after-first-session");
  await launch();
  await openProject();
  round = await workspace();
  assert.equal(round.candidateId, report.roundCandidateId);
  assert.ok(round.round.items.find((item) => item.id === report.issueIds.body)?.changes.some((change) => change.receiptId === report.revisionAdoption.receiptId));
  assert.equal(round.round.items.find((item) => item.id === report.issueIds.deferred)?.disposition.kind, "defer");
  assert.equal(round.round.items.find((item) => item.id === report.issueIds.table)?.changes.some((change) => change.newRevisionId === report.revisionAdoption.revisionId), false);
  for (const expectedText of Object.values(report.replyTexts)) {
    assert.ok(round.round.responses.some((response) => response.text === expectedText));
  }
  report.reopenedRoundVerified = true;
  await checkpoint("opinion-item-receipt-defer-and-reply-survived-reopen");

  roundPanel = await openRound(report.roundCandidateId);
  if (!report.replyContextPreviewChecked) {
    round = await workspace();
    const adoptedMatrix = report.matrix ?? round.availableMatrices.find((matrix) => matrix.roundCandidateId === round.candidateId && matrix.receiptId);
    assert.ok(adoptedMatrix?.artifactId && adoptedMatrix.revisionId && adoptedMatrix.receiptId);
    await roundPanel.getByLabel("本次回复依据的正式采纳矩阵", { exact: true }).selectOption(
      adoptedMatrix.artifactId + ":" + adoptedMatrix.revisionId + ":" + adoptedMatrix.receiptId,
    );
    await clickExact(roundPanel, "预览逐条回复任务上下文");
    const contextPreview = roundPanel.locator(".opinion-context-preview");
    await expect(contextPreview).toBeVisible({ timeout: 120_000 });
    await expect(contextPreview).toContainText(report.docxComments.body.text);
    await expect(contextPreview).toContainText(report.docxComments.body.externalQuote);
    await expect(contextPreview).toContainText(report.revisionAdoption.receiptId);
    await expect(contextPreview).toContainText(report.revisionCandidate.additionalAfter);
    await expect(contextPreview).toContainText(/暂缓|defer/iu);
    const replyApproval = roundPanel.getByRole("checkbox", { name: /我已核对上方逐条回复范围/u });
    await expect(replyApproval).not.toBeChecked();
    await verifyUiStateAppearance("point-by-point-reply-context", page.locator(".opinion-context-preview"), page.locator('.opinion-context-preview pre[tabindex="0"]').first());
    report.replyContextPreviewChecked = true;
    await checkpoint("real-receipt-backed-reply-context-previewed-without-creating-task");
  }
  report.appearanceMatrixVerified = Boolean(report.docxCommentPreviewAppearanceVerified && report.targetRangeInputsAppearanceVerified && report.targetRangeLanguagePersistenceVerified && report.multiEditUiVerified && report.staleConflictPreviewChecked && report.replyBasisReviewAppearanceVerified && report.replyContextPreviewChecked);
  assert.equal(report.appearanceMatrixVerified, true, "Every new UI state must be inspected in both languages, all existing themes, desktop widths and 200% text.");
  await checkpoint("english-chinese-theme-width-keyboard-and-200-percent-text-checked");

  const finalRead = await currentManuscript();
  assert.equal(finalRead.manuscript.draftId, report.revisionAdoption.draftId);
  assert.equal(blockById(finalRead, report.parallelEdit.blockId).text, report.parallelEdit.afterText);
  const persistedRound = await workspace();
  const tableTarget = findOpinionItem(persistedRound, report.docxComments.table.commentId).target.structured;
  assert.equal(targetValue(finalRead, tableTarget), report.revisionCandidate.tableFormalValue);
  await openManuscript();
  const handoff = panel().locator(".manuscript-handoff-section");
  await clickExact(handoff, "读取已采纳版本");
  await handoff.getByLabel("选择稿件采纳版本", { exact: true }).selectOption(finalRead.manuscript.draftId);
  await handoff.getByLabel("将 DOCX 加入交接包", { exact: true }).check();
  await clickExact(handoff, "读取导出内容与限制");
  await expect(handoff.locator(".manuscript-export-source-preview")).toBeVisible({ timeout: 120_000 });
  await clickExact(handoff, "生成所选格式");
  await expect(handoff.getByTestId("manuscript-export-preparation")).toBeVisible({ timeout: 120_000 });
  const manuscriptExportPath = join(output, "采用后结构化稿件.docx");
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, manuscriptExportPath);
  await clickExact(handoff, "保存 DOCX");
  await expect(handoff).toContainText("文件已保存并重新核对", { timeout: 120_000 });
  const exportedDocx = await readFile(manuscriptExportPath);
  assert.ok(exportedDocx.byteLength > 1000);
  const customXml = Buffer.from(unzipSync(exportedDocx)["docProps/custom.xml"] ?? []).toString("utf8");
  assert.match(customXml, /SestinaReflowManifest/u);
  const encodedManifest = customXml.match(/<vt:lpwstr>([\s\S]*?)<\/vt:lpwstr>/u)?.[1];
  assert.ok(encodedManifest, "Adopted DOCX export must retain the stable Sestina document manifest.");
  const manifest = JSON.parse(encodedManifest.replace(/&quot;/gu, "\"").replace(/&amp;/gu, "&").replace(/&lt;/gu, "<").replace(/&gt;/gu, ">"));
  assert.equal(manifest.identity.manuscriptId, manuscriptId);
  assert.equal(manifest.identity.draftId, finalRead.manuscript.draftId);
  assert.equal(manifest.identity.revisionId, finalRead.adoption.revisionId);
  report.manuscriptExport = {
    path: manuscriptExportPath,
    bytes: exportedDocx.byteLength,
    digest: sha256(exportedDocx),
    identity: manifest.identity,
    anchorCount: manifest.anchors.length,
  };
  await checkpoint("adopted-structured-manuscript-docx-exported");

  roundPanel = await openRound(report.roundCandidateId);
    await clickExact(roundPanel, "查看完整矩阵与回复预览");
  const matrixExportPath = join(output, "意见处置矩阵.md");
  await exportDownload(roundPanel, "导出矩阵 Markdown", matrixExportPath);
  const replyMaterials = await command("materials");
  const replyArtifact = replyMaterials.artifacts.flatMap((artifact) =>
    artifact.revisions.map((revision) => ({ artifactId: artifact.id, revision })),
  ).find((entry) =>
    entry.revision.managedMaterial?.opinions?.kind === "replies" &&
    entry.revision.managedMaterial.opinions.roundCandidateId === report.roundCandidateId,
  );
  assert.ok(replyArtifact, "A formally adopted reply artifact must exist.");
  const replyExportPath = join(output, "正式采纳的逐条回复.md");
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, replyExportPath);
  await roundPanel.getByLabel("选择已采纳回复版本", { exact: true }).selectOption(
    replyArtifact.artifactId + "\u001f" + replyArtifact.revision.id,
  );
  await clickExact(roundPanel, "用桌面保存对话框导出已采纳回复");
  await expect.poll(async () => { try { return (await readFile(replyExportPath)).length; } catch { return 0; } }, { timeout: 120_000 }).toBeGreaterThan(0);
  const exportedReply = await readFile(replyExportPath, "utf8");
  assert.ok(exportedReply.includes(report.revisionAdoption.receiptId));
  assert.match(exportedReply, /unaccepted|未采纳|not.*adopt/iu);
  assert.match(exportedReply, /deferred|暂缓/iu);
  report.replyExport = {
    path: replyExportPath,
    bytes: Buffer.byteLength(exportedReply),
    digest: sha256(Buffer.from(exportedReply)),
    replyArtifactId: replyArtifact.artifactId,
    replyRevisionId: replyArtifact.revision.id,
  };
  report.matrixExport = { path: matrixExportPath, bytes: (await stat(matrixExportPath)).size, digest: sha256(await readFile(matrixExportPath)) };
  report.reopenedFormalManuscript = {
    draftId: finalRead.manuscript.draftId,
    revisionId: finalRead.adoption.revisionId,
    receiptId: finalRead.adoption.receiptId,
  };
  report.passed = report.errors.length === 0 && report.cleanupErrors.length === 0;
  await checkpoint("passed");
};

try {
  await main();
} catch (error) {
  report.failure = String(error?.stack ?? error);
  report.errors.push(report.failure);
  report.passed = false;
  report.failureView = await page?.evaluate(() => ({
    url: window.location.href,
    title: document.title,
    body: document.body?.innerText.slice(-12_000) ?? "",
    alerts: [...document.querySelectorAll("[role=alert]")].map((element) => element.textContent ?? ""),
  })).catch((failure) => ({ inspectionError: String(failure) }));
  if (page && app) await screenshot("failure-state-" + report.stage).catch(() => {});
  await checkpoint("failed");
} finally {
  await shutdown();
  sessionDiagnostics.finishedAt = new Date().toISOString();
  sessionDiagnostics.rendererErrorCount = sessionDiagnostics.rendererPageErrors.length + sessionDiagnostics.rendererConsoleErrors.length;
  sessionDiagnostics.electronErrorCount = (sessionDiagnostics.stderr.match(/\b(?:ERROR|UnhandledPromiseRejection|ERR_FAILED)\b/gu) ?? []).length;
  sessionDiagnostics.exit = report.processShutdowns.at(-1) ?? null;
  report.desktopSessions.push(sessionDiagnostics);
  if (report.cleanupErrors.length) report.passed = false;
  await writeFile(reportPath, JSON.stringify(report, null, 2));
}
if (!report.passed) process.exitCode = 1;
process.stdout.write("report=" + reportPath + "\n");
