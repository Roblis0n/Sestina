import { projectSection, ensureTaskWorkflow, ensureHostPanel, showTaskList, ensureMaterialMode } from "./project-navigation.mjs";
import { expect } from "@playwright/test";
import { strict as assert } from "node:assert";

const ORIGINAL_TITLE = "稿件追溯合成原文.md";
const ORIGINAL_TEXT =
  "合成原文：研究者在有限情境中通过访谈记录到改善；该观察不能证明因果。\n";

const command = async (page, action, input) =>
  page.evaluate(async ({ action, input }) => {
    const state = (await window.sestinaDesktop.methods.kernelStatus()).value;
    const result = await window.sestinaDesktop.commands[action]({
      action,
      projectId: state.projectId,
      sessionGeneration: state.sessionGeneration,
      ...(input === undefined ? {} : { input }),
    });
    if (!result.ok) throw Error(JSON.stringify(result.error));
    return result.value;
  }, { action, input });

async function importAndAdoptOriginal({ page, trustedAction, title, text }) {
  const catalog = await command(page, "materials");
  let artifact = catalog.artifacts.find((item) => item.title === title);
  if (!artifact) {
    await (await projectSection(page, "材料与来源")).click();
    await ensureMaterialMode(page, "text"); await page
      .getByLabel("名称（粘贴文本请带 .txt 或 .md）", { exact: true })
      .fill(title);
    await page.getByLabel("内容", { exact: true }).fill(text);
    await page.getByRole("button", { name: "保存候选", exact: true }).click();
    const candidate = page
      .locator(".kernel-review-list li")
      .filter({ hasText: title })
      .last();
    await candidate
      .getByRole("button", { name: "准备采纳审议", exact: true })
      .click();
    await trustedAction(
      () =>
        page.getByRole("button", { name: "确认并保存", exact: true }).click(),
      [title],
    );
    await expect(
      page.getByRole("heading", { name: "保存结果", exact: true }),
    ).toBeVisible();
    artifact = (await command(page, "materials")).artifacts.find(
      (item) => item.title === title,
    );
  }
  assert.ok(artifact, `Adopted source material not found: ${title}`);
  const source = await command(page, "material_source", {
    artifactId: artifact.id,
    revisionId: artifact.activeRevisionId,
  });
  assert.equal(source.material.name, title);
  assert.equal(source.text, text);
  assert.ok(source.fragments.length > 0);
  const firstFragment = await command(page, "material_source", {
    artifactId: artifact.id,
    revisionId: artifact.activeRevisionId,
    fragmentId: source.fragments[0].id,
  });
  assert.ok(firstFragment.text.trim());
  return {
    artifactId: artifact.id,
    revisionId: artifact.activeRevisionId,
    fragmentId: source.fragments[0].id,
    text: firstFragment.text,
    importedThisCall: !catalog.artifacts.some((item) => item.title === title),
  };
}

async function ensureSelectedPiHost({ page }) {
  await (await projectSection(page, "研究任务")).click();
  await ensureHostPanel(page);
  const detail = page
    .locator("details")
    .filter({ hasText: "外部助手接入与能力" })
    .first();
  if ((await detail.count()) && !(await detail.evaluate((node) => node.open)))
    await detail.locator("summary").click();
  let card = page.getByRole("region", { name: "Pi CLI", exact: true });
  if (!(await card.count())) {
    await page.getByRole("button", { name: "发现本机入口", exact: true }).click();
    card = page.getByRole("region", { name: "Pi CLI", exact: true });
  }
  await expect(card).toBeVisible({ timeout: 30000 });
  await expect(card).toContainText("可运行（任务须批准）", {
    timeout: 30000,
  });
  const selectHost = card.getByRole("button", {
    name: "选为任务执行 Host（需单独授权与能力核验）",
    exact: true,
  });
  if ((await selectHost.count()) && (await selectHost.isEnabled()))
    await selectHost.click();
  await page.getByLabel("请求授权方式", { exact: true }).selectOption("delegated_task");
  await page.getByLabel("累计 token 保守预留上限", { exact: true }).fill("300000");
}

