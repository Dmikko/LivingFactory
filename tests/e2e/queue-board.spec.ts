import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";

const example = new URL("../../examples/queue-board/", import.meta.url);

test.beforeEach(async ({ page }) => {
  await page.route("**/queue-board/", (route) =>
    route.fulfill({
      path: fileURLToPath(new URL("index.html", example)),
      contentType: "text/html",
    }),
  );
  await page.route("**/queue-board/queue.mjs", (route) =>
    route.fulfill({
      path: fileURLToPath(new URL("queue.mjs", example)),
      contentType: "text/javascript",
    }),
  );
  await page.goto("/queue-board/");
});

test("updates positions, statuses, and wait estimates through the FIFO queue", async ({ page }, testInfo) => {
  const title = page.getByRole("textbox", { name: "Task title" });
  const add = page.getByRole("button", { name: "Add task" });
  const finish = page.getByRole("button", { name: "Finish next task" });
  const items = page.getByRole("list", { name: "Waiting tasks" }).getByRole("listitem");
  const count = page.getByRole("status");

  await expect(page.getByText("Estimates assume a fixed 5 minutes per preceding task. Actual wait times may vary.")).toBeVisible();
  await expect(items).toHaveCount(0);

  await expect(count).toHaveText("Queue empty");
  await expect(finish).toBeDisabled();

  await title.fill("   ");
  await add.click();
  await expect(items).toHaveCount(0);
  await expect(count).toHaveText("Queue empty");
  await expect(finish).toBeDisabled();

  await title.fill("  Review  ");
  await title.press("Enter");
  await expect(items.locator("span")).toHaveText(["Review — Next — Est. wait: 0 min"]);
  await expect(items.first()).toHaveAttribute("value", "1");
  await expect(count).toHaveText("1 task waiting");
  await expect(finish).toBeEnabled();

  await title.fill("Build");
  await add.click();
  await expect(items.locator("span")).toHaveText([
    "Review — Next — Est. wait: 0 min",
    "Build — Waiting — Est. wait: 5 min",
  ]);
  await expect(items.nth(1)).toHaveAttribute("value", "2");
  await title.fill("Review");
  await add.click();
  await expect(items.locator("span")).toHaveText([
    "Review — Next — Est. wait: 0 min",
    "Build — Waiting — Est. wait: 5 min",
    "Review — Waiting — Est. wait: 10 min",
  ]);
  await expect(items.nth(2)).toHaveAttribute("value", "3");
  await expect(count).toHaveText("3 tasks waiting");
  await page.screenshot({ path: testInfo.outputPath("queue-desktop.png") });

  await finish.click();
  await expect(items.locator("span")).toHaveText([
    "Build — Next — Est. wait: 0 min",
    "Review — Waiting — Est. wait: 5 min",
  ]);
  await expect(items.nth(0)).toHaveAttribute("value", "1");
  await expect(items.nth(1)).toHaveAttribute("value", "2");
  await expect(count).toHaveText("2 tasks waiting");
  await finish.click();
  await expect(items.locator("span")).toHaveText(["Review — Next — Est. wait: 0 min"]);
  await expect(items.first()).toHaveAttribute("value", "1");
  await finish.click();
  await expect(items).toHaveCount(0);
  await expect(count).toHaveText("Queue empty");
  await expect(finish).toBeDisabled();
});

test("shows full capacity and reopens a slot when the oldest task finishes", async ({ page }, testInfo) => {
  const title = page.getByRole("textbox", { name: "Task title" });
  const add = page.getByRole("button", { name: "Add task" });
  const finish = page.getByRole("button", { name: "Finish next task" });
  const capacity = page.locator("#capacity");
  const count = page.getByRole("status");
  const items = page.getByRole("list", { name: "Waiting tasks" }).getByRole("listitem");

  await expect(capacity).toHaveText("Capacity: 0/5");
  await expect(add).toBeEnabled();

  for (const [index, name] of ["Review", "Build", "Review", "Test", "Ship"].entries()) {
    await title.fill(name);
    await add.click();
    if (index < 4) await expect(capacity).toHaveText(`Capacity: ${index + 1}/5`);
  }

  await expect(capacity).toHaveText("Capacity: 5/5 — Queue full");
  await expect(count).toHaveText("5 tasks waiting");
  await expect(add).toBeDisabled();
  await expect(items).toHaveCount(5);
  await page.screenshot({ path: testInfo.outputPath("queue-full.png") });

  const fullQueue = await items.locator("span").allTextContents();
  await title.fill("Pack");
  await title.press("Enter");
  await expect(items.locator("span")).toHaveText(fullQueue);

  await finish.click();
  await expect(capacity).toHaveText("Capacity: 4/5");
  await expect(count).toHaveText("4 tasks waiting");
  await expect(add).toBeEnabled();
  await expect(items.first().locator("span")).toHaveText("Build — Next — Est. wait: 0 min");
  await expect(items.first()).toHaveAttribute("value", "1");

  await add.click();
  await expect(capacity).toHaveText("Capacity: 5/5 — Queue full");
  await expect(add).toBeDisabled();
  await expect(items.locator("span")).toHaveText([
    "Build — Next — Est. wait: 0 min",
    "Review — Waiting — Est. wait: 5 min",
    "Test — Waiting — Est. wait: 10 min",
    "Ship — Waiting — Est. wait: 15 min",
    "Pack — Waiting — Est. wait: 20 min",
  ]);
});

