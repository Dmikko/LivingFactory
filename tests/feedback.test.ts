import { it, expect, beforeEach, afterEach } from "vitest";
import { writeFile, readFile, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { exampleCommand, examplePassed } from "../apps/api/src/criteria.ts";
import { tmpdir } from "node:os";
import type { CodexAppServerAdapter, Feedback, Task } from "@factory/contracts";
import { Ledger } from "../apps/api/src/ledger.ts";
import { LiveFactory } from "../apps/api/src/live.ts";
import { api } from "../apps/api/src/server.ts";
import { plumbing } from "../apps/api/src/revision.ts";
let repo: string,
  ledger: Ledger,
  live: LiveFactory,
  app: ReturnType<typeof api>,
  task: Task;
let behavior: "pass" | "fail" | "wait";
beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), "factory-feedback-"));
  await plumbing(repo, ["init", "-q", "-b", "main"]);
  await plumbing(repo, [
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@localhost",
    "commit",
    "--allow-empty",
    "-qm",
    "seed",
  ]);
  ledger = new Ledger(join(repo, "ledger.sqlite"));
  behavior = "pass";
  const adapter: CodexAppServerAdapter = {
    mode: "live",
    async run(t, cwd, _sink, signal, update) {
      update({ status: "running" });
      const run = t.execution!.runs.at(-1)!;
      if (!run.followUp) {
        await writeFile(join(cwd, "result.mjs"), "export const count = 1;\n");
        await writeFile(join(cwd, "keep.txt"), "Retain this change\n");
        return;
      }
      expect(await readFile(join(cwd, "result.mjs"), "utf8")).toContain(
        "count = " + run.followUp.depth,
      );
      await writeFile(
        join(cwd, "result.mjs"),
        "export const count = " + (run.followUp.depth + 1) + ";\n",
      );
      if (behavior === "fail") throw Error("Acceptance fixture failed");
      if (behavior === "wait") {
        signal.throwIfAborted();
        await new Promise<void>((_, reject) =>
          signal.addEventListener("abort", () => reject(Error("Stopped")), {
            once: true,
          }),
        );
      }
    },
  };
  live = new LiveFactory(ledger, repo, adapter);
  app = api(ledger.demo(), 60000, { live, ledger });
  task = await live.create({
    title: "Revision fixture",
    instructions: "Create the result",
  });
  const root = task.execution!.runs[0];
  live.approve(task.id, root.id);
  await expect.poll(() => root.status, { timeout: 12000 }).toBe("completed");
}, 20000);
afterEach(async () => {
  await app.close();
  await rm(repo, { recursive: true, force: true });
});
const url = (run: string) =>
  "/api/live/tasks/" + task.id + "/runs/" + run + "/review";
