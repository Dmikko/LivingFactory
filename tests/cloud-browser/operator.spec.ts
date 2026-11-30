import { test, expect } from "@playwright/test";
test("authorized operator receives a live projection after reconnect", async ({
  browser,
}, info) => {
  const storageState = process.env.LF_BROWSER_SESSION;
  const baseURL = process.env.LF_BROWSER_URL;
  test.skip(
    !storageState || !baseURL,
    "Requires an approved deployed origin and a private authorized browser session.",
  );
  const context = await browser.newContext({ storageState, baseURL });
  const page = await context.newPage();
  try {
    const stream = page.waitForResponse(
      (r) => r.url().endsWith("/api/events") && r.status() === 200,
    );
    await page.goto("/");
    expect((await stream).headers()["content-type"]).toContain(
      "text/event-stream",
    );
    await expect(
      page.getByRole("button", { name: "List", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "List", exact: true }).click();
    await expect(page.locator(".list-island")).toHaveCount(4);
    await context.setOffline(true);
    await page
      .waitForEvent("requestfailed", {
        predicate: (r) => r.url().endsWith("/api/events"),
        timeout: 20000,
      })
      .catch(() => undefined);
    const reconnect = page.waitForRequest(
      (r) =>
        r.url().endsWith("/api/events") &&
        Boolean(r.headers()["last-event-id"]),
    );
    await context.setOffline(false);
    await reconnect;
    await expect(page.locator(".list-island")).toHaveCount(4);
    await page.screenshot({
      path: info.outputPath("authenticated-factory.png"),
    });
  } finally {
    await context.close();
  }
});
