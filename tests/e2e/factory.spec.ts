import { test, expect } from "@playwright/test";

test("explore the world, inspect a team, create work, pause, resume and approve", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto("/");
  await expect(page.locator(".canvas-host")).toHaveAttribute(
    "data-ready",
    "true",
  );
  await expect(page.getByText("Demo mode", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByText("Simulation paused")).toBeVisible();
  for (const name of ["Planning", "Development", "Quality", "Operations"]) {
    await page.locator(".map-label").filter({ hasText: name }).click();
    await expect(
      page.getByRole("dialog").getByRole("heading", { name: name + " Island" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Close panel" }).click();
  }
  await page.locator(".map-label").filter({ hasText: "Planning" }).click();
  await page.getByRole("button", { name: /Piper/ }).click();
  await expect(page.getByRole("heading", { name: "Piper" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByLabel("Task title").fill("Exercise the release journey");
  await page.getByRole("button", { name: "Create task" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Exercise the release journey" }),
  ).toBeVisible();
  await expect(dialog.getByText("Queued", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Tasks", exact: true })
    .click();
  await page
    .getByRole("button", { name: /Exercise the release journey/ })
    .click();
  await expect(
    dialog.getByText("Awaiting approval", { exact: true }),
  ).toBeVisible({ timeout: 20000 });
  await page.keyboard.press("Escape");
  await page
    .getByRole("navigation")
    .getByRole("button", { name: /Approvals/ })
    .click();
  await page
    .locator(".approval-row")
    .filter({ hasText: "Exercise the release journey" })
    .getByRole("button", { name: "Approve", exact: true })
    .click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Tasks", exact: true })
    .click();
  await page.getByLabel("Filter tasks").selectOption("Completed");
  await page
    .getByRole("button", { name: /Exercise the release journey/ })
    .click();
  await expect(dialog.getByText("100%")).toBeVisible();
  await expect(
    dialog.getByText("Task completed", { exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("mobile WebGL fallback supports island and agent inspection", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const native = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      value: function (
        this: HTMLCanvasElement,
        kind: string,
        ...args: unknown[]
      ) {
        if (kind.startsWith("webgl")) return null;
        return Reflect.apply(native, this, [kind, ...args]);
      },
    });
  });
  await page.goto("/");
  await expect(page.getByText(/WebGL is unavailable/)).toBeVisible();
  await page
    .locator(".list-island")
    .filter({ hasText: "Quality Island" })
    .getByRole("button", { name: /Iris/ })
    .click();
  await expect(page.getByRole("heading", { name: "Iris" })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
