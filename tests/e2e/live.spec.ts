import { test, expect } from "@playwright/test";
test("live work waits for approval, can be cancelled and stays separate from Demo", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Demo mode", exact: true }).click();
  await expect(page.locator(".world-foot")).toContainText("Runner ready");
  await page.getByRole("button", { name: "Live mode", exact: true }).click();
  await page.getByRole("button", { name: "New task", exact: true }).click();
  await page.getByLabel("Execution mode").selectOption("live");
  await page.getByLabel("Task title").fill("Browser approval check");
  await page
    .getByLabel("Task instructions")
    .fill("This test cancels the request before execution.");
  await page.getByRole("button", { name: "Create task" }).click();
  const panel = page.getByRole("dialog");
  await expect(
    panel.getByRole("button", { name: "Approve start" }),
  ).toBeVisible();
  await expect(
    panel.getByText("pending", { exact: true }).first(),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Cancel run" }).click();
  await expect(
    panel.getByRole("button", { name: "Approve start" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Live mode", exact: true }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Tasks", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: /Prepare release checklist/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Browser approval check/ }),
  ).toHaveCount(0);
});
