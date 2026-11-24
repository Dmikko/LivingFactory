import { test, expect } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FactoryState, ReviewHistory } from "@factory/contracts";

test("review and verify the selected historical revision in the Hub", async ({
  page,
  request,
}) => {
  test.setTimeout(15 * 60 * 1000);
  const id = process.env.FACTORY_REVIEW_TASK,
    rev = process.env.FACTORY_APPROVED_REVISION;
  test.skip(
    !id || !rev,
    "Requires an operator-selected task and an approved revision.",
  );
  const state: FactoryState = await (
    await request.get("/api/live/state")
  ).json();
  const task = state.tasks.find((t) => t.id === id)!,
    run = task.execution!.runs.at(-1)!;
  const directory =
    process.env.FACTORY_SCREENSHOTS ?? "test-results/integration-review";
  await mkdir(directory, { recursive: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Demo mode", exact: true }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Tasks", exact: true })
    .click();
  await page
    .getByRole("button", { name: new RegExp(task.id.slice(0, 12)) })
    .click();
  await page
    .getByRole("button", { name: "Review changes", exact: true })
    .click();
  const review = page.getByRole("region", { name: "Code review", exact: true });
  await expect(review.locator("code[title]")).toHaveAttribute("title", rev!);
  for (const [i, file] of run.files.entries()) {
    await review
      .getByRole("button", { name: new RegExp(file.replaceAll(".", "\\.")) })
      .click();
    const diff = review.getByRole("region", { name: "Unified diff" });
    await expect(diff.locator(".add").first()).toBeVisible();
    await review
      .getByRole("heading", { name: "Code review", exact: true })
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.getByRole("dialog").screenshot({
      path: join(directory, "diff-" + (i + 1) + ".png"),
    });
  }
  await expect(review.getByText(/Execution tests · 2\/2 passed/)).toBeVisible();
  const endpoint =
    "/api/live/tasks/" + id + "/runs/" + run.id + "/review/history";
  const history = async (): Promise<ReviewHistory> =>
    await (await request.get(endpoint)).json();
  const initial = await history();
  if (process.env.FACTORY_RESTART_RECEIPT) {
    expect(initial).toEqual(
      JSON.parse(await readFile(process.env.FACTORY_RESTART_RECEIPT, "utf8")),
    );
    expect(initial.records.find((r) => r.revision === rev)?.status).toBe(
      "verified",
    );
  }
  const record = initial.records.find((r) => r.revision === rev);
  async function command(name: string) {
    const response = page.waitForResponse(
      (res) =>
        res.request().method() === "POST" && res.url().endsWith("/review"),
    );
    await review.getByRole("button", { name, exact: true }).click();
    expect((await response).ok()).toBe(true);
  }
  if (
    !record ||
    !["verified", "integrating", "approved", "verification_failed"].includes(
      record.status,
    )
  )
    await command("Approve revision");
  if (
    !record ||
    !["verified", "integrating", "verification_failed"].includes(record.status)
  )
    await command("Integrate locally");
  if (
    record?.status === "verification_failed" &&
    process.env.FACTORY_RECHECK === "1"
  )
    await command("Recheck integration");
  await expect
    .poll(
      async () =>
        (await history()).records.find((r) => r.revision === rev)?.status,
      { timeout: 12 * 60 * 1000, intervals: [1000, 2500] },
    )
    .not.toBe("integrating");
  const final = (await history()).records.find((r) => r.revision === rev);
  console.log("Integration receipt", JSON.stringify(final));
  await expect(
    review.getByRole("heading", {
      name: new RegExp(
        (final?.status ?? "missing").replaceAll("_", " ") + " ·",
      ),
    }),
  ).toBeVisible();
  await review.locator("summary").click();
  await review
    .getByRole("heading", {
      name: new RegExp(
        (final?.status ?? "missing").replaceAll("_", " ") + " ·",
      ),
    })
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page
    .getByRole("dialog")
    .screenshot({ path: join(directory, "integration.png") });
  expect(final?.status).toBe("verified");
  if (process.env.FACTORY_SAVE_RECEIPT)
    await writeFile(
      process.env.FACTORY_SAVE_RECEIPT,
      JSON.stringify(await history()),
    );
  await expect(
    review.getByText(final!.commit_id!, { exact: true }),
  ).toBeVisible();
});