function post(path: string, body: object) {
  return app.inject({
    method: "POST",
    url: path,
    payload: body,
    headers: { host: "localhost", origin: "http://localhost" },
  });
}
function feedback(): Feedback {
  return {
    revision: task.execution!.runs[0].revisionId!,
    feedback: "Show two.",
    criteria: [{ kind: "human", description: "Review wording" }],
  };
}
it("pins feedback, deduplicates submissions and compares immutable results across restart", async () => {
  const root = task.execution!.runs[0],
    parent = root.revisionId!,
    request = feedback();
  expect(
    (await post(url(root.id), { action: "rejected", revision: parent }))
      .statusCode,
  ).toBe(200);
  expect(
    (await post(url(root.id), { action: "integrate", revision: parent }))
      .statusCode,
  ).toBe(409);
  const [a, b] = await Promise.all([
    post(url(root.id) + "/feedback", request),
    post(url(root.id) + "/feedback", request),
  ]);
  expect(a.statusCode).toBe(200);
  expect(b.json().id).toBe(a.json().id);
  expect(
    (
      await post(url(root.id) + "/feedback", {
        ...request,
        feedback: "Different",
      })
    ).statusCode,
  ).toBe(409);
  const child = task.execution!.runs[1];
  expect(task.execution!.runs).toHaveLength(2);
  expect(child.status).toBe("pending");
  expect(child.worktree).toBeUndefined();
  await writeFile(
    join(root.worktree!, "result.mjs"),
    "Historical worktree edited by operator",
  );
  expect(
    (await post(url(root.id), { action: "integrate", revision: parent }))
      .statusCode,
  ).toBe(409);
  expect(() => live.approve(task.id, root.id)).toThrow();
  live.approve(task.id, child.id);
  await expect.poll(() => child.status, { timeout: 12000 }).toBe("completed");
  expect(child.worktree).not.toBe(root.worktree);
  expect(await readFile(join(root.worktree!, "result.mjs"), "utf8")).toBe(
    "Historical worktree edited by operator",
  );
  const query =
    "/api/live/tasks/" +
    task.id +
    "/revisions/compare?from=" +
    parent +
    "&to=" +
    child.revisionId;
  const compare = (await app.inject(query)).json();
  expect(compare.files.map((f: { path: string }) => f.path)).toEqual([
    "result.mjs",
  ]);
  expect(compare.inherited).toEqual(["keep.txt"]);
  expect(
    (await post(url(child.id), { action: "approved", revision: parent }))
      .statusCode,
  ).toBe(409);
  expect(
    (
      await post(url(child.id), {
        action: "approved",
        revision: child.revisionId,
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (
      await post(url(root.id), {
        action: "integrate",
        revision: child.revisionId,
      })
    ).statusCode,
  ).toBe(409);
  const history = (await app.inject(url(root.id) + "/history")).json(),
    approvedComparison = (await app.inject(query)).json();
  await app.close();
  ledger = new Ledger(join(repo, "ledger.sqlite"));
  live = new LiveFactory(ledger, repo);
  app = api(ledger.demo(), 60000, { live, ledger });
  expect(live.state.tasks[0]).toEqual(task);
  expect((await app.inject(query)).json()).toEqual(approvedComparison);
  expect((await app.inject(url(root.id) + "/history")).json()).toEqual(history);
  expect((await post(url(root.id) + "/feedback", request)).json().id).toBe(
    child.id,
  );
  expect(live.state.tasks[0].execution!.runs).toHaveLength(2);
}, 30000);
it("requires approval at each generation and stops at the correction limit", async () => {
  const runs = task.execution!.runs;
  for (let depth = 1; depth <= 3; depth++) {
    const parent = runs.at(-1)!;
    const r = await post(url(parent.id) + "/feedback", {
      ...feedback(),
      revision: parent.revisionId,
    });
    expect(r.statusCode).toBe(200);
    const child = runs.at(-1)!;
    expect(child.followUp?.depth).toBe(depth);
    expect(child.status).toBe("pending");
    live.approve(task.id, child.id);
    await expect.poll(() => child.status, { timeout: 12000 }).toBe("completed");
  }
  const last = runs.at(-1)!;
  expect(
    (
      await post(url(last.id) + "/feedback", {
        ...feedback(),
        revision: last.revisionId,
      })
    ).statusCode,
  ).toBe(409);
  expect(runs).toHaveLength(4);
}, 45000);
it("requires both a passing assertion and its receipt for an operator example", async () => {
  const cwd = task.execution!.runs[0].worktree!;
  const example = {
    kind: "example" as const,
    module: "sample.mjs",
    name: "format",
    input: 0,
    expected: "Queue empty",
    description: "Empty status",
  };
  const check = () => {
    const proc = spawnSync(process.execPath, exampleCommand(example), {
      cwd,
      encoding: "utf8",
    });
    return proc.status === 0 && examplePassed(proc.stdout);
  };
  await writeFile(
    join(cwd, example.module),
    'export const format = () => "Queue empty";',
  );
  expect(check()).toBe(true);
  await writeFile(
    join(cwd, example.module),
    'export const format = () => "0 tasks";',
  );
  expect(check()).toBe(false);
  await writeFile(join(cwd, example.module), "process.exit(0);");
  expect(check()).toBe(false);
});
it("retains a failed correction, requires a new approval for retry, and bounds cancellation and retries", async () => {
  const root = task.execution!.runs[0];
  await post(url(root.id) + "/feedback", feedback());
  const child = task.execution!.runs[1];
  behavior = "fail";
  live.approve(task.id, child.id);
  await expect.poll(() => child.status, { timeout: 12000 }).toBe("failed");
  expect(child.error).toContain("Acceptance fixture failed");
  expect(
    (
      await post(url(child.id), {
        action: "approved",
        revision: child.revisionId,
      })
    ).statusCode,
  ).toBe(409);
  live.retry(task.id);
  const retry = task.execution!.runs[2];
  expect(retry.followUp).toEqual(child.followUp);
  expect(retry.status).toBe("pending");
  behavior = "wait";
  live.approve(task.id, retry.id);
  await expect.poll(() => retry.status).toBe("running");
  live.cancel(task.id);
  await expect.poll(() => retry.status).toBe("cancelled");
  expect(() => live.retry(task.id)).toThrow();
}, 30000);
