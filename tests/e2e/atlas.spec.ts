import { test, expect } from "@playwright/test";

test("map layout, camera controls and responsive world", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto("/");
  const map = page.locator(".canvas-host"),
    labels = page.locator(".map-label");
  await expect(map).toHaveAttribute("data-ready", "true");
  await expect(labels).toHaveCount(4);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: info.outputPath("desktop.png"),
    fullPage: true,
  });
  const initial = await labels.first().boundingBox();
  // The planning agent stands just right of the atelier at the default camera pose.
  const next = (await labels.nth(1).boundingBox())!;
  const center = initial!.x + initial!.width / 2;
  const scale = (next.x + next.width / 2 - center) / 11.75;
  await page.mouse.click(center + 0.42 * scale, initial!.y - 1.42 * scale);
  await expect(page.getByRole("heading", { name: "Piper" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect
    .poll(async () => (await labels.first().boundingBox())!.x)
    .toBeLessThan(initial!.x - 5);
  await page.getByRole("button", { name: "Reset camera" }).click();
  await expect
    .poll(async () =>
      Math.abs((await labels.first().boundingBox())!.x - initial!.x),
    )
    .toBeLessThan(2);
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(page.locator(".list-island")).toHaveCount(4);
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await expect(map).toHaveAttribute("data-ready", "true");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("canvas")).toBeVisible();
  const surface = await map.boundingBox();
  for (const label of await labels.all()) {
    const box = (await label.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(surface!.x);
    expect(box.x + box.width).toBeLessThanOrEqual(surface!.x + surface!.width);
  }
  await page.screenshot({
    path: info.outputPath("mobile.png"),
    fullPage: true,
  });
  await labels.nth(1).click();
  await expect(
    page.getByRole("heading", { name: "Development Island" }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
