import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

const deployed = process.env.LF_BROWSER_URL;
const staging =
  deployed && new URL(deployed).hostname === "staging.factory.dmikko.com";

test("anonymous staging visitors meet the Netlify gate and cannot read or approve Live work", async ({
  page,
  request,
}) => {
  test.skip(!staging, "Requires the protected staging domains.");
  const api = "https://api.staging.factory.dmikko.com";
  expect((await request.get(api + "/api/live/state")).status()).toBe(401);
  const approval = await request.post(
    api + "/api/live/tasks/" + randomUUID() + "/approve",
    {
      headers: { origin: new URL(deployed!).origin },
      data: { runId: randomUUID() },
    },
  );
  expect(approval.status()).toBe(401);
  await page.goto("/");
  await expect(page.locator("body")).toContainText(/Netlify/i);
  await expect(page.locator("body")).toContainText(
    /log in|login|sign in|access required|request access|don.t have access|private project/i,
  );
  await expect(
    page.getByRole("link", { name: "Sign in with GitHub" }),
  ).toHaveCount(0);
  await expect(page.locator(".canvas-host")).toHaveCount(0);
});

test.describe("behind the site access control", () => {
  test.use({ storageState: process.env.LF_BROWSER_SESSION });
  test("the hosted frontend gates the world on an operator session", async ({
    page,
    context,
  }, info) => {
    test.skip(
      Boolean(staging && !process.env.LF_BROWSER_SESSION),
      "Requires a private Netlify owner session.",
    );
    await context.clearCookies({ name: "__Host-lf-session" });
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
});
