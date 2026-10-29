import { _electron, expect as baseExpect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { once } from "node:events";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Worker } from "node:worker_threads";

// Uses a separately copied synthetic project; the allowed actions below never
// create or start a Run. All mutations are made through the built interface.
const root = resolve(import.meta.dirname, "../..");
const finalFlow = process.argv.includes("--final");
const recoverReviewId = process.argv.find(value => value.startsWith("--recover-review="))?.slice("--recover-review=".length);
const area = resolve(process.argv.find(value => value.startsWith("--area="))?.slice(7) ?? join(root, ".tmp/agent-cycle/manuscript-revision-delivery-20261029", ...(finalFlow ? ["final"] : [])));
const project = join(area, "合成返修交付项目"), output = join(area, "交付样例"), profile = join(area, "profile"), reportPath = join(area, "report.json");
const manuscriptId = "rman_5W3C884EPJVEQYK24C7DSDDTJX", historicalReportId = "mat_971351379a47f3db734f24840b823ad8", comparisonReportId = "mat_3f1b0cdaf393977330eb0c662ce5238c";
const oldReportId = finalFlow ? comparisonReportId : historicalReportId, newReportId = finalFlow ? "mat_79d6d44678d2d9e64838d862eb6772d2" : comparisonReportId;
const roundId = "mat_5e7b397e54c64d087df09daf18425be1", selectedReply = "rrev_67NRVN9J4HFK5JREY8N0MZMEDJ";
const marker = "作者补充：这是合成示例的独立解释；研究有效性仍由作者判断。";
const reportMarker = "作者改写：旧复现说明中的统计结果只用于说明规则，不证明科学解释。";
const expect = baseExpect.configure({ timeout: 45_000 });
const require = createRequire(join(root, "apps/desktop/package.json"));
const { unzipSync } = createRequire(join(root, "packages/core/package.json"))("fflate");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
assert.ok((await stat(join(project, ".sestina", "state.sqlite"))).isFile(), "synthetic_copy_required");
await mkdir(output, { recursive: true });
const report = await readFile(reportPath, "utf8").then(JSON.parse, () => ({ passed: false, area, project, output, stage: "new", screenshots: [], pids: [], errors: [], externalRequests: [], appearance: [] }));
if (report.failure) { (report.previousFailures ??= []).push({ stage: report.stage, failure: report.failure }); delete report.failure; }
const checkpoint = async stage => { report.stage = stage; await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n"); process.stdout.write(`${stage}\n`); };
let app, page;
const reads = new Set(["manuscripts", "manuscript_read", "manuscript_check_updates", "manuscript_export_projection", "manuscript_handoff_preview", "workflow_opinions_list", "workflow_opinions_read", "workflow_opinions_delivery_choices", "reproduction_report", "agent_list", "read"]);
const read = async (action, input) => {
  assert.ok(reads.has(action), `read_only_action_required:${action}`);
  for (let attempt = 0; attempt < 25; attempt++) {
    const result = await page.evaluate(async ({ action, input }) => {
      const session = (await window.sestinaDesktop.methods.kernelStatus()).value;
      return window.sestinaDesktop.commands[action]({ action, projectId: session.projectId, sessionGeneration: session.sessionGeneration, ...(action === "read" ? { reviewId: input } : input ? { input } : {}) });
    }, { action, input });
    if (result.ok) return result.value;
    if (result.error.code !== "confirmation_in_progress") throw Error(JSON.stringify(result.error));
    await new Promise(resolveWait => setTimeout(resolveWait, 100));
  }
  throw Error(`confirmation_did_not_settle:${action}`);
};
const launch = async () => {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  app = await _electron.launch({ executablePath: require("electron"), chromiumSandbox: true, args: [join(root, "apps/desktop"), `--user-data-dir=${profile}`, "--force-device-scale-factor=1"], env });
  report.pids.push({ pid: app.process().pid, startedAt: new Date().toISOString(), profile });
  app.process().stderr?.on("data", chunk => { report.mainStderr = ((report.mainStderr ?? "") + String(chunk)).slice(-16000); });
  app.process().stdout?.on("data", chunk => { report.mainStdout = ((report.mainStdout ?? "") + String(chunk)).slice(-16000); });
  page = await app.firstWindow(); page.setDefaultTimeout(30_000);
  page.on("pageerror", error => report.errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") (report.consoleErrors ??= []).push(message.text()); });
  page.on("request", request => { if (/^https?:/u.test(request.url())) report.externalRequests.push(request.url()); });
  try { await page.waitForFunction(() => Boolean(window.sestinaDesktop)); }
  catch (error) {
    report.startup = { url: page.url(), title: await page.title().catch(() => ""), body: await page.locator("body").innerText().catch(() => ""), consoleErrors: report.consoleErrors ?? [] };
    await page.screenshot({ path: join(area, "startup-failure.png") }).catch(() => {});
    throw error;
  }
  await page.getByRole("button", { name: "中文", exact: true }).click();
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect(page.getByRole("button", { name: "研究任务", exact: true })).toBeVisible({ timeout: 90_000 });
};
const shutdown = async () => {
  if (!app) return;
  const current = app; app = undefined;
  await current.evaluate(({ app: instance }) => instance.exit(0)).catch(() => {});
  await current.close().catch(() => {});
};
const shot = async (name, target = page) => {
  await target.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const png = await app.evaluate(async ({ BrowserWindow }, url) => (await BrowserWindow.getAllWindows().find(win => win.webContents.getURL() === url).capturePage()).toPNG().toString("base64"), target.url());
  const path = join(area, `${name}.png`); await writeFile(path, Buffer.from(png, "base64"));
  if (!report.screenshots.includes(path)) report.screenshots.push(path);
};
const trusted = async trigger => {
  const pending = app.waitForEvent("window"); await trigger(); const modal = await pending;
  await modal.waitForURL(/trusted-preview\.html$/);
  await expect(modal.locator("pre")).toContainText("append_revision");
  await shot("manuscript-review-confirmation", modal);
  await modal.locator("#confirm").click(); await expect.poll(() => modal.isClosed()).toBe(true);
};
const panel = () => page.getByRole("region", { name: /^(研究稿件|Research manuscript)$/ });
const handoff = () => panel().locator(".manuscript-handoff-section");
const current = () => read("manuscript_read", { manuscriptId });
const blocks = document => document.sections.flatMap(section => section.blocks);
const openManuscript = async () => {
  await page.getByRole("button", { name: "研究稿件", exact: true }).click();
  const entry = (await read("manuscripts")).manuscripts.find(item => item.manuscriptId === manuscriptId); assert.ok(entry);
  await panel().locator(".manuscript-list").getByRole("button", { name: entry.title, exact: true }).click();
  await expect(panel().getByRole("heading", { name: "章节结构", exact: true })).toBeVisible();
};
const opinions = () => page.getByRole("region", { name: /^(意见处理与逐条回复|Opinion handling and point-by-point replies)$/ });
const workspace = () => read("workflow_opinions_read", { candidateId: roundId });
const openOpinions = async () => {
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  const region = opinions(), details = region.locator(":scope > details");
  if (!(await details.evaluate(element => element.open))) await details.locator(":scope > summary").click();
  await region.getByLabel("重新打开已保存轮次", { exact: true }).selectOption(roundId);
  await region.getByRole("button", { name: "打开意见处置矩阵", exact: true }).click();
  await expect(region.locator(".opinion-item").first()).toBeVisible();
};
const approveMaterialReview = async label => {
  await expect.poll(() => new URL(page.url()).pathname).toMatch(/\/project\/reviews\/[^/]+$/);
  const reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1));
  const review = await read("read", reviewId), effect = review.review.effectDraft?.payload ?? review.review.effectDraft;
  const pending = app.waitForEvent("window");
  await page.getByRole("button", { name: "确认并保存", exact: true }).click();
  const modal = await pending; await modal.waitForURL(/trusted-preview\.html$/);
  await expect(modal.locator("pre")).toContainText(effect.kind); await shot(label, modal);
  await modal.locator("#confirm").click(); await expect.poll(() => modal.isClosed()).toBe(true);
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
};
const appearance = async (name, targetSelector, { percent = 200, table = false } = {}) => {
  for (const en of [false, true]) for (const [theme, zh, english] of [["light", "浅色", "Light"], ["dark", "深色", "Dark"], ["high_contrast", "高对比", "High contrast"]]) for (const width of [1100, 1440]) {
    if (report.appearance.some(row => row.name === name && row.en === en && row.theme === theme && row.width === width)) continue;
    await page.getByRole("button", { name: en ? "EN" : "中文", exact: true }).click();
    await page.getByRole("button", { name: en ? "Appearance" : "外观", exact: true }).click();
    await page.getByRole("radio", { name: en ? english : zh, exact: true }).check();
    await page.getByRole("button", { name: en ? "Apply appearance" : "应用外观", exact: true }).click();
    await app.evaluate(({ BrowserWindow }, size) => { const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setContentSize(size, 980); }, width);
    await page.evaluate(size => { document.documentElement.style.fontSize = `${size}%`; }, percent);
    const target = page.locator(targetSelector).first(); await expect(target).toBeVisible();
    let tableKeyboard = null;
    const control = table ? target : target.locator('input,button,select,textarea,[tabindex="0"]').first();
    if (await control.count()) {
      await control.focus();
      const before = await control.evaluate(element => element === document.activeElement);
      await page.keyboard.press("Tab"); await page.keyboard.press("Shift+Tab");
      assert.ok(before && await control.evaluate(element => element === document.activeElement), `keyboard_focus:${name}:${en}:${theme}:${width}`);
      await page.locator(":focus").scrollIntoViewIfNeeded();
      if (table) {
        await target.evaluate(element => { element.scrollLeft = 0; });
        const canScroll = await target.evaluate(element => element.scrollWidth > element.clientWidth + 1);
        await page.keyboard.press("ArrowRight");
        if (canScroll) await expect.poll(() => target.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
        tableKeyboard = { canScroll, arrowScroll: await target.evaluate(element => element.scrollLeft) };
      }
    }
    await target.evaluate(element => { const header = document.querySelector(".app-chrome"), offset = header?.getBoundingClientRect().height ?? 0; window.scrollBy(0, element.getBoundingClientRect().top - offset - 16); });
    const size = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, fontSize: getComputedStyle(document.documentElement).fontSize, focused: document.activeElement !== document.body }));
    assert.ok(size.scrollWidth <= size.clientWidth + 2 && Number.parseFloat(size.fontSize) >= percent * 0.16 && size.focused, `layout_or_focus:${name}:${en}:${theme}:${width}`);
    await shot(`${name}-${en ? "en" : "zh"}-${theme}-${width}-${percent}`); report.appearance.push({ name, en, theme, width, percent, tableKeyboard, ...size });
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  }
  await page.getByRole("button", { name: "中文", exact: true }).click();
};
const saveFile = async (button, filePath) => {
  if (await stat(filePath).then(value => value.isFile(), () => false)) return;
  await app.evaluate(({ dialog }, value) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: value }); }, filePath);
  await handoff().getByRole("button", { name: button, exact: true }).click();
  await expect.poll(() => stat(filePath).then(value => value.size, () => 0), { timeout: 120_000 }).toBeGreaterThan(100);
};

