import { test, expect } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { Goal } from "@factory/contracts";
const cache = ".cache/m5-goal.json",
  proof = ".cache/m5-history.json",
  shots = "docs/screenshots/milestone-5";
test("operator-authorized goal journey in the local Hub", async ({
  page,
  request,
}) => {
  const phase = process.env.FACTORY_M5_PHASE;
  test.skip(!phase, "Explicit planning, dispatch or recovery phase required.");
  test.setTimeout(40 * 60 * 1000);
  await mkdir(shots, { recursive: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Demo mode", exact: true }).click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name: "Goals", exact: true })
    .click();
  if (phase === "plan") {
    expect(process.env.FACTORY_M5_PLAN_APPROVED).toBe("yes");
    await page.getByRole("button", { name: "New goal", exact: true }).click();
    await page
      .getByLabel("Objective", { exact: true })
      .fill(
        "Build a queue status formatter in exactly two dependent tasks. First implement classifyQueue(count) in lib/queue-status.mjs; then implement describeQueue(count) in lib/queue-description.mjs using classifyQueue.",
      );
    await page
      .getByLabel("Constraints", { exact: true })
      .fill(
        "Only the four listed files. Use Node ESM named exports, node:test, no dependencies. First task owns status and its test. Second task imports status and owns description and its test.",
      );
    await page
      .getByLabel("Acceptance criteria", { exact: true })
      .fill(
        "For counts 0, 1, and 2 classifyQueue returns 'empty', 'single', and 'multiple'. describeQueue returns 'Queue empty', '1 waiting', and '2 waiting'. Test these in their respective test files.",
      );
    await page
      .getByLabel(/Allowed files/)
      .fill(
        [
          "lib/queue-status.mjs",
          "tests/queue-status.test.mjs",
          "lib/queue-description.mjs",
          "tests/queue-description.test.mjs",
        ].join("\n"),
      );
    for (const [label, value] of [
      ["Goal token threshold", "288000"],
      ["Run token threshold", "128000"],
      ["Maximum coding runs", "2"],
      ["Goal deadline (minutes)", "30"],
    ])
      await page.getByLabel(label, { exact: true }).fill(value);
    await page.getByLabel(/Authorize verified integration/).check();
    const created = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/live/goals") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Generate plan" }).click();
    const response = await created;
    expect(response.status()).toBe(201);
    const { id } = await response.json();
    await writeFile(cache, JSON.stringify({ id }));
    await expect
      .poll(
        async () =>
          (
            (await (await request.get("/api/live/goals")).json()) as Goal[]
          ).find((g) => g.id === id)!.status,
        { timeout: 150000 },
      )
      .not.toBe("planning");
    await expect(
      page.getByRole("button", { name: "Approve exact plan" }),
    ).toBeVisible();
    await page.locator(".goal-panel").screenshot({ path: shots + "/plan.png" });
    return;
  }
  const { id } = JSON.parse(await readFile(cache, "utf8"));
  const get = async () =>
    ((await (await request.get("/api/live/goals")).json()) as Goal[]).find(
      (g) => g.id === id,
    )!;
  await page.getByLabel("Select goal").selectOption(id);
  if (phase === "execute") {
    expect((await get()).plans.at(-1)?.revision).toBe(
      process.env.FACTORY_M5_APPROVED_REVISION,
    );
    await page.getByRole("button", { name: "Approve exact plan" }).click();
  } else expect(["restore", "review"]).toContain(phase);
  await expect
    .poll(async () => (await get()).status, {
      timeout: 31 * 60000,
      intervals: [2000, 5000],
    })
    .toMatch(/^(completed|blocked|cancelled)$/);
  const goal = await get();
  expect(goal.status, goal.error).toBe("completed");
  expect(goal.steps).toHaveLength(2);
  await page.getByRole("button", { name: "Review combined diff" }).click();
  await expect(
    page.getByText("lib/queue-description.mjs", { exact: true }),
  ).toBeVisible();
  if (phase === "restore" || phase === "review") {
    const file = page.getByText("lib/queue-description.mjs", { exact: true });
    await file.click();
    const patch = page.getByRole("region", { name: "Unified diff" });
    await expect(patch).toContainText("classifyQueue");
    await patch.screenshot({ path: shots + "/diff.png" });
  }
  if (phase === "review") {
    expect(process.env.FACTORY_M5_REVIEWED_COMMIT).toBe(goal.head);
    await page
      .getByRole("button", { name: "Mark combined result reviewed" })
      .click();
    await expect(
      page.getByText("Operator reviewed commit", { exact: false }).first(),
    ).toBeVisible();
    return;
  }
  const tasks = await (await request.get("/api/live/state")).json();
  const history = await Promise.all(
    goal.steps.map(async (s) => ({
      task: tasks.tasks.find((t: { id: string }) => t.id === s.taskId),
      events: await (
        await request.get("/api/live/tasks/" + s.taskId + "/history")
      ).json(),
      revisions: await (
        await request.get("/api/live/tasks/" + s.taskId + "/revisions")
      ).json(),
    })),
  );
  const evidence = { goal, history };
  if (phase === "execute") await writeFile(proof, JSON.stringify(evidence));
  else expect(evidence).toEqual(JSON.parse(await readFile(proof, "utf8")));
  await page
    .locator(".goal-panel")
    .screenshot({ path: shots + "/combined.png" });
});
