import { _electron, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";

// All sources, model replies and project data are synthetic; no final database state is injected.
const root = resolve("."),
  out = join(root, ".tmp/agent-cycle");
await mkdir(out, { recursive: true });
const area = await mkdtemp(join(out, "continuity-ui-")),
  project = join(area, "合成研究连续性"),
  profile = join(area, "profile");
await mkdir(project);
const records = [],
  errors = [],
  observed = [],
  viewports = [];
let requests = 0,
  page;
const sourceA =
  "A 原始解释：存在相关，因果尚不确定。\n\nA 保留段落：样本范围待核。";
const sourceB = "B 独立来源：只描述另一项观测。\n\nB 结论保留不确定性。";
const goals = {
  first: "S08 同一研究目标的分支解释与记忆",
  second: "S08 同一研究目标的分支解释与记忆",
  independent: "S08 同一研究目标的分支解释与记忆",
};
const call = (id, name, args) => ({
  id,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});
const server = createServer((request, response) => {
  void (async () => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    requests++;
    const body = JSON.parse(raw),
      initial = body.messages
        .filter((message) => message.role === "user")
        .map((message) => JSON.parse(message.content))
        .find((value) => Array.isArray(value.materials));
    assert.ok(
      initial,
      "a research request includes its approved material scope",
    );
    const researchContext = body.messages
      .filter((message) => message.role === "user")
      .map((message) => JSON.parse(message.content))
      .find((value) => value.researchContext)?.researchContext;
    const memoryIncluded =
      researchContext?.included.some((item) => item.kind === "memory") ?? false;
    const results = body.messages
      .filter((message) => message.role === "tool")
      .map((message) => JSON.parse(message.content));
    const reads = initial.materials.flatMap((material) =>
      material.fragmentIds.map((fragmentId) => ({
        artifactId: material.artifactId,
        revisionId: material.revisionId,
        fragmentId,
        key: `${material.artifactId}:${material.revisionId}:${fragmentId}`,
      })),
    );
    const sources = results.filter(
      (result) =>
        typeof result.sourceKey === "string" && typeof result.text === "string",
    );
    const next = reads.find(
      (read) => !sources.some((source) => source.sourceKey === read.key),
    );
    let calls = [];
    if (next)
      calls = [
        call(`read-${sources.length}`, "read_source", {
          artifactId: next.artifactId,
          revisionId: next.revisionId,
          fragmentId: next.fragmentId,
          offset: 0,
          limit: 6000,
        }),
      ];
    else if (!results.some((result) => result.candidateId)) {
      const onlyB =
        sources.some((source) => source.text.includes("B 独立来源")) &&
        new Set(sources.map((source) => source.sourceKey.split(":")[0]))
          .size === 1;
      const text = onlyB
        ? "B 候选：仅依赖 B 的实际来源。\n\nB 结论保留不确定性。"
        : memoryIncluded
          ? "A 候选二：另一种解释仍待核查。\n\nA 保留段落：样本范围待核。"
          : "A 候选一：关联不能证明因果，仍需核对设计。\n\nA 保留段落：样本范围待核。";
      calls = [
        call("candidate", "submit_opinion", {
          name: "候选解释.md",
          text,
          rootHandle: initial.candidateRootHandle,
          sources: sources.map((source) => source.sourceKey),
          verdict: "insufficient_evidence",
          publicReason:
            "这些合成来源只支持有限观察，尚不足以形成因果或正式研究结论。",
        }),
      ];
    }
    observed.push({
      goal: initial.goal,
      runId: researchContext?.runId ?? null,
      candidateRootHandle: initial.candidateRootHandle,
      memoryIncluded,
      hasApprovedMemory: raw.includes("A 候选一：关联不能证明因果"),
      tools: calls.map((item) => item.function.name),
    });
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(
      JSON.stringify({
        choices: [
          {
            finish_reason: calls.length ? "tool_calls" : "stop",
            message: {
              content: "合成工程验证，尚无真实模型语义质量结论。",
              tool_calls: calls,
              reasoning_content: "S08_UNSAVED_PRIVATE_REASONING",
            },
          },
        ],
        usage: { total_tokens: 20 },
      }),
    );
  })().catch((error) => {
    errors.push(`synthetic_service:${String(error)}`);
    response.writeHead(500);
    response.end("synthetic_failure");
  });
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({
  chromiumSandbox: true,
  executablePath: createRequire(join(root, "apps/desktop/package.json"))(
    "electron",
  ),
  args: [
    join(root, "apps/desktop"),
    `--user-data-dir=${profile}`,
    "--force-device-scale-factor=1",
  ],
  env,
});
app.process().stderr.on("data", (data) => errors.push(String(data)));
const command = async (action, body = {}) =>
  page.evaluate(
    async ({ action, body }) => {
      const status = (await window.sestinaDesktop.methods.kernelStatus()).value;
      const result = await window.sestinaDesktop.commands[action]({
        action,
        projectId: status.projectId,
        sessionGeneration: status.sessionGeneration,
        ...body,
      });
      if (!result.ok) throw Error(JSON.stringify(result.error));
      return result.value;
    },
    { action, body },
  );
const shot = async (name, target = page) => {
  // A modal can suspend animation frames in the parent; evidence capture must remain bounded.
  let frameDeadline;
  await Promise.race([
    target.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    ),
    new Promise((resolve) => {
      frameDeadline = setTimeout(resolve, 1000);
    }),
  ]).finally(() => clearTimeout(frameDeadline));
  const png = await app.evaluate(
    async ({ BrowserWindow }, url) =>
      (
        await BrowserWindow.getAllWindows()
          .find((window) => window.webContents.getURL() === url)
          .capturePage(undefined, { stayAwake: true, stayHidden: false })
      )
        .toPNG()
        .toString("base64"),
    target.url(),
  );
  await writeFile(join(out, `${name}.png`), Buffer.from(png, "base64"));
};
const trusted = async (trigger, expected, screenshot) => {
  const [modal] = await Promise.all([
    app.waitForEvent("window"),
    typeof trigger === "string"
      ? page.getByRole("button", { name: trigger, exact: true }).click()
      : trigger(),
  ]);
  await expect(modal.locator("pre")).toContainText(expected);
  await expect(modal.locator("#confirm")).toBeEnabled();
  if (screenshot) await shot(screenshot, modal);
  await modal.locator("#confirm").click();
  await expect
    .poll(async () => {
      try {
        await command("agent_list");
        return true;
      } catch (error) {
        if (String(error).includes("confirmation_in_progress")) return false;
        throw error;
      }
    })
    .toBe(true);
};
const selectProject = async () => {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [path],
    });
  }, project);
  await page.getByRole("button", { name: "选择文件夹", exact: true }).click();
};
const addMaterial = async (name, text, artifactId) => {
  await page.getByRole("button", { name: "材料与来源", exact: true }).click();
  await page.getByLabel("名称（粘贴文本请带 .txt 或 .md）").fill(name);
  await page.getByLabel("内容", { exact: true }).fill(text);
  await page.getByRole("button", { name: "保存候选", exact: true }).click();
  if (artifactId)
    await page
      .getByRole("combobox", { name: /^采纳方式/ })
      .selectOption(artifactId);
  await page.getByRole("button", { name: "准备采纳审议", exact: true }).click();
  await trusted("确认并保存", name);
  await expect(
    page.getByRole("heading", { name: "保存结果", exact: true }),
  ).toBeVisible();
};
const openDetails = async (text) => {
  const summary = page.getByText(text, { exact: true });
  const details = summary.locator("..");
  if ((await details.getAttribute("open")) === null) await summary.click();
  return details;
};
const selectRun = async (run) => {
  // AgentTaskPanel renders agent_list in the returned order; goals need not be unique.
  const matching = await command("agent_list");
  const index = matching.findIndex((item) => item.id === run.id);
  assert.ok(index >= 0);
  const rows = page
    .getByRole("heading", { name: "已保存任务", exact: true })
    .locator("xpath=following-sibling::ul[1]")
    .locator(":scope > li > button");
  await expect(rows).toHaveCount(matching.length);
  await rows.nth(index).click();
  await expect(rows.nth(index)).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("heading", { name: matching[index].goal, exact: true }),
  ).toBeVisible();
};
const selectBranch = async (branchId) => {
  const listed = (await command("branch_list")).branches;
  const index = listed.findIndex((branch) => branch.id === branchId);
  assert.ok(index >= 0);
  const rows = page.locator(".research-branch-panel > ul > li > button");
  await expect(rows).toHaveCount(listed.length);
  await rows.nth(index).click();
};
const waitForProject = async (expectedProjectId) => {
  await expect(
    page.getByRole("button", { name: "研究任务", exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await expect
    .poll(
      async () =>
        (
          await page.evaluate(async () =>
            window.sestinaDesktop.methods.kernelStatus(),
          )
        ).value.projectId,
      { timeout: 30000 },
    )
    .toBe(expectedProjectId);
};
const createTask = async (goal, material, context) => {
  const previousIds = (await command("agent_list")).map((run) => run.id);
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await openDetails("建立新的研究任务或调整材料选择");
  await page.getByLabel("待核查论断或任务目标", { exact: true }).fill(goal);
  const versions = page.getByRole("group", {
    name: "获准材料版本",
    exact: true,
  });
  for (const name of Array.isArray(material) ? material : [material]) {
    await versions
      .locator("label")
      .filter({ hasText: new RegExp(name) })
      .filter({ hasNotText: "历史版本" })
      .getByRole("checkbox")
      .check();
  }
  if (context) {
    const form = await openDetails("研究上下文与记忆权限");
    await form
      .getByLabel("为本任务单独选择额外上下文", { exact: true })
      .check();
    if (context === "proposal") {
      // This label wraps a select, so its accessible name also includes option text.
      const retention = form.getByRole("combobox", { name: /^长期保留/ });
      await expect(retention).toHaveCount(1);
      await expect(retention).toHaveValue("candidates_only");
      await retention.selectOption("memory_proposals");
      await expect(retention).toHaveValue("memory_proposals");
    }
    if (context === "reuse") {
      const sourcedMemory = form
        .locator("article")
        .filter({ hasText: "A 候选一：关联不能证明因果" });
      await sourcedMemory.getByLabel("允许本任务读取", { exact: true }).check();
      await sourcedMemory
        .getByLabel("允许发送给选定模型", { exact: true })
        .check();
    }
  }
  await page.getByRole("button", { name: "保存任务草稿", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: goal, exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () =>
      (await command("agent_list")).some(
        (run) => run.goal === goal && !previousIds.includes(run.id),
      ),
    )
    .toBe(true);
  const run = (await command("agent_list")).find(
    (run) => run.goal === goal && !previousIds.includes(run.id),
  );
  assert.ok(run);
  return run;
};
const createBranch = async (name, artifactId) => {
  const form = await openDetails("研究分支与三方比较");
  await form.getByLabel("分支名称", { exact: true }).fill(name);
  await form
    .getByLabel("解释或分析假设", { exact: true })
    .fill(`${name}：只作候选解释，不修改正式研究事实。`);
  await form
    .getByRole("combobox", { name: /^比较目标正式材料/ })
    .selectOption(artifactId);
  await form.getByRole("button", { name: "保存候选分支", exact: true }).click();
  await expect(form.getByRole("heading", { name, exact: true })).toBeVisible();
  return (await command("branch_list")).branches.find(
    (branch) => branch.name === name,
  );
};
const execute = async (run) => {
  await trusted("批准任务范围", run.goal, "continuity-trusted-scope");
  await page.getByRole("button", { name: "开始任务", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await command("agent_read", { input: { runId: run.id } })).run.status,
      { timeout: 45000 },
    )
    .toBe("completed");
  const detail = await command("agent_read", { input: { runId: run.id } });
  const candidate = (detail.highlights ?? detail.records).find(
    (record) =>
      record.kind === "candidate" && record.payload.status === "indexed",
  );
  assert.ok(candidate);
  assert.equal(candidate.payload.opinion?.verdict, "insufficient_evidence");
  assert.ok(candidate.payload.sources.length > 0);
  return candidate;
};
try {
  page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  await page.waitForFunction(() => Boolean(window.sestinaDesktop));
  page.on("pageerror", (error) => errors.push(`renderer:${error.message}`));
  await selectProject();
  await page.getByText("在此文件夹创建项目", { exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("S08 合成连续性闭环");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "创建项目", exact: true }).click();
  await addMaterial("Source-A.txt", sourceA);
  await addMaterial("Source-B.txt", sourceB);
  const materials = await command("materials"),
    a = materials.artifacts.find((item) => item.title === "Source-A.txt"),
    b = materials.artifacts.find((item) => item.title === "Source-B.txt");
  assert.ok(a && b);
  const configured = await page.evaluate(
    (baseUrl) =>
      window.sestinaDesktop.methods.providerSave({
        input: {
          providerId: "synthetic-local",
          baseUrl,
          model: "synthetic",
          timeoutMs: 15000,
          maxOutputTokens: 4096,
        },
      }),
    `http://127.0.0.1:${server.address().port}/v1`,
  );
  assert.equal(configured.ok, true);
  const first = await createTask(goals.first, "Source-A", "proposal"),
    firstBranch = await createBranch("解释一", a.id),
    firstCandidate = await execute(first);
  await page
    .getByRole("button", { name: "预览研究记忆候选", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "研究记忆候选预览", exact: true }),
  ).toContainText("A 候选一");
  await trusted(
    "保存为记忆候选",
    "A 候选一",
    "continuity-trusted-memory-create",
  );
  await expect(
    page.getByText("记忆候选已保存；确认后才可供后续任务选择。", {
      exact: true,
    }),
  ).toBeVisible();
  const candidateMemory = (await command("memory")).items.find(
    (row) =>
      row.item.origin?.runId === first.id &&
      row.item.origin?.candidateId === firstCandidate.id,
  )?.item;
  assert.ok(candidateMemory);
  if (candidateMemory.outboundPolicy !== "explicit_manifest_only") {
    await page.getByRole("button", { name: "编辑", exact: true }).click();
    await page
      .getByRole("combobox", { name: /^发送规则/ })
      .selectOption("explicit_manifest_only");
    await page
      .getByLabel("理由", { exact: true })
      .fill("仅允许用户后续逐次选择并批准发送给本机合成服务。");
    await trusted("保存修改", "explicit_manifest_only");
  }
  await trusted("开始使用", candidateMemory.id);
  await expect
    .poll(
      async () =>
        (await command("memory")).items.filter(
          (row) => row.userState === "in_use",
        ).length,
    )
    .toBe(1);
  const memory = (await command("memory")).items.find(
    (row) => row.userState === "in_use",
  ).item;
  assert.equal(memory.origin.runId, first.id);
  assert.equal(memory.origin.candidateId, firstCandidate.id);
  assert.ok(memory.origin.sources.length);
  assert.notEqual(memory.origin.producer, "direct_user");
  await shot("continuity-memory-confirmed");
  records.push(
    "real_ui_source_candidate_memory_proposal_user_confirmation_origin_retained",
  );
  const originalFirstBody = await command("agent_candidate", {
    input: {
      runId: first.id,
      candidateId: firstCandidate.id,
      offset: 0,
      limit: 12000,
    },
  });
  const unknownHintText =
    "待查提示，没有记录材料依赖；不可据此宣称现有材料或结论未受影响。";
  const hintEditor = await openDetails("添加上下文");
  const hintPanel = hintEditor.locator("..");
  await hintEditor
    .getByRole("combobox", { name: /^类型/ })
    .selectOption("working_hint");
  await hintEditor
    .getByLabel("上下文内容", { exact: true })
    .fill(unknownHintText);
  await hintEditor
    .getByRole("combobox", { name: /^发送规则/ })
    .selectOption("never_send");
  await hintEditor
    .getByLabel("理由", { exact: true })
    .fill("用户保留一项待查工作提示，不补造材料依赖，不允许发送。");
  await hintEditor.getByText("固定到项目来源（可选）", { exact: true }).click();
  await expect(
    hintEditor.getByRole("combobox", { name: /^来源类别/ }),
  ).toHaveValue("direct_user");
  await trusted(
    () =>
      hintEditor
        .getByRole("button", { name: "保存为建议使用", exact: true })
        .click(),
    unknownHintText,
  );
  const hintRow = hintPanel
    .locator(":scope > article")
    .filter({ hasText: unknownHintText });
  const suggestedHint = (await command("memory")).items.find(
    (row) => row.item.content?.text === unknownHintText,
  ).item;
  await trusted(
    () =>
      hintRow.getByRole("button", { name: "开始使用", exact: true }).click(),
    suggestedHint.id,
  );
  await expect
    .poll(async () =>
      (await command("memory")).items.some(
        (row) =>
          row.item.content?.text === unknownHintText &&
          row.userState === "in_use",
      ),
    )
    .toBe(true);
  const unknownMemory = (await command("memory")).items.find(
    (row) => row.item.content?.text === unknownHintText,
  ).item;
  assert.equal(unknownMemory.outboundPolicy, "never_send");
  assert.equal(unknownMemory.source.kind, "direct_user");
  assert.ok(!unknownMemory.origin);
  const second = await createTask(goals.second, "Source-A", "reuse"),
    secondBranch = await createBranch("解释二", a.id),
    secondCandidate = await execute(second);
  assert.notEqual(
    `${first.id}:${firstCandidate.id}`,
    `${second.id}:${secondCandidate.id}`,
  );
  assert.equal(firstCandidate.runId, first.id);
  assert.equal(secondCandidate.runId, second.id);
  assert.notEqual(firstBranch.id, secondBranch.id);
  assert.equal(firstBranch.runId, first.id);
  assert.equal(secondBranch.runId, second.id);
  assert.equal(firstCandidate.payload.name, secondCandidate.payload.name);
  const firstBody = await command("agent_candidate", {
    input: {
      runId: first.id,
      candidateId: firstCandidate.id,
      offset: 0,
      limit: 12000,
    },
  });
  const secondBody = await command("agent_candidate", {
    input: {
      runId: second.id,
      candidateId: secondCandidate.id,
      offset: 0,
      limit: 12000,
    },
  });
  assert.deepEqual(firstBody, originalFirstBody);
  assert.ok(firstBody.text.includes("A 候选一"));
  assert.ok(secondBody.text.includes("A 候选二"));
  assert.notEqual(
    firstCandidate.payload.digest,
    secondCandidate.payload.digest,
  );
  for (const [candidate, body] of [
    [firstCandidate, firstBody],
    [secondCandidate, secondBody],
  ]) {
    assert.equal(body.nextOffset, null);
    assert.equal(
      createHash("sha256").update(body.text, "utf8").digest("hex"),
      candidate.payload.digest,
    );
    assert.equal(
      await readFile(
        join(project, ".sestina/materials/blobs", candidate.payload.digest),
        "utf8",
      ),
      body.text,
    );
    assert.ok(
      candidate.payload.sources.every(
        (source) =>
          source.artifactId === a.id &&
          source.revisionId === a.activeRevisionId,
      ),
    );
  }
  const secondDetail = await command("agent_read", {
    input: { runId: second.id },
  });
  assert.ok(
    secondDetail.contextUsed?.contextBundle.included.some(
      (item) => item.kind === "memory" && item.id === memory.id,
    ),
  );
  assert.ok(
    observed.some(
      (item) =>
        item.runId === second.id &&
        item.memoryIncluded &&
        item.hasApprovedMemory,
    ),
  );
  assert.ok(
    !JSON.stringify(secondDetail).includes("S08_UNSAVED_PRIVATE_REASONING"),
  );
  const context = await openDetails("请求上下文与使用记录");
  await expect(context).toContainText("工作记忆，非正式事实");
  await shot("continuity-context-used");
  records.push(
    "approved_memory_in_actual_local_request_and_projection_independent_candidate_identity",
  );
  const independent = await createTask(goals.independent, "Source-B");
  const independentCandidate = await execute(independent);
  const formalV2 =
    "A 正式第二版：加入新的限制，仍不宣布因果。\n\nA 正式第二版保留段落：新样本边界已说明。";
  await addMaterial("Source-A.txt", formalV2, a.id);
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await selectRun(first);
  const branches = await openDetails("研究分支与三方比较");
  await selectBranch(firstBranch.id);
  await branches
    .getByRole("combobox", { name: /^要比较的候选/ })
    .selectOption(firstCandidate.id);
  await expect(branches).toContainText("存在冲突，需要您决定");
  await shot("continuity-three-way-conflict");
  const pendingOtherInput = {
    branchId: firstBranch.id,
    candidateId: firstCandidate.id,
    paragraphs: [1],
    resolveConflicts: true,
    reason: "仅准备第二段的备选审议，保留待用户决定，不提交。",
    requestId: "continuity-unsubmitted-second-paragraph",
  };
  const pendingOther = await command("branch_adopt", {
    input: pendingOtherInput,
  });
  assert.equal(pendingOther.state, "pending");
  assert.equal(pendingOther.receiptId, null);
  await branches.getByLabel("选择此候选段落", { exact: true }).first().check();
  await branches
    .getByLabel("采纳或放弃理由", { exact: true })
    .fill("仅选择第一段；当前正式第二段保持不变。".repeat(12));
  await expect(
    branches.getByRole("button", {
      name: "将选中变化送入正式审议",
      exact: true,
    }),
  ).toBeDisabled();
  await branches
    .getByLabel("我已核对三方差异，同意以选中候选处理这些冲突", { exact: true })
    .check();
  await branches
    .getByRole("button", { name: "将选中变化送入正式审议", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: /^新评估关注的操作/ }),
  ).toHaveValue("append_revision");
  await trusted(
    "确认并保存",
    "A 候选一",
    "continuity-partial-adoption-preview",
  );
  const after = (await command("materials")).artifacts.find(
    (item) => item.id === a.id,
  );
  const current = await command("material_source", {
    input: { artifactId: a.id, revisionId: after.activeRevisionId },
  });
  assert.ok(JSON.stringify(current).includes("A 正式第二版保留段落"));
  const compared = await command("branch_compare", {
    input: { branchId: firstBranch.id, candidateId: firstCandidate.id },
  });
  assert.ok(
    compared.adoptions.some(
      (item) => item.state === "committed" && item.receiptId,
    ),
  );
  assert.ok(compared.adoptions.every((item) => item.paragraphs.length === 1));
  const unresolved = compared.adoptions.find(
    (item) => item.reviewId === pendingOther.reviewId,
  );
  assert.equal(unresolved?.state, "conflict");
  assert.equal(unresolved?.receiptId, null);
  const retried = await command("branch_adopt", { input: pendingOtherInput });
  assert.equal(retried.reviewId, pendingOther.reviewId);
  assert.equal(
    (await command("materials")).artifacts.find((item) => item.id === a.id)
      .activeRevisionId,
    after.activeRevisionId,
  );
  const afterRetry = await command("branch_compare", {
    input: { branchId: firstBranch.id, candidateId: firstCandidate.id },
  });
  assert.equal(afterRetry.adoptions.length, compared.adoptions.length);
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await selectRun(first);
  const mixed = await openDetails("研究分支与三方比较");
  await selectBranch(firstBranch.id);
  await expect(mixed).toContainText("已提交 · 段落: 1");
  await expect(mixed).toContainText("冲突，尚未提交 · 段落: 2");
  await expect(mixed).toContainText(
    compared.adoptions.find((item) => item.state === "committed").receiptId,
  );
  const adoptionHeading = mixed.getByRole("heading", {
    name: "逐项采纳状态与回执",
    exact: true,
  });
  await adoptionHeading.evaluate((element) =>
    element.scrollIntoView({ block: "start" }),
  );
  await expect(
    adoptionHeading.locator("xpath=following-sibling::ul[1]"),
  ).toBeInViewport({ ratio: 1 });
  await shot("continuity-partial-success-receipt-conflict-safe-retry");
  records.push(
    "base_v1_current_v2_partial_adoption_receipt_unsubmitted_review_conflict_safe_retry_without_duplicate_revision",
  );
  const impactTarget = await createTask(goals.independent, [
    "Source-A",
    "Source-B",
  ]);
  const impactPanel = await openDetails("变更影响与增量复核");
  const beforeImpactRequests = requests;
  await impactPanel
    .getByRole("button", { name: "核对影响与可复用结果", exact: true })
    .click();
  await expect(
    impactPanel.getByRole("heading", { name: "有依据的影响范围", exact: true }),
  ).toBeVisible();
  const impact = await command("impact_preview", {
    input: { runId: impactTarget.id },
  });
  const affectedIndex = impact.items.findIndex(
    (item) => item.runId === first.id && item.candidateId === firstCandidate.id,
  );
  assert.ok(affectedIndex >= 0);
  assert.equal(impact.items[affectedIndex].status, "stale");
  assert.equal(
    impact.items.find(
      (item) =>
        item.runId === independent.id &&
        item.candidateId === independentCandidate.id,
    ).status,
    "reusable",
  );
  assert.equal(
    impact.items.find((item) => item.key === `memory:${unknownMemory.id}`)
      .status,
    "unknown",
  );
  await expect(impactPanel).toContainText("依赖不明，尚无法判断");
  assert.equal(impact.automaticExecution, false);
  assert.equal(requests, beforeImpactRequests);
  await shot("continuity-local-impact-and-reuse");
  await impactPanel
    .getByLabel("纳入本次增量复核", { exact: true })
    .nth(affectedIndex)
    .check();
  await impactPanel
    .getByLabel("按以上所选项准备增量复核任务", { exact: true })
    .check();
  const beforePreparedIds = (await command("agent_list")).map((run) => run.id);
  await impactPanel
    .getByRole("button", { name: "创建待批准的增量任务", exact: true })
    .click();
  await expect
    .poll(async () =>
      (await command("agent_list")).some(
        (run) => !beforePreparedIds.includes(run.id),
      ),
    )
    .toBe(true);
  const incremental = (await command("agent_list")).find(
    (run) => !beforePreparedIds.includes(run.id),
  );
  assert.equal(incremental.status, "draft");
  assert.equal(requests, beforeImpactRequests);
  assert.ok(
    incremental.scope.materials.some(
      (material) => material.artifactId === a.id,
    ),
  );
  assert.ok(
    !incremental.scope.materials.some(
      (material) => material.artifactId === b.id,
    ),
  );
  await execute(incremental);
  records.push(
    "A_change_marks_X_stale_B_only_Y_reusable_direct_user_memory_unknown_user_selected_incremental_approval_no_background_execution",
  );
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await selectRun(first);
  await openDetails("研究分支与三方比较");
  await selectBranch(firstBranch.id);
  await page
    .locator(".research-branch-panel")
    .getByRole("combobox", { name: /^要比较的候选/ })
    .selectOption(firstCandidate.id);
  for (const en of [false, true]) {
    if (en) await page.getByRole("button", { name: "EN", exact: true }).click();
    for (const theme of ["light", "dark", "high_contrast"]) {
      await page
        .getByRole("button", { name: en ? "Appearance" : "外观", exact: true })
        .click();
      await page.locator(`input[name="theme"][value="${theme}"]`).check();
      await page
        .getByRole("button", {
          name: en ? "Apply appearance" : "应用外观",
          exact: true,
        })
        .click();
      const width = theme === "high_contrast" ? 1100 : 1440;
      await app.evaluate(
        ({ BrowserWindow }, { width, url }) => {
          const window = BrowserWindow.getAllWindows().find(
            (window) => window.webContents.getURL() === url,
          );
          window.unmaximize();
          window.setContentSize(width, 950);
        },
        { width, url: page.url() },
      );
      await page.waitForFunction((width) => innerWidth === width, width);
      const comparison = page
        .locator(".research-branch-panel fieldset")
        .first();
      await comparison.evaluate((element) =>
        element.scrollIntoView({ block: "start" }),
      );
      await expect(comparison).toBeInViewport();
      await shot(`continuity-branches-${en ? "en" : "zh"}-${theme}`);
      viewports.push({ language: en ? "en" : "zh", theme, width });
    }
  }
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  await page.keyboard.press("Tab");
  assert.ok(
    await page.evaluate(() => document.activeElement !== document.body),
  );
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  await shot("continuity-en-high-contrast-200");
  const largeComparison = page
    .locator(".research-branch-panel fieldset")
    .first();
  await largeComparison.evaluate((element) =>
    element.scrollIntoView({ block: "start" }),
  );
  await expect(largeComparison).toBeInViewport();
  await shot("continuity-en-high-contrast-200-comparison");
  const largeAdoptions = page.getByRole("heading", {
    name: "Adoption status and receipts",
    exact: true,
  });
  await largeAdoptions.evaluate((element) =>
    element.scrollIntoView({ block: "start" }),
  );
  await expect(largeAdoptions).toBeInViewport();
  await expect(
    largeAdoptions.locator("xpath=following-sibling::ul[1]"),
  ).toBeInViewport({ ratio: 1 });
  await shot("continuity-en-high-contrast-200-adoptions");
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "";
  });
  await page.getByRole("button", { name: "中文", exact: true }).click();
  records.push(
    "real_built_electron_zh_en_all_themes_desktop_widths_keyboard_long_content_200percent",
  );
  const beforeReopen = requests;
  await page.evaluate(async () => window.sestinaDesktop.methods.closeProject());
  await page.reload();
  await selectProject();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await waitForProject(first.projectId);
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await selectRun(first);
  assert.equal(requests, beforeReopen);
  records.push("close_reopen_does_not_resume_network");
  await page.getByRole("button", { name: "材料与来源", exact: true }).click();
  const sourceArticle = page.locator("article").filter({
    has: page.getByRole("heading", { name: "Source-A.txt", exact: true }),
  });
  await trusted(
    () =>
      sourceArticle
        .getByRole("button", { name: "遗忘受管材料", exact: true })
        .click(),
    "Source-A.txt",
    "continuity-forget-A-preview",
  );
  await expect(
    page.getByRole("heading", { name: "Source-A.txt · 已遗忘", exact: true }),
  ).toBeVisible();
  const forgottenMemory = await command("memory");
  assert.ok(
    !JSON.stringify(forgottenMemory).includes("A 候选一：关联不能证明因果"),
  );
  await assert.rejects(
    command("agent_candidate", {
      input: {
        runId: first.id,
        candidateId: firstCandidate.id,
        offset: 0,
        limit: 6000,
      },
    }),
  );
  const forgottenBranch = await command("branch_compare", {
    input: { branchId: firstBranch.id, candidateId: firstCandidate.id },
  });
  assert.ok(forgottenBranch.blockedReason);
  assert.ok(
    !JSON.stringify(forgottenBranch).includes("A 候选一：关联不能证明因果"),
  );
  await page.getByRole("button", { name: "研究任务", exact: true }).click();
  await selectRun(first);
  const protectedBranches = await openDetails("研究分支与三方比较");
  await selectBranch(firstBranch.id);
  await expect(protectedBranches).toContainText("此分支内容不可复用");
  await shot("continuity-forgotten-branch-blocked");
  const beforeForgetReopen = requests;
  await page.evaluate(async () => window.sestinaDesktop.methods.closeProject());
  await page.reload();
  await selectProject();
  await page.getByRole("button", { name: "打开项目", exact: true }).click();
  await waitForProject(first.projectId);
  assert.ok(
    !JSON.stringify(await command("memory")).includes(
      "A 候选一：关联不能证明因果",
    ),
  );
  assert.equal(requests, beforeForgetReopen);
  records.push(
    "forget_A_blocks_memory_candidate_branch_context_after_reopen_no_new_network",
  );
  assert.ok(
    !errors.some(
      (error) =>
        error.startsWith("renderer:") || error.startsWith("synthetic_service:"),
    ),
  );
  await writeFile(
    join(out, "electron-continuity.json"),
    JSON.stringify(
      {
        passed: true,
        area,
        records,
        requests,
        observed,
        viewports,
        errors,
        semanticQuality: "synthetic_only",
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: true, area, records, requests }));
} catch (error) {
  let evidenceDeadline;
  await Promise.race([
    shot("continuity-failure", app.windows().at(-1) ?? page).catch(() => {}),
    new Promise((resolve) => {
      evidenceDeadline = setTimeout(resolve, 5000);
    }),
  ]).finally(() => clearTimeout(evidenceDeadline));
  await writeFile(
    join(out, "electron-continuity.json"),
    JSON.stringify(
      {
        passed: false,
        error: String(error),
        body: page
          ? await page
              .locator("body")
              .innerText()
              .catch(() => "")
          : "window_not_ready",
        area,
        records,
        requests,
        observed,
        viewports,
        errors,
      },
      null,
      2,
    ),
  );
  console.error(error);
  process.exitCode = 1;
} finally {
  // Bypass the open-project confirmation only for this script's synthetic instance.
  const child = app.process();
  let deadline;
  try {
    await Promise.race([
      app.evaluate(({ app }) => app.exit(0)).catch(() => {}),
      new Promise((resolve) => {
        deadline = setTimeout(resolve, 5000);
      }),
    ]);
  } finally {
    clearTimeout(deadline);
    if (child.exitCode === null && child.signalCode === null) {
      // The PID belongs to this script's child and its isolated synthetic profile.
      if (process.platform === "win32" && child.pid)
        await new Promise((resolve) =>
          execFile(
            "taskkill",
            ["/PID", String(child.pid), "/T", "/F"],
            { windowsHide: true, timeout: 5000 },
            () => resolve(),
          ),
        );
      else child.kill();
    }
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
