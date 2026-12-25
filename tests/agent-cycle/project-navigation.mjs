/** Locate a project section after opening the project navigation when needed. */
export async function projectSection(page, name, activate = (link) => link.click()) {
  const sections = page.getByRole("navigation", { name: /^(项目分区|Project sections)$/u });
  if (!(await sections.isVisible())) {
    await activate(page.getByRole("link", { name: /^(项目|Project)$/u }));
  }
  return sections.getByRole("link", { name, exact: true });
}

export async function showTaskList(page, activate = (button) => button.click()) {
  const back = page.getByRole("button", { name: /^(返回任务列表|Back to tasks)$/u });
  if (await back.isVisible()) await activate(back);
}

export async function ensureTaskWorkflow(page, workflow) {
  const selected = page.getByLabel(/^(工作类型|Work type)$/u);
  if (!(await selected.isVisible())) {
    await showTaskList(page);
    await page.getByRole("button", { name: /^(新建任务|New task)$/u }).click();
  }
  if (await selected.inputValue() !== workflow) await selected.selectOption(workflow);
}

export async function ensureHostPanel(page) {
  const summary = page.getByText(/^(外部助手接入与能力|External assistants and capabilities)$/u);
  if (!(await summary.isVisible())) await ensureTaskWorkflow(page, "general");
}

export async function openHostPanel(page) {
  await ensureHostPanel(page);
  await page.getByText(/^(外部助手接入与能力|External assistants and capabilities)$/u).click();
}

export async function ensureMaterialMode(page, mode) {
  const add = page.locator("details.material-add");
  if (!(await add.evaluate((element) => element.open))) {
    await add.locator(":scope > summary").click();
  }
  const choice = page.getByLabel(/(候选类型|Candidate type)/u);
  if (await choice.inputValue() !== mode) await choice.selectOption(mode);
}

export async function openPreferences(page) {
  await page.getByRole("button", { name: /^(偏好设置|Preferences)$/u }).click();
}

export async function switchLanguage(page, language) {
  const firstUse = page.locator(".language-screen");
  const preferences = page.getByRole("button", { name: /^(偏好设置|Preferences)$/u });
  await firstUse.or(preferences).first().waitFor({ state: "visible" });
  if (await firstUse.isVisible()) {
    await firstUse.getByRole("button", { name: language === "en" ? "English" : "中文", exact: true }).click();
    return;
  }
  const dialog = page.getByRole("dialog", { name: /^(偏好设置|Preferences)$/u });
  if (!(await dialog.isVisible())) await openPreferences(page);
  await dialog.getByRole("button", { name: language === "en" ? "English" : "中文", exact: true }).click();
  await page.waitForFunction((expected) => document.documentElement.lang === expected, language);
  await dialog.getByRole("button", { name: /^(关闭|Close)$/u }).click();
}
