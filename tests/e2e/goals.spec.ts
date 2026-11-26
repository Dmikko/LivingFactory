import { test, expect } from "@playwright/test";
test("Live goal editor exposes explicit scope, budgets and branch authorization", async ({
  page,
}, info) => {
  await page.goto("/");
  const nav = page.getByRole("navigation");
  await expect(nav.getByRole("button", { name: "Goals" })).toHaveCount(0);
  await page.getByRole("button", { name: "Demo mode", exact: true }).click();
  await nav.getByRole("button", { name: "Goals", exact: true }).click();
  await page.getByRole("button", { name: "New goal" }).click();
  await page
    .getByLabel("Objective", { exact: true })
    .fill("Local queue summary");
  await expect(
    page.getByLabel(/Authorize verified integration/),
  ).not.toBeChecked();
  await expect(page.getByLabel("Goal token threshold")).toHaveValue("96000");
  await page.getByRole("button", { name: "Generate plan" }).click();
  await expect(page.getByLabel("Constraints", { exact: true })).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: info.outputPath("goal-editor-mobile.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Live mode", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Factory overview" }),
  ).toBeVisible();
});
