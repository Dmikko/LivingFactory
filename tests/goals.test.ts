import { beforeEach, afterEach, it, expect } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { validatePlan } from "@factory/contracts";
import type {
  Goal,
  GoalInput,
  GoalPlan,
  CodexAppServerAdapter,
} from "@factory/contracts";
import { Goals } from "../apps/api/src/goals.ts";
import { LiveFactory } from "../apps/api/src/live.ts";
import { Ledger } from "../apps/api/src/ledger.ts";
import { plumbing } from "../apps/api/src/revision.ts";
import type { verifyIntegration } from "../apps/api/src/verification.ts";
const spec: GoalInput = {
  objective: "Develop a queue",
  constraints: "Local files only",
  acceptance: "Both steps pass",
  paths: ["one.mjs", "one.test.mjs", "two.mjs", "two.test.mjs"],
  tokens: 60000,
  runTokens: 32000,
  maxRuns: 3,
  minutes: 15,
  internal: true,
};
const graph: GoalPlan = {
  risk: "ordinary",
  riskReason: "Local only",
  tasks: ["one", "two"].map((key, i) => ({
    key,
    title: key,
    paths: [key + ".mjs", key + ".test.mjs"],
    deliverable: "Implement " + key,
    verification: "Verify " + key,
    testFile: key + ".test.mjs",
    dependencies: i ? ["one"] : [],
    complexity: "small",
  })),
};
let root: string,
  ledger: Ledger,
  live: LiveFactory,
  goals: Goals,
  starts: string[],
  bad: boolean,
  usage: number,
  checks: string[][];
const adapter: CodexAppServerAdapter = {
  mode: "live",
  async run(t, cwd, _sink, signal, update) {
    starts.push(t.title);
    update({
      status: "running",
      totalTokens: usage,
      inputTokens: usage - 2,
      cachedInputTokens: 10,
      outputTokens: 2,
    });
    update({ totalTokens: usage });
    signal.throwIfAborted();
    if (t.title === "two")
      expect(await readFile(join(cwd, "one.mjs"), "utf8")).toContain("one");
    await writeFile(
      join(cwd, t.title + ".mjs"),
      "export default '" + t.title + "'\n",
    );
    await writeFile(join(cwd, t.execution!.testFile!), "// fixture\n");
    update({
      verification: {
        file: t.execution!.testFile!,
        tests: 1,
        passed: bad ? 0 : 1,
        exitCode: bad ? 1 : 0,
      },
    });
    if (bad) throw Error("Failed assertion in queue case.");
  },
};
const verify: typeof verifyIntegration = async (
  _cwd,
  _run,
  record,
  _head,
  _ref,
  prior = [],
) => {
  checks.push(prior);
  record({ name: "Fixture verification", exit: 0, detail: "Passed" });
  return true;
};
function boot() {
  ledger = new Ledger(join(root, ".factory.sqlite"));
  live = new LiveFactory(ledger, root, adapter);
  goals = new Goals(
    ledger,
    live,
    async (_id, _brief, _cwd, _signal, update) => {
      update({ totalTokens: 100, inputTokens: 98, outputTokens: 2 });
      return graph;
    },
    verify,
  );
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "goal-test-"));
  await plumbing(root, ["init", "-q", "-b", "main"]);
  await plumbing(root, [
    "-c",
    "user.name=Factory",
    "-c",
    "user.email=test@localhost",
    "commit",
    "--allow-empty",
    "-qm",
    "base",
  ]);
  starts = [];
  checks = [];
  bad = false;
  usage = 100;
  boot();
});
afterEach(async () => {
  await goals.close();
  await live.close();
  ledger.db.close();
  await rm(root, { recursive: true, force: true });
});
async function planned(input = spec) {
  const g = await goals.create(input);
  await expect.poll(() => g.status).toBe("review");
  return g;
}
const cmd = (g: Goal, act: string, feedback?: string) =>
  goals.command(g.id, act, g.plans.at(-1)!.revision, feedback);