try {
  await launch();
  const runs = await read("agent_list"); report.runIdsBefore ??= runs.map(run => run.id).sort();
  assert.equal(report.runIdsBefore.length, 2);
  assert.equal((await read("reproduction_report", { reportId: oldReportId })).verified, true);
  assert.equal((await read("reproduction_report", { reportId: newReportId })).verified, true);
  await openManuscript();
  let view = await current();
  if (!report.original) {
    assert.equal(view.manuscript.selection.reproductionReportId, oldReportId); assert.ok(view.adoption);
    report.original = view; await checkpoint("original-adopted-version-verified");
  }
  const originalBlocks = blocks(report.original.manuscript), originalReportBlock = originalBlocks.find(block => block.reproductionReportId === oldReportId), discussion = report.original.manuscript.sections.find(section => section.kind === "discussion")?.blocks[0];
  assert.ok(originalReportBlock && discussion);
  if (!report.edited) {
    const discussionNow = blocks(view.manuscript).find(block => block.id === discussion.id)?.text ?? "";
    const needsEdit = finalFlow ? (discussionNow.match(/作者原文应在选择性更新时保留。/gu)?.length ?? 0) > 1 : !discussionNow.includes(marker);
    if (needsEdit) {
      const discussionField = panel().locator(".manuscript-block").filter({ hasText: discussion.id }).getByLabel("作者可编辑文字", { exact: true });
      const cleaned = discussionNow.replace(/(?: 作者原文应在选择性更新时保留。){2,}/gu, " 作者原文应在选择性更新时保留。");
      await discussionField.fill(cleaned.includes(marker) ? cleaned : `${cleaned}\n\n${marker}`);
      if (!finalFlow) {
        const reproductionField = panel().locator(".manuscript-block").filter({ hasText: originalReportBlock.id }).getByLabel("作者可编辑文字", { exact: true });
        await reproductionField.fill(`${originalReportBlock.text}\n\n${reportMarker}`);
      }
      await panel().getByRole("button", { name: "保存稿件草稿", exact: true }).click();
      await expect.poll(async () => (await current()).manuscript.draftId).not.toBe(view.manuscript.draftId);
    }
    view = await current(); assert.ok(blocks(view.manuscript).find(block => block.id === originalReportBlock.id)?.text.includes(reportMarker));
    report.edited = view; await checkpoint("author-edits-saved");
  }
  if (!report.updated) {
    view = await current();
    if (view.manuscript.selection.reproductionReportId !== newReportId) {
      await panel().getByRole("button", { name: "检查直接来源变化", exact: true }).click();
      const preview = panel().locator(".manuscript-update-preview"); await expect(preview).toBeVisible();
      await preview.locator(".manuscript-source-option").filter({ hasText: newReportId }).getByRole("radio").check();
      await preview.getByRole("button", { name: "预览所选复现报告变化", exact: true }).click();
      await expect(preview.getByLabel("复现作者文字处理", { exact: true })).toBeVisible();
      await expect(preview).toContainText(oldReportId); await expect(preview).toContainText(newReportId);
      const comparison = (await read("manuscript_check_updates", { manuscriptId, draftId: view.manuscript.draftId, reproductionReportId: newReportId })).sourceChanges.find(change => change.kind === "reproduction" && change.reproductionComparison);
      assert.ok(comparison); assert.equal(comparison.reproductionComparison.old.reportId, oldReportId); assert.equal(comparison.reproductionComparison.new.reportId, newReportId);
      if (finalFlow) {
        assert.equal(comparison.reproductionComparison.old.contractId, comparison.reproductionComparison.new.contractId);
        assert.notEqual(comparison.reproductionComparison.old.markdown, comparison.reproductionComparison.new.markdown);
      } else {
        assert.notEqual(comparison.reproductionComparison.old.contractId, comparison.reproductionComparison.new.contractId);
        assert.ok(comparison.reproductionComparison.targets.some(target => target.changedFields.includes("target") || target.changedFields.includes("comparison")));
      }
      assert.ok(comparison.blocks.some(block => block.blockId === originalReportBlock.id && block.reproductionConflict.authorEdited));
      report.updateComparison = comparison; await checkpoint(finalFlow ? "readable-report-version-previewed" : "cross-contract-report-change-previewed");
      if (!finalFlow) await appearance("reproduction-update", ".manuscript-update-preview");
      await preview.getByLabel("复现作者文字处理", { exact: true }).selectOption(finalFlow ? "replace" : "keep");
      const confirm = preview.getByRole("checkbox", { name: /关系尚不明确/ }); if (await confirm.count()) await confirm.check();
      await preview.getByRole("group", { name: "选择局部更新范围", exact: true }).getByLabel(new RegExp(originalReportBlock.id)).check();
      await preview.getByRole("button", { name: "只更新所选块／凭据", exact: true }).click();
      await expect.poll(async () => (await current()).manuscript.selection.reproductionReportId).toBe(newReportId);
    }
    view = await current(); const updatedBlock = blocks(view.manuscript).find(block => block.id === originalReportBlock.id);
    assert.equal(view.manuscript.manuscriptId, manuscriptId); assert.equal(updatedBlock.reproductionReportId, newReportId);
    if (finalFlow) {
      assert.equal(updatedBlock.text, (await read("reproduction_report", { reportId: newReportId })).markdown);
      assert.equal(updatedBlock.basis, "reproduction_report"); assert.equal(updatedBlock.updateStatus, "review_required");
    } else {
      assert.ok(updatedBlock.text.includes(reportMarker)); assert.equal(updatedBlock.basis, "author_claim");
      assert.equal(updatedBlock.updateStatus, "needs_calibration"); assert.equal(updatedBlock.bindingStatus, "needs_calibration");
    }
    assert.ok(blocks(view.manuscript).find(block => block.id === discussion.id).text.includes(marker));
    for (const block of blocks(report.edited.manuscript).filter(block => block.id !== originalReportBlock.id)) assert.deepEqual(blocks(view.manuscript).find(item => item.id === block.id), block);
    report.updated = view; await checkpoint("selected-reproduction-updated-in-same-manuscript");
  }
  if (!report.adopted) {
    view = await current();
    if (view.manuscript.draftId !== report.updated.manuscript.draftId) throw Error("updated_draft_unavailable");
    if (!view.adoption) {
      await panel().getByLabel("采纳理由", { exact: true }).fill(finalFlow ? "作者明确选择可读报告原文替换已改写块，历史稿和作者独立解释保留。" : "保留作者改写并将选中报告绑定新版本，需校准的文字仍由作者复核。");
      await panel().getByRole("button", { name: "准备正式采纳 Review", exact: true }).click();
      await page.waitForURL(/\/project\/reviews\/[^/]+$/);
      await trusted(() => page.getByRole("button", { name: "确认并保存", exact: true }).click());
      await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
      await openManuscript();
    }
    view = await current(); assert.ok(view.adoption); assert.notEqual(view.adoption.revisionId, report.original.adoption.revisionId);
    report.adopted = view; await checkpoint("updated-manuscript-review-adopted");
  }
  if (finalFlow && !report.finalReply) {
    await openOpinions();
    let round = await workspace();
    const targetId = "target-87b55768-969b-4113-b4c0-16924dcc57ef";
    const item = round.round.items.find(entry => entry.reproductionRefs?.some(ref => ref.reportId === comparisonReportId && ref.targetId === targetId));
    assert.ok(item, "current_comparison_target_missing");
    let changed = false;
    if (!item.reproductionRefs.some(ref => ref.reportId === historicalReportId && ref.targetId === targetId)) {
      const field = opinions().locator(".opinion-item").filter({ hasText: item.id });
      await field.getByLabel("选择已采纳复现报告的比较项", { exact: true }).selectOption(JSON.stringify([historicalReportId, targetId]));
      await field.getByRole("button", { name: "添加此复现比较项", exact: true }).click(); changed = true;
    }
    const repeated = "作者补充：保留确切历史快照与未完成事项。";
    for (const response of round.round.responses) {
      const pieces = response.text.split(repeated);
      if (pieces.length <= 2) continue;
      const withoutDuplicates = `${pieces[0]}${repeated}${pieces.slice(1).join("").replace(/^(?:\s*\n)+/u, "\n\n")}`.trim();
      const field = opinions().locator(".opinion-responses > fieldset").filter({ hasText: response.itemIds.join(", ") });
      await field.getByLabel("作者逐条回复", { exact: true }).fill(withoutDuplicates); changed = true;
    }
    if (changed) {
      const beforeDraft = round.draftId;
      await opinions().getByRole("button", { name: "保存回复草稿并预览", exact: true }).click();
      await expect.poll(async () => (await workspace()).draftId).not.toBe(beforeDraft);
    }
    round = await workspace();
    const actualItem = round.round.items.find(entry => entry.id === item.id);
    for (const reportId of [historicalReportId, comparisonReportId]) assert.ok(actualItem.reproductionRefs.some(ref => ref.reportId === reportId && ref.targetId === targetId));
    for (const response of round.round.responses) assert.ok(response.text.split(repeated).length <= 2);
    await checkpoint("author-selected-old-and-new-same-target");
    for (const response of round.round.responses.filter(entry => entry.selected && entry.staleReasons.length)) {
      const field = opinions().locator(".opinion-responses > fieldset").filter({ hasText: response.itemIds.join(", ") });
      await field.getByLabel("本条回复依据复核理由（必填）", { exact: true }).fill(`明确核对同一目标的历史事前报告 ${historicalReportId}（容差0.0001）与事后报告 ${comparisonReportId}（零容差）；两者用于前后比较，原始执行结果未改变。其余未完成事项按原状态保留。`);
      await field.getByRole("button", { name: "仅复核此条回复的当前依据", exact: true }).click();
      await expect.poll(async () => (await workspace()).round.responses.find(entry => entry.id === response.id).staleReasons.length).toBe(0);
    }
    round = await workspace();
    assert.ok(round.round.responses.filter(entry => entry.selected).every(entry => entry.staleReasons.length === 0));
    await checkpoint("comparison-bases-reviewed-explicitly");
    let available = await read("workflow_opinions_delivery_choices", { candidateId: roundId });
    let matrix = available.matrices.find(entry => entry.draftCandidateId === round.draftId);
    if (!matrix && recoverReviewId) {
      const pending = await read("read", recoverReviewId);
      const envelope = JSON.parse(pending.review.intake.envelope.suggestion);
      assert.equal(envelope.kind, "opinion_matrix"); assert.equal(envelope.roundCandidateId, roundId); assert.equal(envelope.draftCandidateId, round.draftId);
      await page.getByRole("link", { name: "今日 / 审议", exact: true }).click();
      const pendingSection = page.locator("section").filter({ has: page.getByRole("heading", { name: "待处理审议", exact: true }) });
      await expect(pendingSection.getByRole("button", { name: "继续审议", exact: true })).toHaveCount(1);
      await pendingSection.getByRole("button", { name: "继续审议", exact: true }).click();
      await expect.poll(() => new URL(page.url()).pathname).toBe(`/project/reviews/${recoverReviewId}`);
      await approveMaterialReview("final-opinion-matrix-review-recovered");
      await openOpinions(); round = await workspace();
      available = await read("workflow_opinions_delivery_choices", { candidateId: roundId });
      matrix = available.matrices.find(entry => entry.draftCandidateId === round.draftId);
    }
    if (!matrix) {
      await opinions().getByRole("button", { name: "查看完整矩阵与回复预览", exact: true }).click();
      await opinions().getByLabel("矩阵采纳理由", { exact: true }).fill("明确保留同一目标的事前与事后规则比较，保留未执行和待判断状态。");
      await opinions().getByRole("button", { name: "将矩阵送入正式审议", exact: true }).click();
      await approveMaterialReview("final-opinion-matrix-review");
      await openOpinions(); round = await workspace();
      available = await read("workflow_opinions_delivery_choices", { candidateId: roundId });
      matrix = available.matrices.find(entry => entry.draftCandidateId === round.draftId);
    }
    assert.ok(matrix, "adopted_matrix_for_current_round_required");
    report.finalMatrix = matrix; await checkpoint("reviewed-matrix-adopted");
    let reply = available.replies.find(entry => entry.draftCandidateId === round.draftId && entry.matrix.revisionId === matrix.revisionId);
    if (!reply) {
      await opinions().getByLabel("本次回复依据的正式采纳矩阵", { exact: true }).selectOption(`${matrix.artifactId}:${matrix.revisionId}:${matrix.receiptId}`);
      await opinions().getByLabel("回复采纳理由", { exact: true }).fill("采纳作者逐条说明和明确复核的新旧比较依据，不代替研究者判断。");
      await opinions().getByRole("button", { name: "将所选逐条回复送入正式审议", exact: true }).click();
      await approveMaterialReview("final-point-by-point-reply-review");
      await openOpinions(); round = await workspace();
      available = await read("workflow_opinions_delivery_choices", { candidateId: roundId });
      reply = available.replies.find(entry => entry.draftCandidateId === round.draftId && entry.matrix.revisionId === matrix.revisionId);
    }
    assert.ok(reply, "adopted_reply_for_reviewed_matrix_required");
    report.finalReply = reply; await checkpoint("reviewed-reply-adopted");
    await openManuscript();
  }
  await handoff().getByRole("button", { name: "读取已采纳版本", exact: true }).click();
  await handoff().getByLabel("选择稿件采纳版本", { exact: true }).selectOption(report.adopted.manuscript.draftId);
  await handoff().getByLabel("返修意见轮", { exact: true }).selectOption(roundId);
  await handoff().getByRole("button", { name: "读取正式回复与矩阵", exact: true }).click();
  const choices = await read("workflow_opinions_delivery_choices", { candidateId: roundId });
  const reply = choices.replies.find(item => item.revisionId === (finalFlow ? report.finalReply.revisionId : selectedReply)); assert.ok(reply);
  const matrix = choices.matrices.find(item => item.revisionId === reply.matrix.revisionId && item.receiptId === reply.matrix.receiptId); assert.ok(matrix);
  const wrong = choices.matrices.find(item => item.revisionId !== matrix.revisionId); assert.ok(wrong, "a_distinct_historical_matrix_is_required");
  const identity = { manuscriptId, draftId: report.adopted.manuscript.draftId, artifactId: report.adopted.adoption.artifactId, revisionId: report.adopted.adoption.revisionId };
  await read("manuscript_export_projection", identity);
  let wrongMatrixError;
  try {
    await read("manuscript_handoff_preview", { ...identity, attachments: [], revisionDelivery: { replies: { artifactId: reply.artifactId, revisionId: reply.revisionId, receiptId: reply.receiptId }, matrix: { artifactId: wrong.artifactId, revisionId: wrong.revisionId, receiptId: wrong.receiptId }, reportIds: [] } });
  } catch (error) { wrongMatrixError = String(error); }
  assert.ok(wrongMatrixError, "mismatched_matrix_not_rejected");
  assert.ok(wrongMatrixError.includes("revision_delivery_matrix_mismatch"), wrongMatrixError);
  report.wrongMatrixDiagnostic = wrongMatrixError; process.stdout.write(`wrong-matrix-diagnostic ${wrongMatrixError}\n`);
  if (process.argv.includes("--diagnose-mismatch")) { await checkpoint("mismatch-diagnostic-complete"); throw Error("diagnostic_complete"); }
  await handoff().getByLabel("正式逐条回复版本", { exact: true }).selectOption(reply.revisionId);
  await handoff().getByLabel("对应意见矩阵版本", { exact: true }).selectOption(wrong.revisionId);
  await handoff().getByRole("button", { name: "读取导出内容与限制", exact: true }).click();
  await expect(panel().getByRole("alert")).toContainText("所选回复实际引用的矩阵与所选矩阵不一致");
  report.rejectedMatrix = { reply: reply.revisionId, wrong: wrong.revisionId, correct: matrix.revisionId };
  await checkpoint("mismatched-reply-matrix-rejected");
  await handoff().getByLabel("对应意见矩阵版本", { exact: true }).selectOption(matrix.revisionId);
  await handoff().getByRole("button", { name: "读取导出内容与限制", exact: true }).click();
  await expect(handoff().getByRole("region", { name: "统一返修版本核验", exact: true })).toBeVisible();
  const reportIds = finalFlow ? [historicalReportId, comparisonReportId, newReportId] : [oldReportId, newReportId];
  for (const reportId of reportIds) {
    await expect(handoff().getByLabel(`纳入复现报告 ${reportId}`, { exact: true })).toBeVisible();
    await handoff().getByLabel(`纳入复现报告 ${reportId}`, { exact: true }).check();
  }
  await handoff().getByRole("button", { name: "读取导出内容与限制", exact: true }).click();
  const verification = handoff().getByRole("region", { name: "统一返修版本核验", exact: true });
  for (const reportId of reportIds) await expect(verification).toContainText(reportId);
  await appearance("revision-delivery-selection", ".manuscript-handoff-section");
  await appearance("revision-delivery-controls", '.manuscript-handoff-section fieldset[aria-label="完整返修交付组合"], .manuscript-handoff-section fieldset[aria-label="Revision delivery selection"]');
  await appearance("revision-delivery-evidence", 'section[aria-label="统一返修版本核验"], section[aria-label="Unified revision version verification"]');
  await appearance("selected-opinions-100", '[role="region"][aria-label="所选意见表"], [role="region"][aria-label="Selected opinions table"]', { percent: 100, table: true });
  await appearance("selected-opinions-200", '[role="region"][aria-label="所选意见表"], [role="region"][aria-label="Selected opinions table"]', { percent: 200, table: true });
  await handoff().getByRole("button", { name: "生成所选格式", exact: true }).click();
  await expect(handoff().getByRole("region", { name: "冻结导出预览", exact: true })).toBeVisible({ timeout: 120_000 });
  await shot("frozen-revision-delivery-preview");
  const paths = { docx: join(output, "返修稿件.docx"), pdf: join(output, "返修稿件.pdf"), zip: join(output, "完整返修交付包.zip") };
  await saveFile("保存 DOCX", paths.docx); await saveFile("保存 PDF", paths.pdf); await saveFile("保存包含所选格式的交接包", paths.zip);
  const archive = unzipSync(await readFile(paths.zip)), names = Object.keys(archive).sort();
  for (const name of ["研究稿件.md", "研究稿件.docx", "研究稿件.pdf", "逐条回复.md", "意见处置矩阵.md", "意见处置矩阵.json", "来源与运行索引.json", "返修来源与版本索引.json"]) assert.ok(archive[name], `missing_delivery_file:${name}`);
  assert.equal(hash(archive["研究稿件.docx"]), hash(await readFile(paths.docx)));
  assert.equal(hash(archive["研究稿件.pdf"]), hash(await readFile(paths.pdf)));
  assert.equal(names.filter(name => name.startsWith("复现依据/") && name.endsWith(".md")).length, reportIds.length);
  assert.equal(names.filter(name => name.startsWith("复现依据/") && name.endsWith(".json")).length, reportIds.length);
  assert.ok(!names.some(name => /reproduction\.json|statistics\.json|\.csv$|\.ipynb$|\.py$/i.test(name)), "unselected_analysis_material_in_package");
  const index = JSON.parse(Buffer.from(archive["返修来源与版本索引.json"]).toString("utf8"));
  assert.equal(index.manuscript.manuscriptId, manuscriptId); assert.equal(index.manuscript.draftId, report.adopted.manuscript.draftId);
  assert.equal(index.replies.revisionId, reply.revisionId); assert.equal(index.matrix.revisionId, matrix.revisionId);
  assert.deepEqual([...index.itemIds].sort(), [...reply.itemIds].sort());
  assert.ok(index.selectedItems.some(item => item.workStatus === "not_started"));
  for (const file of index.files) { assert.ok(archive[file.path], file.path); assert.equal(archive[file.path].length, file.bytes); assert.equal(hash(archive[file.path]), file.digest); }
  assert.ok(index.reports.some(item => item.reportId === historicalReportId && item.included && item.purposes.includes("opinion_comparison")));
  assert.ok(index.reports.some(item => item.reportId === comparisonReportId && item.included && item.purposes.includes("opinion_comparison")));
  assert.ok(index.reports.some(item => item.reportId === newReportId && item.included && item.purposes.includes("manuscript")));
  const manuscriptText = Buffer.from(archive["研究稿件.md"]).toString("utf8"), replyText = Buffer.from(archive["逐条回复.md"]).toString("utf8"), matrixText = Buffer.from(archive["意见处置矩阵.md"]).toString("utf8");
  assert.ok(manuscriptText.includes(marker) && (finalFlow ? !manuscriptText.includes(reportMarker) && manuscriptText.includes("可读复现报告") : manuscriptText.includes(reportMarker)));
  assert.ok(replyText.includes(`历史事前报告 ${historicalReportId}`) && replyText.includes(`事后报告 ${comparisonReportId}`));
  assert.ok(replyText.includes("按原绝对容差0.0001") && replyText.includes("改用零容差"));
  assert.ok(matrixText.includes(historicalReportId) && matrixText.includes(comparisonReportId));
  if (finalFlow) assert.equal((replyText.match(/作者补充：保留确切历史快照与未完成事项。/gu) ?? []).length, 2);
  const docxXml = Buffer.from(unzipSync(await readFile(paths.docx))["word/document.xml"]).toString("utf8");
  assert.ok(docxXml.includes(marker) && (finalFlow ? !docxXml.includes(reportMarker) : docxXml.includes(reportMarker)));
  const pdfWorkerPath = join(root, "apps/desktop/dist/material-parser-worker.cjs");
  const pdfWorker = new Worker(pdfWorkerPath, { workerData: { name: "返修稿件.pdf", bytes: await readFile(paths.pdf), nativeRequireBase: pdfWorkerPath, standardFontDataUrl: join(root, "apps/desktop/dist/standard_fonts") + "/" } });
  try {
    const [parsed] = await once(pdfWorker, "message"); assert.equal(parsed.ok, true);
    const compact = value => value.replace(/\s+/gu, "");
    assert.ok(compact(parsed.result.text).includes(compact(marker)) && (finalFlow ? !compact(parsed.result.text).includes(compact(reportMarker)) : compact(parsed.result.text).includes(compact(reportMarker))));
  } finally { await pdfWorker.terminate(); }
  for (const [name, path] of [["研究稿件.md", join(output, "返修稿件.md")], ["逐条回复.md", join(output, "正式逐条回复.md")], ["意见处置矩阵.md", join(output, "意见处置矩阵.md")], ["意见处置矩阵.json", join(output, "意见处置矩阵.json")]]) {
    if (!(await stat(path).then(value => value.isFile(), () => false))) await writeFile(path, archive[name], { flag: "wx" });
    assert.equal(hash(await readFile(path)), hash(archive[name]));
  }
  report.delivery = { paths, names, reply, matrix, reports: index.reports, hashes: { zip: hash(await readFile(paths.zip)), docx: hash(archive["研究稿件.docx"]), pdf: hash(archive["研究稿件.pdf"]) } };
  await checkpoint("frozen-revision-package-inspected");
  await shutdown(); await launch();
  const reopened = await current(); assert.deepEqual(reopened.manuscript, report.adopted.manuscript); assert.deepEqual(reopened.adoption, report.adopted.adoption);
  assert.deepEqual((await read("agent_list")).map(run => run.id).sort(), report.runIdsBefore);
  assert.equal(report.errors.length, 0); assert.equal(report.externalRequests.length, 0);
  report.reopened = true; report.passed = true; await checkpoint("passed");
} catch (error) {
  if (error.message !== "diagnostic_complete") {
    report.passed = false; report.failure = error.stack ?? String(error);
    if (app) await shot(`failure-${report.stage}`).catch(() => {});
    await checkpoint(`failed-${report.stage}`); throw error;
  }
} finally { await shutdown(); await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n"); }