test("removes only the selected waiting duplicate and restores capacity and Undo", async ({ page }) => {
  const title = page.getByRole("textbox", { name: "Task title" });
  const add = page.getByRole("button", { name: "Add task" });
  const finish = page.getByRole("button", { name: "Finish next task" });
  const undo = page.getByRole("button", { name: "Undo last task" });
  const clear = page.getByRole("button", { name: "Clear queue" });
  const remove = { name: "Remove", exact: true };
  const items = page.getByRole("listitem");
  const details = items.locator("span");
  const capacity = page.locator("#capacity");

  for (const name of ["Finished", "Review", "Build", "Review", "Test"]) {
    await title.fill(name);
    await add.click();
  }
  await finish.click();
  await title.fill("Review");
  await add.click();
  await expect(add).toBeDisabled();
  await expect(undo).toBeDisabled();
  await expect(items.first().getByRole("button", remove)).toHaveCount(0);
  for (const index of [1, 2, 3, 4]) {
    await expect(items.nth(index).getByRole("button", remove)).toBeEnabled();
  }

  await items.nth(2).getByRole("button", remove).click();
  await expect(details).toHaveText([
    "Review — Next — Est. wait: 0 min",
    "Build — Waiting — Est. wait: 5 min",
    "Test — Waiting — Est. wait: 10 min",
    "Review — Waiting — Est. wait: 15 min",
  ]);
  for (const position of [1, 2, 3, 4]) {
    await expect(items.nth(position - 1)).toHaveAttribute("value", String(position));
  }
  await expect(items.first().getByRole("button", remove)).toHaveCount(0);
  await expect(page.getByRole("button", remove)).toHaveCount(3);
  await expect(page.getByRole("status")).toHaveText("4 tasks waiting");
  await expect(capacity).toHaveText("Capacity: 4/5");
  await expect(add).toBeEnabled();
  await expect(finish).toBeEnabled();
  await expect(clear).toBeEnabled();
  await expect(undo).toBeEnabled();

  await undo.click();
  await expect(details).toHaveText([
    "Finished — Next — Est. wait: 0 min",
    "Review — Waiting — Est. wait: 5 min",
    "Build — Waiting — Est. wait: 10 min",
    "Test — Waiting — Est. wait: 15 min",
    "Review — Waiting — Est. wait: 20 min",
  ]);
  await expect(capacity).toHaveText("Capacity: 5/5 — Queue full");
  await expect(add).toBeDisabled();
  await expect(undo).toBeDisabled();
});

test("undo restores the latest task once and refreshes the queue", async ({ page }, testInfo) => {
  const title = page.getByRole("textbox", { name: "Task title" });
  const add = page.getByRole("button", { name: "Add task" });
  const finish = page.getByRole("button", { name: "Finish next task" });
  const undo = page.getByRole("button", { name: "Undo last task" });
  const items = page.getByRole("listitem");
  const capacity = page.locator("#capacity");

  await expect(undo).toBeDisabled();
  for (const name of ["Review", "Build", "Test", "Pack", "Ship"]) {
    await title.fill(name);
    await add.click();
  }
  await finish.click();
  await expect(undo).toBeEnabled();
  await title.fill("Document");
  await add.click();
  await expect(undo).toBeDisabled();
  await finish.click();
  await expect(undo).toBeEnabled();
  await undo.click();

  await expect(items.locator("span")).toHaveText([
    "Build — Next — Est. wait: 0 min",
    "Test — Waiting — Est. wait: 5 min",
    "Pack — Waiting — Est. wait: 10 min",
    "Ship — Waiting — Est. wait: 15 min",
    "Document — Waiting — Est. wait: 20 min",
  ]);
  for (const position of [1, 2, 3, 4, 5]) {
    await expect(items.nth(position - 1)).toHaveAttribute("value", String(position));
  }
  await expect(capacity).toHaveText("Capacity: 5/5 — Queue full");
  await expect(page.getByRole("status")).toHaveText("5 tasks waiting");
  await expect(add).toBeDisabled();
  await expect(undo).toBeDisabled();
  await expect(finish).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath("queue-undo-desktop.png") });
});

