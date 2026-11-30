import { test, expect } from "@playwright/test";
test("the hosted frontend gates the world on an operator session", async ({
  page,
}, info) => {
  const deployed = process.env.LF_BROWSER_URL;
  if (!deployed)
    await page.route(
      "https://api.staging.factory.dmikko.com/api/session",
      (r) =>
        r.fulfill({
          status: 401,
          contentType: "application/json",
          headers: {
            "access-control-allow-origin": "http://127.0.0.1:5195",
            "access-control-allow-credentials": "true",
          },
          body: "{}",
        }),
    );
  await page.goto("/");
  const link = page.getByRole("link", { name: "Sign in with GitHub" });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute(
    "href",
    /^https:\/\/api\.(staging\.)?factory\.dmikko\.com\/api\/auth\/login/,
  );
  await expect(page.locator(".canvas-host")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("sign-in.png") });
});