async function until(g: Goal, ok: () => boolean) {
  await expect
    .poll(
      async () => {
        await Promise.all([goals.tick(), goals.tick()]);
        return ok();
      },
      { timeout: 22000, interval: 50 },
    )
    .toBe(true);
}
it("rejects invalid graphs, missing tests and scope expansion", () => {
  for (const patch of [
    { key: "two" },
    { dependencies: ["two"] },
    { dependencies: ["missing"] },
    { paths: ["evil.mjs"] },
    { testFile: "two.test.mjs" },
  ])
    expect(() =>
      validatePlan(
        { ...graph, tasks: [{ ...graph.tasks[0], ...patch }, graph.tasks[1]] },
        spec,
      ),
    ).toThrow();
});
it("binds immutable approval, verifies dependencies, resumes from the exact promoted commit", async () => {
  let g = await planned();
  const stale = g.plans[0].revision;
  await goals.tick();
  expect(starts).toEqual([]);
  cmd(g, "replan", "Clarify the wording");
  await expect.poll(() => g.plans.length).toBe(2);
  expect(() => goals.command(g.id, "approve", stale)).toThrow();
  cmd(g, "approve");
  cmd(g, "pause");
  await goals.tick();
  expect(starts).toEqual([]);
  cmd(g, "resume");
  await until(g, () => g.steps[0].status === "complete");
  const first = g.head;
  await goals.close();
  await live.close();
  ledger.db.close();
  boot();
  g = goals.get(g.id);
  await until(g, () => g.status === "completed");
  expect(() => cmd(g, "reviewed", g.base)).toThrow();
  cmd(g, "reviewed", g.head);
  cmd(g, "reviewed", g.head);
  expect(g.reviewed?.commit).toBe(g.head);
  expect(
    g.log.filter((e) => e.detail.startsWith("Operator reviewed final commit")),
  ).toHaveLength(1);
  expect(starts).toEqual(["one", "two"]);
  expect(g.steps[1].base).toBe(first);
  expect(checks).toEqual([[], ["one.test.mjs"]]);
  expect(goals.metrics(g).totalTokens).toBe(400);
  expect((await plumbing(root, ["rev-parse", "main"])).trim()).toBe(g.base);
  expect((await plumbing(root, ["rev-parse", g.branch])).trim()).toBe(g.head);
}, 45000);
it("blocks a dependent dispatch if the verified goal branch was moved", async () => {
  const g = await planned();
  cmd(g, "approve");
  await until(g, () => g.steps[0].status === "complete");
  await plumbing(root, [
    "update-ref",
    "refs/heads/" + g.branch,
    g.base,
    g.head,
  ]);
  await until(g, () => g.status === "blocked");
  expect(starts).toEqual(["one"]);
  expect(g.error).toContain("diverged");
  expect(g.steps[1].status).toBe("blocked");
}, 30000);
it("refuses a modified budget after plan approval", async () => {
  const g = await planned();
  cmd(g, "approve");
  g.input.maxRuns++;
  await goals.tick();
  expect(g.status).toBe("blocked");
  expect(starts).toEqual([]);
});
it("requires explicit promotion for a plan without internal integration", async () => {
  const g = await planned({ ...spec, internal: false });
  cmd(g, "approve");
  await until(g, () => g.status === "blocked");
  expect(g.head).toBe(g.base);
  expect(starts).toEqual(["one"]);
  expect(() => cmd(g, "advance", "wrong")).toThrow();
  cmd(g, "advance", g.steps[0].revision);
  await until(g, () => g.steps[0].status === "complete");
  cmd(g, "cancel");
  await goals.tick();
  expect(g.status).toBe("cancelled");
  expect(starts).toEqual(["one"]);
}, 30000);
it("preserves failed attempts, backs off and stops on repeated diagnosis", async () => {
  bad = true;
  const g = await planned();
  cmd(g, "approve");
  await until(g, () => g.steps[0].status === "backoff");
  await goals.tick();
  expect(starts).toHaveLength(1);
  g.steps[0].retryAt = 0;
  await until(g, () => g.status === "blocked");
  expect(starts).toEqual(["one", "one"]);
  expect(g.head).toBe(g.base);
  expect(g.error).toContain("Failed assertion");
  expect(goals.metrics(g).repairs).toBe(1);
}, 30000);
it("prevents further dispatch after observed budget exhaustion", async () => {
  usage = 1100;
  const g = await planned({ ...spec, tokens: 1000, runTokens: 1000 });
  cmd(g, "approve");
  await until(g, () => g.status === "blocked");
  expect(starts).toEqual(["one"]);
  expect(g.error).toContain("budget exhausted");
  expect(g.head).toBe(g.base);
}, 30000);