async function createLiteratureTask(page) {
  await ensureTaskWorkflow(page, "literature");
  const panel = page.locator(".literature-workflow");
  await panel
    .getByLabel(
      "我确认本次选择集合、提供范围和目标；模型纳入候选不是我的既有决定",
      { exact: true },
    )
    .check();
  await panel
    .getByLabel("允许所选材料、矩阵内容及用户笔记用于本次外发", {
      exact: true,
    })
    .check();
  await panel
    .getByRole("button", { name: "核对文献任务范围", exact: true })
    .click();
  await panel
    .getByRole("button", { name: "创建文献研究任务", exact: true })
    .click();
}

async function createAndRun({ page, trustedAction, kind, expectedStatus }) {
  await expect
    .poll(
      async () =>
        (await command(page, "agent_list")).some(
          (run) => run.scope.workflow?.kind === kind,
        ),
      { timeout: 20000 },
    )
    .toBe(true);
  const run = (await command(page, "agent_list")).find(
    (item) => item.scope.workflow?.kind === kind,
  );
  assert.ok(run, `No ${kind} Run was created from the UI`);
  await trustedAction(
    () =>
      page.getByRole("button", { name: "批准任务范围", exact: true }).click(),
    [run.goal, "read_source", "save_candidate"],
  );
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect
    .poll(
      async () =>
        (Array.isArray(expectedStatus) ? expectedStatus : [expectedStatus]).includes((await command(page, "agent_read", { runId: run.id })).run.status),
      { timeout: 240000, intervals: [1000, 2000] },
    )
    .toBe(true);
  return run;
}

async function openEditor({ page, runId }) {
  const runs = await command(page, "agent_list");
  const index = runs.findIndex((run) => run.id === runId);
  assert.ok(index >= 0, `Run is not present in Research Tasks: ${runId}`);
  await (await projectSection(page, "材料与来源")).click();
  await (await projectSection(page, "研究任务")).click();
  await showTaskList(page);
  await page
    .getByRole("region", { name: "研究任务", exact: true })
    .locator(".task-browser__list > ul > li > button")
    .nth(index)
    .click();
  const result = page.locator(".literature-result");
  await result
    .getByRole("button", { name: "打开证据矩阵／综述编辑", exact: true })
    .click();
  await expect(result.locator("fieldset").first()).toBeVisible();
  return result;
}

async function readWorkflowCandidate(page, runId, kind) {
  const workflow = await command(page, "workflow_read", {
    runId,
    offset: 0,
    limit: 20,
  });
  const candidate = workflow.results.find((result) => result.kind === kind);
  assert.ok(candidate?.candidateId, `No indexed ${kind} candidate in workflow`);
  return candidate;
}

async function assertExactCitation({ page, runId, kind, original }) {
  const candidate = await readWorkflowCandidate(page, runId, kind);
  const projection = await command(page, "workflow_literature_read", {
    runId,
    candidateId: candidate.candidateId,
  });
  const citations = projection.rows.flatMap((row) => row.citations);
  const citation = citations.find(
    (item) =>
      item.sourceRef.artifactId === original.artifactId &&
      item.sourceRef.revisionId === original.revisionId &&
      item.sourceRef.fragmentId === original.fragmentId,
  );
  assert.ok(citation, `${kind} did not cite the selected original revision`);
  assert.ok(citation.quote.length > 0);
  assert.equal(
    original.text.slice(citation.start, citation.end),
    citation.quote,
    `${kind} quote does not match its original source range`,
  );
  return { candidate, projection, citation };
}

