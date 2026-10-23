import { _electron, expect as playwrightExpect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createHash } from "node:crypto";
const expect = playwrightExpect.configure({ timeout: 30000 });

// Built desktop acceptance using the exact previously executed synthetic project.
// No model fixture or analysis execution is needed for figure authoring.
const root = resolve(import.meta.dirname, "../.."), option = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const area = resolve(option("area") ?? join(root, ".tmp/agent-cycle/windows-figures")), sourceArea = resolve(option("source-area") ?? join(root, ".tmp/agent-cycle/new/windows-preparation-Z5l5cJ"));
const project = join(area, "同一合成研究项目"), profile = join(area, "profile"), reportPath = join(area, "report.json");
await mkdir(area, { recursive: true });
try { await readFile(join(project, ".sestina/state.sqlite")); } catch { await cp(join(sourceArea, "同一合成研究项目"), project, { recursive: true, force: false, errorOnExist: true }); }
const baseline = JSON.parse(await readFile(join(sourceArea, "report.json"), "utf8"));
let report;
try { report = JSON.parse(await readFile(reportPath, "utf8")); } catch { report = { area, project, errors: [], screenshots: [], additionalPythonExecutions: 0, externalModelRequests: 0 }; }
if (report.failure) { (report.driverFailures ??= []).push({ stage: report.stage, failure: report.failure }); delete report.failure; }
const generation = "explicit-cjk-font-v2";
if (report.figureGeneration !== generation) {
  report.legacyFigures = [report.figureA, report.figureB, report.appearanceVersion].filter(Boolean);
  for (const key of ["figureA", "figureB", "appearanceVersion", "updatedFigure"]) delete report[key];
  report.figureGeneration = generation;
}
report.passed = false;
if (report.initialWithFigures && report.initialWithFigures.manuscript.sections.flatMap(section => section.blocks).filter(block => block.kind === "figure").length !== 2) delete report.initialWithFigures;
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
let app, page;
const checkpoint = async stage => { report.stage = stage; await writeFile(reportPath, JSON.stringify(report, null, 2)); process.stdout.write(`${stage}\n`); };
const read = async (action, input) => page.evaluate(async ({ action, input }) => {
  const state = (await window.sestinaDesktop.methods.kernelStatus()).value;
  const result = await window.sestinaDesktop.commands[action]({ action, projectId: state.projectId, sessionGeneration: state.sessionGeneration, ...(action === "read" ? { reviewId: input } : input === undefined ? {} : { input }) });
  if (!result.ok) throw Error(JSON.stringify(result.error));
  return result.value;
}, { action, input });
const launch = async () => {
  app = await _electron.launch({ executablePath: createRequire(join(root, "apps/desktop/package.json"))("electron"), chromiumSandbox: true, args: [join(root, "apps/desktop"), `--user-data-dir=${profile}`, "--force-device-scale-factor=1"], env });
  report.processIds ??= []; report.processIds.push(app.process().pid);
  app.process().stderr?.on("data", chunk => { report.electronStderr = `${report.electronStderr ?? ""}${chunk}`.slice(-8000); });
  page = await app.firstWindow(); page.setDefaultTimeout(90000);
  page.on("pageerror", error => report.errors.push(error.message));
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  if (await page.getByRole("button", { name: "中文", exact: true }).count()) await page.getByRole("button", { name: "中文", exact: true }).click();
};
const shutdown = async () => {
  if (!app) return;
  const current = app, processHandle = current.process(); app = undefined;
  await current.evaluate(({ app: electron }) => electron.exit(0)).catch(() => {});
  await current.close().catch(() => {});
  if (processHandle.exitCode === null) processHandle.kill();
};
const screenshot = async name => {
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const png = await app.evaluate(async ({ BrowserWindow }, url) => (await BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === url).capturePage()).toPNG().toString("base64"), page.url());
  const path = join(area, `${name}.png`); await writeFile(path, Buffer.from(png, "base64"));
  if (!report.screenshots.includes(path)) report.screenshots.push(path);
};
const pickProject = async () => {
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await expect(page.getByRole("button", { name: "研究任务", exact: true })).toBeVisible({ timeout: 90000 });
};
const adoptReview = async label => {
  await page.waitForURL(/\/project\/reviews\/[^/]+$/);
  const reviewId = decodeURIComponent(new URL(page.url()).pathname.split("/").at(-1)), review = await read("read", reviewId);
  assert.ok(["register_material", "append_revision"].includes(review.review.effectDraft.payload.kind));
  const waiting = app.waitForEvent("window");
  await page.getByRole("button", { name: "确认并保存", exact: true }).click();
  const modal = await waiting; await modal.waitForURL(/trusted-preview\.html$/);
  await expect(modal.locator("pre")).toContainText(review.review.effectDraft.payload.kind);
  await modal.locator("#confirm").click();
  await expect(page.getByRole("heading", { name: "保存结果", exact: true })).toBeVisible();
  await screenshot(label);
};
const appearance = async (en, theme) => {
  await page.getByRole("button", { name: en ? "EN" : "中文", exact: true }).click();
  await page.getByRole("button", { name: en ? "Appearance" : "外观", exact: true }).click();
  await page.getByRole("radio", { name: theme === "light" ? (en ? "Light" : "浅色") : theme === "dark" ? (en ? "Dark" : "深色") : (en ? "High contrast" : "高对比"), exact: true }).check();
  await page.getByRole("button", { name: en ? "Apply appearance" : "应用外观", exact: true }).click();
};
const inspectUi = async (name, ensureVisible) => {
  report.viewports ??= [];
  const target = await ensureVisible();
  for (const en of [false, true]) for (const theme of ["light", "dark", "high_contrast"]) {
    await appearance(en, theme);
    for (const width of [1100, 1440]) {
      await app.evaluate(({ BrowserWindow }, width) => { const window = BrowserWindow.getAllWindows()[0]; window.unmaximize(); window.setContentSize(width, 980); }, width);
      await page.waitForFunction(width => innerWidth === width, width);
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      await expect(target).toBeVisible();
      const dimensions = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, fontSize: getComputedStyle(document.documentElement).fontSize }));
      assert.ok(dimensions.scrollWidth <= dimensions.clientWidth + 2, `${name}_overflow:${JSON.stringify(dimensions)}`);
      assert.ok(Number.parseFloat(dimensions.fontSize) >= 32);
      await target.scrollIntoViewIfNeeded(); await page.keyboard.press("Tab");
      assert.ok(await page.evaluate(() => document.activeElement !== document.body));
      if (name === "figure-editor") {
        const table = target.locator(".results-figure-values");
        await table.focus(); await page.keyboard.press("ArrowRight");
        await expect.poll(() => table.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
        report.plotTableKeyboardChecked = true;
      }
      report.viewports.push({ name, en, theme, width, ...dimensions });
      if (width === 1100) {
        const visible = name === "manuscript-preview" ? target.locator(".manuscript-figure-preview").first()
          : name === "figure-editor" ? target.locator("img").first() : target;
        await visible.evaluate(element => element.scrollIntoView({ block: "start" }));
        await screenshot(`${name}-${en ? "en" : "zh"}-${theme}-200`);
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    }
  }
  await appearance(false, "light");
};
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const figurePanel = () => page.getByRole("region", { name: /^(描述性汇总图形|Descriptive summary figures)$/ });
const openFigures = async () => {
  await page.getByRole("button", { name: /^(研究任务|Research tasks)$/ }).click();
  const workflow = page.locator("details.results-workflow");
  if (!(await workflow.evaluate(element => element.open))) await workflow.locator("summary").first().click();
  await workflow.getByRole("button", { name: /^(刷新实际结果|Refresh actual results)$/ }).click();
  const panel = figurePanel(); await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: /^(读取图形草稿与已采纳版本|Load figure drafts and adopted versions)$/ }).click();
  await expect(panel.getByLabel(/^(继续编辑已保存图形草稿|Continue editing a saved figure draft)$/)).toBeVisible();
  return panel;
};
const loadFigure = async figure => {
  const panel = await openFigures();
  await panel.getByLabel(/^(从确切已采纳图形开始修改／比较|Edit or compare from an exact adopted figure)$/).selectOption(`${figure.adoption.artifactId}\u001f${figure.adoption.revisionId}`);
  await expect(panel.locator(".results-figure-preview")).toBeVisible();
  return panel;
};
const createFigure = async (slot, source, title, metric, base) => {
  // Reuse successful authoring checkpoints; every exact revision is read and
  // compared with this frozen record after the final close/reopen below.
  if (report[slot]) return report[slot];
  const panel = base ? await loadFigure(base) : await openFigures();
  if (!base) await panel.getByLabel("继续编辑已保存图形草稿", { exact: true }).selectOption("");
  if (!base || base.document.spec.sourceId !== source.sourceId) await panel.getByLabel("图形 Results 来源", { exact: true }).selectOption(source.sourceId);
  await panel.getByLabel("图形指标", { exact: true }).selectOption(metric);
  if (metric === "mean") await panel.getByRole("checkbox", { name: /^显示 ±1 样本标准差/ }).check();
  await panel.getByLabel("图形标题", { exact: true }).fill(title);
  await panel.getByLabel("图形显示精度", { exact: true }).fill(base ? "3" : "2");
  if (!base) {
    await panel.getByLabel("显示标签", { exact: false }).first().fill("A组 · 负值与正值 / Negative & positive observations");
    await panel.getByLabel("图形图注", { exact: true }).fill(metric === "mean" ? "合成数据各组均值，线段为 ±1 样本标准差；仅描述离散程度。" : "合成数据各组中位数；没有误差区间与显著性含义。");
    await panel.getByLabel("替代文本", { exact: true }).fill(`${title}。横轴为线性数值，纵轴为 A、B 与缺失组；保留各组有效值数。`);
    await panel.getByLabel("图形作者解释", { exact: true }).fill("作者说明：此合成图形用于工程验收，不代表真实研究总体；数值一致不证明解释成立。");
  }
  await panel.getByRole("button", { name: "生成／重新核对图形预览", exact: true }).click();
  if (await panel.getByRole("alert").count()) {
    report.rawPreview = await read("figures_preview", { sourceId: source.sourceId, settings: {
      sourceId: source.sourceId, metric, groups: source.statistics.groups.map((group, i) => ({ identity: group.group === null ? { kind: "missing" } : { kind: "value", value: group.group }, label: !base && i === 0 ? "A组 · 负值与正值 / Negative & positive observations" : group.group ?? "分组缺失" })),
      showSampleStandardDeviation: metric === "mean", precision: base ? 3 : 2, title,
      caption: await panel.getByLabel("图形图注", { exact: true }).inputValue(), altText: await panel.getByLabel("替代文本", { exact: true }).inputValue(), authorExplanation: await panel.getByLabel("图形作者解释", { exact: true }).inputValue(),
    } });
  }
  await expect(panel.locator(".results-figure-preview")).toContainText("可核对");
  await expect(panel.locator(".results-figure-preview img")).toBeVisible();
  await panel.locator(".results-figure-preview img").scrollIntoViewIfNeeded();
  await screenshot(`${slot}-preview`);
  await panel.getByRole("button", { name: "保存为新的不可变图形草稿版本", exact: true }).click();
  await expect(panel.getByLabel("图形采纳 Review 理由", { exact: true })).toBeVisible();
  await panel.getByLabel("图形采纳 Review 理由", { exact: true }).fill("研究者已核对确切执行、绘图数值、组身份和静态资产；作为合成工程验收正式采纳。");
  const selected = (await read("figures_list", {})).figures.filter(item => item.title === title).at(-1);
  assert.ok(selected);
  await panel.getByRole("button", { name: "准备图形正式采纳 Review", exact: true }).click();
  await adoptReview(`${slot}-adoption`);
  const adopted = await read("figures_read", { figureId: selected.figureId, draftId: selected.draftId });
  assert.ok(adopted.adoption); assert.equal(adopted.document.spec.sourceId, source.sourceId);
  assert.equal(adopted.document.spec.metric, metric);
  report[slot] = adopted; await checkpoint(`${slot}-adopted`); return adopted;
};
const openManuscript = async manuscriptId => {
  await page.getByRole("button", { name: /^(研究稿件|Research manuscript)$/ }).click();
  const panel = page.getByRole("region", { name: /^(研究稿件|Research manuscript)$/ }), catalog = await read("manuscripts"), item = catalog.manuscripts.find(item => item.manuscriptId === manuscriptId);
  report.rawManuscriptCatalog = catalog;
  assert.ok(item);
  await panel.locator(".manuscript-list").getByRole("button", { name: item.title, exact: true }).click();
  await expect(panel.getByRole("heading", { name: /^(章节结构|Sections)$/, exact: true })).toBeVisible();
  return panel;
};
const exportFigure = async (figure, stem) => {
  const panel = await loadFigure(figure);
  for (const format of ["svg", "png"]) {
    const path = join(area, `${stem}.${format}`);
    await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, path);
    await panel.getByRole("button", { name: `导出确切已采纳 ${format.toUpperCase()}`, exact: true }).click();
    await expect(panel).toContainText(`已保存并核验 · ${format.toUpperCase()}`);
    const bytes = await readFile(path); assert.equal(hash(bytes), figure.document.assets[format].digest);
    assert.equal(bytes.byteLength, figure.document.assets[format].bytes);
    report.exports ??= []; if (!report.exports.includes(path)) report.exports.push(path);
    await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: true, filePath: path }); }, path);
    await panel.getByRole("button", { name: `导出确切已采纳 ${format.toUpperCase()}`, exact: true }).click();
    await expect(panel).toContainText("已取消导出"); assert.equal(hash(await readFile(path)), hash(bytes));
  }
};

