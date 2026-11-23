import { test, expect } from "@playwright/test";
import type { FactoryState } from "@factory/contracts";

test("review a completed real run without launching another turn", async ({
  page,
  request,
}, info) => {
  const taskId = process.env.FACTORY_REVIEW_TASK;
  if (!taskId)
    throw new Error("Set FACTORY_REVIEW_TASK to the completed live task ID.");
  const response = await request.get("/api/live/state");
  expect(response.ok()).toBe(true);
  const state: FactoryState = await response.json();
  const task = state.tasks.find((t) => t.id === taskId);
  const run = task?.execution?.runs.at(-1);
  if (!task || !run)
    throw new Error("No recorded run for the selected live task.");
  expect(run.status).toBe("completed");
  expect(run.decision).toBe("approved");
  expect(run.threadId).toBeTruthy();
  expect(run.turnId).toBeTruthy();
  expect(run.files.length).toBeGreaterThan(0);
  expect(run.verification?.exitCode).toBe(0);
  expect(run.verification?.passed).toBeGreaterThan(0);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByRole("button", { name: "Demo mode", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Live mode", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".canvas-host")).toHaveAttribute(
    "data-ready",
    "true",
  );
  await page.screenshot({ path: info.outputPath("live-map.png") });
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Tasks", exact: true })
    .click();
  await page
    .getByRole("button", { name: new RegExp(task.id.slice(0, 12)) })
    .click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByText(run.id, { exact: true })).toBeVisible();
  for (const file of run.files)
    await expect(panel.getByText(file, { exact: true })).toBeVisible();
  await expect(panel.getByText(/passed · exit 0/)).toBeVisible();
  await panel
    .locator(".execution")
    .screenshot({ path: info.outputPath("live-result.png") });
  await expect(panel.getByText("Tests passed", { exact: true })).toBeVisible();
  await expect(
    panel.getByText("Task completed", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Live mode", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /Prepare release checklist/ }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