async function saveAndAdopt({ page, trustedAction, panel }) {
  await panel
    .getByRole("button", { name: "保存新版本并查看完整预览", exact: true })
    .click();
  await expect(panel.getByLabel("完整研究产物", { exact: true })).toBeVisible();
  await panel
    .getByLabel("研究产物采纳理由", { exact: true })
    .fill("采纳确切版本，保留原文版本、精确引文和范围限制。 ");
  await panel
    .getByRole("button", { name: "将研究产物送入正式审议", exact: true })
    .click();
  await trustedAction(
    () =>
      page.getByRole("button", { name: "确认并保存", exact: true }).click(),
    ["register_material"],
  );
  await expect(
    page.getByRole("heading", { name: "保存结果", exact: true }),
  ).toBeVisible();
}

/**
 * Add one locally supplied synthetic original, then use the existing Research
 * Room evidence-matrix and literature-draft workflows and their Review path.
 * `trustedAction(trigger, requiredText[])` must confirm the real native trusted
 * window; this helper does not create a second Electron app or model service.
 */
export async function addAdoptedLiteratureToManuscriptProject({
  app,
  page,
  root,
  area,
  trustedAction,
  originalTitle = ORIGINAL_TITLE,
  originalText = ORIGINAL_TEXT,
  additionalOriginals = [],
} = {}) {
  assert.ok(app && page, "Pass the running Electron app and its Research Room page");
  assert.ok(root && area, "Pass the workspace root and current test area");
  assert.equal(typeof trustedAction, "function", "Pass the native trusted-window callback");
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));

  const original = await importAndAdoptOriginal({
    page,
    trustedAction,
    title: originalTitle,
    text: originalText,
  });
  const originals = [original];
  for (const extra of additionalOriginals) originals.push(await importAndAdoptOriginal({ page, trustedAction, title: extra.title, text: extra.text }));

  await ensureSelectedPiHost({ page });
  let matrixRun = (await command(page, "agent_list")).find(run => run.scope.workflow?.kind === "evidence_matrix" && ["completed", "awaiting_user"].includes(run.status) && run.scope.materials.some(material => material.artifactId === original.artifactId && material.revisionId === original.revisionId));
  if (!matrixRun) {
    await ensureTaskWorkflow(page, "literature");
    const input = page.locator(".literature-workflow");
    if (!(await input.evaluate(element => element.open))) await input.locator("summary").first().click();
    await input.getByLabel("本次研究问题", { exact: true }).fill("改善在什么条件下成立？");
    await input
    .getByLabel("提取目标", { exact: true })
    .fill("比较语境、方法、论点、反例与缺失信息");
  await input
    .getByRole("checkbox", { name: new RegExp(`^${originalTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) })
    .check();
  await input
    .getByLabel(`用户提供范围 · ${originalTitle}`, { exact: true })
    .selectOption("full_text");
  for (const extra of additionalOriginals) {
    await input.getByRole("checkbox", { name: new RegExp(`^${extra.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }).check();
    await input.getByLabel(`用户提供范围 · ${extra.title}`, { exact: true }).selectOption(extra.scope ?? "full_text");
  }
  await createLiteratureTask(page);

    matrixRun = await createAndRun({
    page,
    trustedAction,
    kind: "evidence_matrix",
    expectedStatus: ["awaiting_user", "completed"],
  });
  }
  let panel = await openEditor({ page, runId: matrixRun.id });
  await panel.getByText("原文与定位 1", { exact: true }).first().click();
  await panel
    .getByRole("button", { name: "查看原文上下文", exact: true })
    .first()
    .click();
  await expect(panel).toContainText(original.text.trim());
  const matrixEvidence = await assertExactCitation({
    page,
    runId: matrixRun.id,
    kind: "evidence_matrix",
    original,
  });
  if (!matrixEvidence.projection.adopted?.length) await saveAndAdopt({ page, trustedAction, panel });
  const adoptedMatrix = await command(page, "workflow_literature_read", {
    runId: matrixRun.id,
    candidateId: matrixEvidence.candidate.candidateId,
  });
  const matrixAdoption = adoptedMatrix.adopted.find(
    (item) => item.current,
  ) ?? adoptedMatrix.adopted[0];
  assert.ok(matrixAdoption, "Evidence matrix was not formally adopted through Review");

  let literatureRun = (await command(page, "agent_list")).find(run => run.scope.workflow?.kind === "literature_draft" && run.status === "completed" && run.scope.workflow.config.matrix?.artifactId === matrixAdoption.artifactId && run.scope.workflow.config.matrix?.revisionId === matrixAdoption.revisionId);
  if (!literatureRun) {
    panel = await openEditor({ page, runId: matrixRun.id });
    await ensureSelectedPiHost({ page });
    const literatureInput = page.locator(".literature-workflow");
    await panel
    .getByRole("button", { name: "用此矩阵写综述", exact: true })
    .click();
  await literatureInput
    .getByRole("button", { name: "打开矩阵并选择条目", exact: true })
    .click();
  await literatureInput
    .getByRole("checkbox", { name: /^写作条目 e0/ })
    .check();
  if (additionalOriginals.length) {
    const rows = literatureInput.getByRole("checkbox", { name: /^写作条目 e/ });
    for (let index = 0; index < await rows.count(); index++) await rows.nth(index).check();
  }
  await literatureInput
    .getByLabel("本次研究问题", { exact: true })
    .fill("改善的共同点、分歧和适用边界是什么？");
  await literatureInput
    .getByLabel("写作小节目标", { exact: true })
    .fill("比较共同点、分歧、适用条件及证据缺口");
  await createLiteratureTask(page);

    literatureRun = await createAndRun({
    page,
    trustedAction,
    kind: "literature_draft",
    expectedStatus: "completed",
  });
  }
  panel = await openEditor({ page, runId: literatureRun.id });
  const literatureEvidence = await assertExactCitation({
    page,
    runId: literatureRun.id,
    kind: "literature_draft",
    original,
    originals,
  });
  assert.equal(
    literatureEvidence.projection.matrix?.artifactId,
    matrixAdoption.artifactId,
    "Literature draft did not retain the adopted evidence-matrix artifact relation",
  );
  assert.equal(
    literatureEvidence.projection.matrix?.revisionId,
    matrixAdoption.revisionId,
    "Literature draft did not retain the exact adopted matrix revision",
  );
  if (!literatureEvidence.projection.adopted?.length) await saveAndAdopt({ page, trustedAction, panel });
  const adoptedLiterature = await command(page, "workflow_literature_read", {
    runId: literatureRun.id,
    candidateId: literatureEvidence.candidate.candidateId,
  });
  const literatureAdoption = adoptedLiterature.adopted.find(
    (item) => item.current,
  ) ?? adoptedLiterature.adopted[0];
  assert.ok(literatureAdoption, "Literature review was not formally adopted");
  assert.ok(adoptedLiterature.markdown.includes(literatureEvidence.citation.quote));
  assert.ok(
    adoptedLiterature.markdown.includes(literatureEvidence.citation.sourceKey),
    "Adopted literature does not render its stable original source identity",
  );

  return {
    original,
    matrix: {
      runId: matrixRun.id,
      candidateId: matrixEvidence.candidate.candidateId,
      artifactId: matrixAdoption.artifactId,
      revisionId: matrixAdoption.revisionId,
      citation: matrixEvidence.citation,
    },
    literature: {
      runId: literatureRun.id,
      candidateId: literatureEvidence.candidate.candidateId,
      artifactId: literatureAdoption.artifactId,
      revisionId: literatureAdoption.revisionId,
      citation: literatureEvidence.citation,
      markdown: adoptedLiterature.markdown,
    },
    workspaceRoot: root,
    area,
  };
}

export default addAdoptedLiteratureToManuscriptProject;
