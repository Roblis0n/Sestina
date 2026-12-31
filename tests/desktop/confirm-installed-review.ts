import { expect, type ElectronApplication } from "@playwright/test";
import { strict as assert } from "node:assert";

// Confirm only the specific operation prepared for the current synthetic project.
// An inline checkbox or a renderer-generated dialog is not a desktop confirmation.
export async function confirmInstalledReview(
  electron: ElectronApplication,
  projectId: string,
  expected: string[],
) {
  const modal = await electron.waitForEvent("window", { timeout: 15000 });
  await modal.waitForURL(/\/trusted-preview\.html$/u, { timeout: 15000 });
  assert.equal(new URL(modal.url()).protocol, "file:");
  assert.equal(await modal.evaluate(() => typeof window.sestinaDesktop), "undefined");
  const detail = await modal.locator("pre").innerText();
  assert.ok(projectId && detail.split("\n").includes("Project: " + projectId));
  for (const value of expected) assert.ok(detail.includes(value), "Unexpected confirmation: " + value);
  const confirm = modal.locator("#confirm");
  await expect(confirm).toHaveText("Save decision");
  await confirm.click({ timeout: 15000 });
}