try {
  if (["visual", "manuscript-visual"].includes(option("phase"))) {
    assert.ok(report.finalManuscript?.adoption && report.handoffOutput);
    await launch(); await pickProject();
    const captureViews = async (name, target) => {
      for (const en of [false, true]) for (const theme of ["light", "dark", "high_contrast"]) {
        await appearance(en, theme);
        await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.unmaximize(); window.setContentSize(1100, 980); });
        await page.waitForFunction(() => innerWidth === 1100);
        await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
        await expect(target).toBeVisible();
        await target.evaluate(element => element.scrollIntoView({ block: "start", behavior: "instant" }));
        await expect(target).toBeInViewport();
        if (name === "manuscript-preview") {
          const path = join(area, `${name}-${en ? "en" : "zh"}-${theme}-visual-200.png`);
          await target.screenshot({ path, animations: "disabled" });
          if (!report.screenshots.includes(path)) report.screenshots.push(path);
        } else await screenshot(`${name}-${en ? "en" : "zh"}-${theme}-visual-200`);
        await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
      }
      await appearance(false, "light");
    };
    if (option("phase") === "visual") {
      const figure = await loadFigure(report.updatedFigure);
      await captureViews("figure-editor", figure.locator(".results-figure-preview img").first());
    }
    const manuscript = await openManuscript(report.manuscriptId);
    await expect(manuscript.locator(".manuscript-rendered-preview img")).toHaveCount(2);
    await captureViews("manuscript-preview", manuscript.locator(".manuscript-figure-preview").first());
    if (option("phase") === "visual") {
    await manuscript.getByRole("button", { name: "读取已采纳版本", exact: true }).click();
    await manuscript.getByLabel("选择稿件采纳版本", { exact: true }).selectOption(report.finalManuscript.manuscript.draftId);
    await manuscript.getByRole("button", { name: "生成交接包预览", exact: true }).click();
    const handoff = manuscript.locator(".manuscript-handoff-preview");
    await expect(handoff).toContainText("figure.png");
    await captureViews("manuscript-handoff", handoff.locator("section").filter({ hasText: /稿件引用的图形与追溯文件|Figures referenced by the manuscript and trace files/ }));
    const frozen = report.updatedFigure.document;
    const settings = Object.fromEntries(["sourceId", "metric", "groups", "showSampleStandardDeviation", "precision", "title", "caption", "altText", "authorExplanation"].map(key => [key, frozen.spec[key]]));
    const rerendered = await read("figures_preview", { sourceId: frozen.spec.sourceId, settings });
    assert.equal(rerendered.status, "ready"); assert.deepEqual(rerendered.assets, frozen.assets);
    const reopened = await read("manuscript_read", { manuscriptId: report.manuscriptId });
    assert.deepEqual(reopened.manuscript, report.finalManuscript.manuscript);
    for (const figure of [report.figureA, report.figureB, report.appearanceVersion, report.updatedFigure, ...(report.legacyFigures ?? [])]) {
      const exact = await read("figures_read", { artifactId: figure.adoption.artifactId, revisionId: figure.adoption.revisionId });
      assert.deepEqual(exact.document, figure.document);
    }
    assert.deepEqual((await read("agent_list")).map(run => run.id), report.runsBefore);
    report.finalBuildSmoke = true;
    }
    assert.equal(report.finalBuildSmoke, true);
    report.visualReviewComplete = true; report.passed = true; await checkpoint("complete");
  } else {
  await checkpoint("opening-existing-executed-project");
  await launch(); await pickProject();
  const sources = (await read("figures_sources", {})).sources;
  assert.equal(sources.length, 2);
  const first = sources.find(source => source.ref.runId === baseline.firstRunId), second = sources.find(source => source.ref.runId === baseline.secondRunId);
  assert.ok(first && second);
  assert.equal(first.ref.input.originalDigest, "0a87ac6b43c05dc0f9fbb927acfd0cb6a0f323f8d229ff8ef95afdd268cc6825");
  assert.equal(first.statistics.median, 2); assert.equal(second.statistics.median, 2.5);
  assert.notEqual(first.preparationCommitment.snapshotDigest, second.preparationCommitment.snapshotDigest);
  report.sources = sources;
  report.runsBefore = (await read("agent_list")).map(run => run.id);
  await checkpoint("verified-existing-sources");
  const figureA = await createFigure("figureA", first, "合成均值与样本标准差 / Synthetic group means", "mean"),
    figureB = await createFigure("figureB", first, "合成中位数 / Synthetic group medians", "median"),
    appearanceVersion = await createFigure("appearanceVersion", first, "合成均值图：仅调整标题与显示精度", "mean", figureA);
  assert.equal(appearanceVersion.document.figureId, figureA.document.figureId);
  assert.equal(appearanceVersion.document.spec.sourceId, figureA.document.spec.sourceId);
  assert.equal(appearanceVersion.document.version, figureA.document.version + 1);
  assert.deepEqual(appearanceVersion.document.plotData.points.map(point => point.rawValue), figureA.document.plotData.points.map(point => point.rawValue));
  const manuscriptId = baseline.finalManuscriptId ?? baseline.manuscriptId;
  report.manuscriptId = manuscriptId;
  let panel = await openManuscript(manuscriptId), current = await read("manuscript_read", { manuscriptId });
  if (!report.initialWithFigures) {
    report.manuscriptBaseline ??= current;
    const resultSection = current.manuscript.sections.find(section => section.kind === "results"); assert.ok(resultSection);
    await panel.getByRole("button", { name: "读取已采纳图形版本", exact: true }).click();
    for (const figure of [appearanceVersion, figureB]) {
      if (current.manuscript.sections.flatMap(section => section.blocks).some(block => block.figureRef?.revisionId === figure.adoption.revisionId)) continue;
      await panel.getByLabel("选择确切已采纳图形版本", { exact: true }).selectOption(`${figure.adoption.artifactId}\u001f${figure.adoption.revisionId}`);
      await panel.getByLabel("选择图形插入章节", { exact: true }).selectOption(resultSection.id);
      await panel.getByRole("button", { name: "插入该已采纳图形", exact: true }).click();
      await expect(panel.locator(".manuscript-figure-block img").last()).toBeVisible();
    }
    await expect(panel.locator(".manuscript-figure-block img")).toHaveCount(2);
    await expect(panel).toHaveAttribute("aria-busy", "false");
    const save = panel.getByRole("button", { name: "保存稿件草稿", exact: true });
    if (await save.isEnabled()) await save.click();
    await expect.poll(async () => (await read("manuscript_read", { manuscriptId })).manuscript.sections.flatMap(section => section.blocks).filter(block => block.kind === "figure").length).toBe(2);
    await expect(panel).toHaveAttribute("aria-busy", "false");
    current = await read("manuscript_read", { manuscriptId }); report.initialWithFigures = current;
    await checkpoint("two-figures-saved-in-existing-manuscript");
  }
  assert.equal(report.initialWithFigures.manuscript.sections.flatMap(section => section.blocks).filter(block => block.kind === "figure").length, 2);
  if (!report.figureOrderChecked) {
    const secondBlock = report.initialWithFigures.manuscript.sections.flatMap(section => section.blocks).find(block => block.figureRef?.artifactId === figureB.adoption.artifactId);
    assert.ok(secondBlock);
    await panel.getByRole("button", { name: `上移内容块 ${secondBlock.id}`, exact: true }).click();
    await expect(panel.locator(".manuscript-figure-block h3").first()).toContainText(`图 1 · ${secondBlock.figureCaption}`);
    await panel.getByRole("button", { name: `下移内容块 ${secondBlock.id}`, exact: true }).click();
    await expect(panel.locator(".manuscript-figure-block h3").last()).toContainText(`图 2 · ${secondBlock.figureCaption}`);
    await panel.getByRole("button", { name: "保存稿件草稿", exact: true }).click();
    await expect(panel).toHaveAttribute("aria-busy", "false");
    current = await read("manuscript_read", { manuscriptId });
    assert.deepEqual(current.manuscript.sections, report.initialWithFigures.manuscript.sections);
    report.initialWithFigures = current; report.figureOrderChecked = true;
    await checkpoint("figure-order-and-numbering-checked");
  }
  const updatedFigure = await createFigure("updatedFigure", second, "合成均值图：采用保留全部记录的确切结果", "mean", appearanceVersion);
  assert.equal(updatedFigure.document.figureId, figureA.document.figureId);
  assert.notEqual(updatedFigure.document.spec.source.projection.preparationCommitment.snapshotDigest, appearanceVersion.document.spec.source.projection.preparationCommitment.snapshotDigest);
  assert.equal((await read("figures_read", { figureId: figureA.document.figureId, draftId: figureA.document.draftId })).document.assets.png.digest, figureA.document.assets.png.digest);
  panel = await openManuscript(manuscriptId);
  if (!report.updatedManuscript) {
    await panel.getByRole("button", { name: "检查直接来源变化", exact: true }).click();
    const update = panel.locator(".manuscript-update-preview"); await expect(update).toBeVisible();
    const figureBlock = report.initialWithFigures.manuscript.sections.flatMap(section => section.blocks).find(block => block.figureRef?.artifactId === figureA.adoption.artifactId); assert.ok(figureBlock);
    await update.getByRole("group", { name: "选择局部更新范围", exact: true }).getByRole("checkbox", { name: new RegExp(figureBlock.id) }).check();
    await update.locator(".manuscript-source-option").filter({ hasText: updatedFigure.adoption.revisionId }).locator('input[name="update-figure"]').check();
    await screenshot("one-figure-selective-update-preview");
    await update.getByRole("button", { name: "只更新所选块／凭据", exact: true }).click();
    await expect(panel).toContainText("所选直接依赖已更新为当前草稿");
    current = await read("manuscript_read", { manuscriptId });
    const oldBlocks = report.initialWithFigures.manuscript.sections.flatMap(section => section.blocks), newBlocks = current.manuscript.sections.flatMap(section => section.blocks);
    for (const block of oldBlocks) {
      const next = newBlocks.find(item => item.id === block.id); assert.ok(next);
      if (block.id === figureBlock.id) {
        assert.equal(next.figureRef.revisionId, updatedFigure.adoption.revisionId);
        assert.equal(next.figureCaption, block.figureCaption); assert.equal(next.figureAltText, block.figureAltText); assert.equal(next.figureAuthorExplanation, block.figureAuthorExplanation);
      } else assert.deepEqual(next, block, `unselected_block_changed:${block.id}`);
    }
    report.updatedManuscript = current; await checkpoint("one-figure-updated-other-content-preserved");
  }
  current = await read("manuscript_read", { manuscriptId });
  if (!current.adoption) {
    if (current.pendingReview) await panel.getByRole("button", { name: "继续 Review", exact: true }).click();
    else {
      await panel.getByLabel("采纳理由", { exact: true }).fill("已核对真实图像与来源，仅更新第一幅图；第二幅图、作者说明和未选稿件块保留。正式采纳此合成验收稿件。");
      await panel.getByRole("button", { name: "准备正式采纳 Review", exact: true }).click();
    }
    await adoptReview("manuscript-with-figures-adoption");
    current = await read("manuscript_read", { manuscriptId });
  }
  assert.ok(current.adoption); report.finalManuscript = current;
  await exportFigure(updatedFigure, "合成均值图-已采纳"); await exportFigure(figureB, "合成中位数图-已采纳");
  await inspectUi("figure-editor", async () => { const p = await loadFigure(updatedFigure); return p.locator(".results-figure-preview"); });
  await inspectUi("manuscript-preview", async () => { const p = await openManuscript(manuscriptId); await expect(p.locator(".manuscript-rendered-preview img").first()).toBeVisible(); return p.locator(".manuscript-preview-panel"); });
  const frozen = { manuscriptId, draftId: current.manuscript.draftId, artifactId: current.adoption.artifactId, revisionId: current.adoption.revisionId, attachments: [] }, preview = await read("manuscript_handoff_preview", frozen);
  report.handoffPreview = preview;
  const ensureHandoff = async () => {
    const p = await openManuscript(manuscriptId);
    await p.getByRole("button", { name: /^(读取已采纳版本|Load adopted revisions)$/ }).click();
    await p.getByLabel(/^(选择稿件采纳版本|Choose adopted manuscript revision)$/).selectOption(current.manuscript.draftId);
    await p.getByRole("button", { name: /^(生成交接包预览|Prepare handoff preview)$/ }).click();
    await expect(p.locator(".manuscript-handoff-preview")).toContainText("figure.png"); return p.locator(".manuscript-handoff-preview");
  };
  await inspectUi("manuscript-handoff", ensureHandoff);
  panel = await ensureHandoff();
  const output = join(area, "含科研图形的研究稿件交接包.zip");
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, output);
  await panel.getByRole("button", { name: "用桌面保存对话框导出本地交接包", exact: true }).click();
  await expect(page.getByRole("region", { name: "研究稿件", exact: true })).toContainText("已保存并重新核对交接包");
  const { unzipSync } = createRequire(join(root, "packages/core/package.json"))("fflate"), archive = unzipSync(await readFile(output)), external = join(area, "项目外解包查看");
  assert.deepEqual(Object.keys(archive).sort(), preview.files.map(file => file.name).sort());
  for (const file of preview.files) {
    assert.equal(hash(archive[file.name]), file.digest); assert.equal(archive[file.name].byteLength, file.bytes);
    const path = resolve(external, file.name); assert.ok(path.startsWith(`${external}\\`) || path.startsWith(`${external}/`));
    await mkdir(dirname(path), { recursive: true }); await writeFile(path, archive[file.name]);
  }
  const markdown = Buffer.from(archive["研究稿件.md"]).toString("utf8"), index = JSON.parse(Buffer.from(archive["来源与运行索引.json"]).toString("utf8"));
  assert.equal(index.figures.length, 2); assert.equal(index.attachments.length, 0);
  for (const figure of [updatedFigure, figureB]) {
    const item = index.figures.find(item => item.figureRef.revisionId === figure.adoption.revisionId); assert.ok(item);
    assert.ok(markdown.includes(`](${item.assets.svg.path})`));
    assert.equal(item.assets.svg.digest, figure.document.assets.svg.digest); assert.equal(item.assets.png.digest, figure.document.assets.png.digest);
    assert.equal(item.source.ref.output.digest, figure.document.spec.source.ref.output.digest);
    assert.deepEqual(JSON.parse(Buffer.from(archive[item.assets.spec.path]).toString("utf8")), figure.document.spec);
    assert.deepEqual(JSON.parse(Buffer.from(archive[item.assets.plotData.path]).toString("utf8")), figure.document.plotData);
  }
  report.handoffOutput = output; report.externalFolder = external;
  // Open both real formats outside the project with no project API or renderer bridge.
  for (const file of [...report.exports, ...index.figures.flatMap(item => [join(external, item.assets.svg.path), join(external, item.assets.png.path)])]) {
    const imageInfo = await app.evaluate(async ({ BrowserWindow }, path) => {
      const view = new BrowserWindow({ width: 1480, height: 980, show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      try { await view.loadFile(path); view.showInactive(); await view.webContents.executeJavaScript("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))"); return { dimensions: await view.webContents.executeJavaScript("document.documentElement.tagName === 'svg' ? [Number(document.documentElement.getAttribute('width')), Number(document.documentElement.getAttribute('height'))] : [document.images[0]?.naturalWidth, document.images[0]?.naturalHeight]"), png: (await view.capturePage()).toPNG().toString("base64") }; }
      finally { view.destroy(); }
    }, file);
    assert.ok(imageInfo.dimensions[0] > 0 && imageInfo.dimensions[1] > 0); const capture = `${file}.opened.png`; await writeFile(capture, Buffer.from(imageInfo.png, "base64")); report.screenshots.push(capture);
  }
  await checkpoint("external-svg-png-and-handoff-verified");
  await shutdown(); await launch(); await pickProject();
  const reopened = await read("manuscript_read", { manuscriptId }); assert.deepEqual(reopened.manuscript, current.manuscript); assert.equal(reopened.adoption.revisionId, current.adoption.revisionId);
  for (const figure of [figureA, figureB, appearanceVersion, updatedFigure, ...(report.legacyFigures ?? [])]) {
    const exact = await read("figures_read", { artifactId: figure.adoption.artifactId, revisionId: figure.adoption.revisionId }); assert.deepEqual(exact.document, figure.document);
  }
  assert.deepEqual((await read("agent_list")).map(run => run.id), report.runsBefore);
  panel = await openManuscript(manuscriptId); await expect(panel.locator(".manuscript-figure-block img")).toHaveCount(2);
  await screenshot("reopened-manuscript-same-frozen-assets");
  assert.deepEqual(report.errors, []); report.passed = true; await checkpoint("complete");
  }
} catch (error) {
  report.failure = String(error.stack ?? error);
  if (page) { report.visibleFailure = (await page.locator("body").innerText().catch(() => "")).slice(-16000); await screenshot("failure").catch(() => {}); }
  process.exitCode = 1;
} finally {
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  await shutdown();
}
