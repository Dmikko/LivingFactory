import { test, expect } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type {
  Task,
  FactoryState,
  ReviewHistory,
  RevisionEntry,
} from "@factory/contracts";

test("operator-approved revision journey in the running Hub", async ({
  page,
  request,
}) => {
  test.setTimeout(15 * 60 * 1000);
  page.setDefaultTimeout(15000);
  const id = process.env.FACTORY_M4_TASK,
    phase = process.env.FACTORY_M4_PHASE;
  test.skip(
    !id || !phase,
    "Select the historical M4 task and an explicit acceptance phase.",
  );
  const getTask = async (): Promise<Task> =>
    (
      (await (await request.get("/api/live/state")).json()) as FactoryState
    ).tasks.find((t) => t.id === id)!;
  const task = await getTask();
  expect(task.title).toBe("Format queue counts for the Hub");
  const root = task.execution!.runs[0],
    out = "docs/screenshots/milestone-4";
  await mkdir(out, { recursive: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Demo mode", exact: true }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Tasks", exact: true })
    .click();
  await page
    .getByRole("button", { name: new RegExp(id!.slice(0, 12)) })
    .click();
  const dialog = page.getByRole("dialog");
  if (phase === "feedback") {
    expect(task.execution!.runs).toHaveLength(1);
    expect(root.verification?.passed).toBe(2);
    await dialog.getByRole("button", { name: "Review changes" }).click();
    const parent = dialog.getByRole("region", {
      name: "Code review",
      exact: true,
    });
    for (const file of root.files) {
      await parent
        .getByRole("button", { name: new RegExp(file.replaceAll(".", "\\.")) })
        .click();
      await expect(
        parent.getByRole("region", { name: "Unified diff" }),
      ).toContainText("formatQueueCount");
    }
    await parent
      .getByRole("button", { name: "Request changes", exact: true })
      .click();
    await parent
      .getByLabel("Requested modifications")
      .fill(
        'Return "Queue empty" for a count of zero. Add a Node regression test. Preserve existing singular and plural results. Edit only the same two files and run the existing test file.',
      );
    for (const [i, expected] of [
      "Queue empty",
      "1 task",
      "2 tasks",
    ].entries()) {
      if (i)
        await parent.getByRole("button", { name: "Add criterion" }).click();
      const n = i + 1;
      await parent
        .getByLabel("Criterion " + n, { exact: true })
        .fill("Count " + i + " displays " + expected);
      await parent
        .getByLabel("Check " + n, { exact: true })
        .selectOption("example");
      for (const [field, value] of [
        ["Module", "lib/format-queue-count.mjs"],
        ["Export", "formatQueueCount"],
        ["Input (JSON)", String(i)],
        ["Expected (JSON)", JSON.stringify(expected)],
      ])
        await parent.getByLabel(field + " " + n, { exact: true }).fill(value);
    }
    await parent.getByRole("button", { name: "Prepare follow-up" }).click();
    const approve = dialog.getByRole("button", {
      name: "Approve follow-up",
      exact: true,
    });
    await expect(approve).toBeVisible();
    await approve.scrollIntoViewIfNeeded();
    await dialog.screenshot({ path: out + "/pending.png" });
    await approve.click();
    await expect
      .poll(async () => (await getTask()).execution!.runs[1].status, {
        timeout: 630000,
        intervals: [2000, 4000],
      })
      .toMatch(/^(completed|failed|cancelled|timed_out|interrupted)$/);
    const child = (await getTask()).execution!.runs[1];
    console.log(
      "Follow-up receipt",
      JSON.stringify({
        id: child.id,
        status: child.status,
        tokens: child.totalTokens,
        tests: child.verification,
        criteria: child.criterionResults,
        error: child.error,
      }),
    );
    expect(child.status).toBe("completed");
    expect(child.criterionResults).toEqual(["passed", "passed", "passed"]);
    return;
  }
  const child = task.execution!.runs[1];
  expect(child.status).toBe("completed");
  expect(child.followUp!.revision).toBe(root.revisionId);
  await dialog
    .getByRole("button", { name: "Compare revisions", exact: true })
    .click();
  const comparison = dialog.getByRole("region", {
    name: "Revision comparison",
  });
  await expect(
    comparison.getByRole("region", { name: "Unified diff" }),
  ).toContainText("Queue empty");
  await comparison
    .getByRole("heading", { name: "Revision comparison" })
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await dialog.screenshot({ path: out + "/comparison.png" });
  await comparison
    .getByLabel("Compared revision")
    .selectOption(root.revisionId!);
  await expect(comparison.getByText("Identical file contents.")).toBeVisible();
  await comparison
    .getByLabel("Compared revision")
    .selectOption(child.revisionId!);
  await expect(
    comparison.getByRole("region", { name: "Unified diff" }),
  ).toContainText("Queue empty");
  const log = comparison.locator("details").last();
  await log.locator("summary").click();
  await expect(log).toContainText("Isolated Git worktree ready");
  await log.locator("summary").click();
  await comparison
    .getByRole("heading", { name: "Changes between revisions" })
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await dialog.screenshot({ path: out + "/delta.png" });
  const attempt = dialog.locator('[id="attempt-' + child.id + '"]');
  await attempt.getByRole("button", { name: "Review changes" }).click();
  const review = attempt.getByRole("region", {
    name: "Code review",
    exact: true,
  });
  await expect(review.locator("code[title]")).toHaveAttribute(
    "title",
    child.revisionId!,
  );
  for (const file of child.files)
    await review
      .getByRole("button", { name: new RegExp(file.replaceAll(".", "\\.")) })
      .click();
  const url = "/api/live/tasks/" + id + "/runs/" + child.id + "/review/history";
  const history = async (): Promise<ReviewHistory> =>
    await (await request.get(url)).json();
  if (phase === "integrate") {
    expect(process.env.FACTORY_M4_APPROVED_REVISION).toBe(child.revisionId);
    await review
      .getByRole("button", { name: "Approve revision", exact: true })
      .click();
    await review
      .getByRole("button", { name: "Integrate locally", exact: true })
      .click();
    await expect
      .poll(async () => (await history()).records[0]?.status, {
        timeout: 12 * 60 * 1000,
        intervals: [2000, 4000],
      })
      .toMatch(/^(verified|verification_failed|failed|conflict|stale)$/);
  }
  const proof = {
    task: await getTask(),
    revisions: (await (
      await request.get("/api/live/tasks/" + id + "/revisions")
    ).json()) as RevisionEntry[],
    parentHistory: await (
      await request.get(
        "/api/live/tasks/" + id + "/runs/" + root.id + "/review/history",
      )
    ).json(),
    childHistory: await history(),
    events: await (
      await request.get("/api/live/tasks/" + id + "/history")
    ).json(),
  };
  console.log(
    "Integration",
    proof.childHistory.records[0]?.commit_id,
    proof.childHistory.records[0]?.status,
    proof.events.length,
    "events",
  );
  expect(proof.childHistory.records[0]?.status).toBe("verified");
  if (phase === "integrate")
    await writeFile(".cache/m4-proof.json", JSON.stringify(proof));
  else {
    expect(phase).toBe("restore");
    expect(proof).toEqual(
      JSON.parse(await readFile(".cache/m4-proof.json", "utf8")),
    );
  }
  const heading = review.getByRole("heading", { name: /^verified/ });
  await expect(heading).toBeVisible();
  await heading.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await dialog.screenshot({ path: out + "/verified.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await comparison
    .getByRole("heading", { name: "Revision comparison" })
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: out + "/mobile.png" });
});
