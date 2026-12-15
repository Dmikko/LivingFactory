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
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const liveEvents = "/api/live/events";
    // Deliver one complete upstream snapshot, then close this browser's stream.
    // Chromium's offline emulation can leave an established SSE socket open.
    await page.route(
      "**/api/live/events",
      async (route) => {
        const request = route.request();
        const ctl = new AbortController();
        try {
          const upstream = await fetch(request.url(), {
            headers: await request.allHeaders(),
            redirect: "error",
            signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(10000)]),
          });
          expect(upstream.status).toBe(200);
          expect(upstream.headers.get("content-type")).toContain(
            "text/event-stream",
          );
          const reader = upstream
            .body!.pipeThrough(new TextDecoderStream())
            .getReader();
          let body = "";
          while (!/event: snapshot\r?\n[^]*?\r?\n\r?\n/.test(body)) {
            const chunk = await reader.read();
            if (chunk.done)
              throw Error("Upstream closed before the Live snapshot.");
            body += chunk.value;
          }
          const headers = Object.fromEntries(
            [...upstream.headers].filter(([name]) =>
              [
                "content-type",
                "access-control-allow-origin",
                "access-control-allow-credentials",
              ].includes(name),
            ),
          );
          await route.fulfill({ status: upstream.status, headers, body });
        } finally {
          ctl.abort();
        }
      },
      { times: 1 },
    );
    const stream = page.waitForResponse(
      (r) => r.url().endsWith(liveEvents) && r.status() === 200,
    );
    const reconnect = page.waitForResponse(
      async (r) =>
        r.url().endsWith(liveEvents) &&
        r.status() === 200 &&
        Boolean(await r.request().headerValue("last-event-id")),
    );
    await page.getByRole("button", { name: "Demo mode", exact: true }).click();
    expect((await stream).headers()["content-type"]).toContain(
      "text/event-stream",
    );
    await expect(page.locator(".canvas-host")).toHaveAttribute(
      "data-ready",
      "true",
    );
    await page.getByRole("button", { name: "List", exact: true }).click();
    await expect(page.locator(".list-island")).toHaveCount(4);
    expect((await reconnect).headers()["content-type"]).toContain(
      "text/event-stream",
    );
    await expect(page.locator(".world-foot")).toContainText(
      /Live workspace|Codex active/,
    );
    await expect(page.locator(".list-island")).toHaveCount(4);
    await page.screenshot({
      path: info.outputPath("authenticated-factory.png"),
    });
  } finally {
    await context.close();
  }
});