test("cancelled clear preserves undo history and confirmed clear and reload reset it", async ({ page }) => {
  const title = page.getByRole("textbox", { name: "Task title" });
  const finish = page.getByRole("button", { name: "Finish next task" });
  const undo = page.getByRole("button", { name: "Undo last task" });
  const clear = page.getByRole("button", { name: "Clear queue" });
  const items = page.getByRole("listitem");

  for (const name of ["Review", "Build"]) {
    await title.fill(name);
    await title.press("Enter");
  }
  await finish.click();
  page.once("dialog", (dialog) => dialog.dismiss());
  await clear.click();
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(items.first().locator("span")).toHaveText("Review — Next — Est. wait: 0 min");

  await finish.click();
  page.once("dialog", (dialog) => dialog.accept());
  await clear.click();
  await expect(items).toHaveCount(0);
  await expect(undo).toBeDisabled();

  await title.fill("Ship");
  await title.press("Enter");
  await finish.click();
  await expect(undo).toBeEnabled();
  await page.reload();
  await expect(undo).toBeDisabled();
});

test("renders task titles as literal text on a narrow screen", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const title = page.getByRole("textbox", { name: "Task title" });
  const markup = "<strong>Review</strong>";
  await title.fill(markup);
  await title.press("Enter");

  const item = page.getByRole("listitem");
  await expect(item.locator("span")).toHaveText(`${markup} — Next — Est. wait: 0 min`);
  await expect(item.locator("strong")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("queue-mobile.png") });

  await page.reload();
  await expect(page.getByRole("listitem")).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveText("Queue empty");
  await expect(page.locator("#capacity")).toHaveText("Capacity: 0/5");
});

test("clears a full queue only after confirmation and refreshes the UI", async ({ page }) => {
  const title = page.getByRole("textbox", { name: "Task title" });
  const add = page.getByRole("button", { name: "Add task" });
  const finish = page.getByRole("button", { name: "Finish next task" });
  const clear = page.getByRole("button", { name: "Clear queue" });
  const capacity = page.locator("#capacity");
  const count = page.getByRole("status");
  const items = page.getByRole("list", { name: "Waiting tasks" }).getByRole("listitem");

  await expect(clear).toBeDisabled();
  const titles = ["Review", "Build", "Review", "Test", "Ship"];
  for (const name of titles) {
    await title.fill(name);
    await add.click();
  }
  const fullQueue = await items.locator("span").allTextContents();
  await expect(clear).toBeEnabled();

  const dismiss = page.waitForEvent("dialog").then(async (dialog) => {
    await dialog.dismiss();
    expect(dialog.type()).toBe("confirm");
  });
  await Promise.all([dismiss, clear.click()]);

  await expect(items.locator("span")).toHaveText(fullQueue);
  await expect(count).toHaveText("5 tasks waiting");
  await expect(capacity).toHaveText("Capacity: 5/5 — Queue full");
  await expect(add).toBeDisabled();
  await expect(finish).toBeEnabled();
  await expect(clear).toBeEnabled();

  const accept = page.waitForEvent("dialog").then(async (dialog) => {
    await dialog.accept();
    expect(dialog.type()).toBe("confirm");
  });
  await Promise.all([accept, clear.click()]);

  await expect(items).toHaveCount(0);
  await expect(count).toHaveText("Queue empty");
  await expect(capacity).toHaveText("Capacity: 0/5");
  await expect(add).toBeEnabled();
  await expect(finish).toBeDisabled();
  await expect(clear).toBeDisabled();
  await expect(title).toBeFocused();

  await title.fill("Pack");
  await title.press("Enter");
  await expect(items.locator("span")).toHaveText(["Pack — Next — Est. wait: 0 min"]);
  await expect(items.first()).toHaveAttribute("value", "1");
  await expect(count).toHaveText("1 task waiting");
  await expect(capacity).toHaveText("Capacity: 1/5");
  await expect(clear).toBeEnabled();

  await finish.click();
  await expect(clear).toBeDisabled();
});
