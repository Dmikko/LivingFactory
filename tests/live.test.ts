import { expect, it, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  writeFileSync,
  existsSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, basename, resolve } from "node:path";
import { Ledger } from "../apps/api/src/ledger.ts";
import { LiveFactory, limits } from "../apps/api/src/live.ts";
import { api } from "../apps/api/src/server.ts";
import type { CodexAppServerAdapter } from "@factory/contracts";
import { ActionsExecution, awaitRunVisibility } from "../apps/api/src/actions-execution.ts";
import { ActionsHttpError, GitHubActions, actionsIdentityMismatch, offlineInstruction, offlineTest } from "../apps/api/src/actions.ts";

let repo: string, ledger: Ledger;
const input = {
  title: "Check local result",
  instructions: "Create a local note.",
};
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "factory-integration-"));
  execFileSync("git", ["init", "-q", repo]);
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Factory Test",
      "-c",
      "user.email=test@localhost",
      "-c",
      "commit.gpgSign=false",
      "commit",
      "-qm",
      "seed",
      "--allow-empty",
    ],
    { cwd: repo },
  );
  ledger = new Ledger(join(repo, "factory.sqlite"));
});
afterEach(() => {
  if (ledger.db.isOpen) ledger.db.close();
  if (
    dirname(resolve(repo)) === resolve(tmpdir()) &&
    basename(repo).startsWith("factory-integration-")
  )
    rmSync(repo, { recursive: true, force: true });
});
const wait = async (predicate: () => boolean) =>
  expect.poll(predicate, { timeout: 6000 }).toBe(true);
it("retries a delayed run lookup, stops at the deadline, and does not retry forbidden requests", async () => {
  const signal = new AbortController().signal;
  const missing = new ActionsHttpError("GET", "/actions/runs/42", 404);
  let reads = 0;
  const result = await awaitRunVisibility(async () => {
    if (++reads === 1) throw missing;
    return 42;
  }, Date.now() + 5000, signal);
  expect(result).toBe(42);
  expect(reads).toBe(2);
  reads = 0;
  await expect(awaitRunVisibility(async () => {
    reads++;
    throw missing;
  }, Date.now() + 1500, signal)).rejects.toBe(missing);
  expect(reads).toBe(2);
  for (const status of [401, 403]) {
    reads = 0;
    const denied = new ActionsHttpError("GET", "/actions/runs/42", status);
    await expect(awaitRunVisibility(async () => {
      reads++;
      throw denied;
    }, Date.now() + 5000, signal)).rejects.toBe(denied);
    expect(reads).toBe(1);
  }
});

it("resumes a selected failed receipt after a second restart using only completed-run recovery", async () => {
  const initial = new LiveFactory(ledger, repo, undefined, undefined, false);
  const task = await initial.create({ ...input, instructions: offlineInstruction, testFile: offlineTest });
  const run = task.execution!.runs[0];
  Object.assign(run, {
    status: "failed", error: "GitHub Actions request failed (404).", decision: "approved",
    remote: {
      approval: "b".repeat(64), workflowId: 7, workflowSha: "a".repeat(40),
      deadline: Date.now() - 5000, dispatchRequested: true, githubId: 42,
    },
  });
  ledger.save(initial.state);
  let recoveries = 0;
  class ReceiptRecovery extends ActionsExecution {
    override async run(): Promise<never> {
      throw Error("Receipt recovery must never enter the dispatch path.");
    }
    override async reconcileCompleted(
      ...args: Parameters<ActionsExecution["reconcileCompleted"]>
    ) {
      recoveries++;
      if (recoveries === 1) {
        await new Promise<void>((_, reject) => {
          args[4].addEventListener("abort", () => reject(args[4].reason), { once: true });
        });
        return;
      }
      args[3].revisionId = "c".repeat(64);
    }
  }
  const adapter = new ReceiptRecovery(new GitHubActions({
    repo: "example/factory", repoId: 1, appId: "3", installation: "4", bot: 2,
    pem: "unused", ref: "factory-runner-v1", workflowSha: "a".repeat(40),
  }));
  const recovering = new LiveFactory(ledger, repo, undefined, undefined, false, adapter);
  expect(() => recovering.recoverActions(task.id, run.id, 43)).toThrow(/exact/);
  recovering.recoverActions(task.id, run.id, 42);
  await recovering.close();
  expect(ledger.load("live")!.tasks[0].execution!.runs[0].status).toBe("verifying");

  const recovered = new LiveFactory(ledger, repo, undefined, undefined, false, adapter);
  try {
    const restored = recovered.state.tasks[0].execution!.runs[0];
    await wait(() => restored.status === "completed");
    expect(restored.id).toBe(run.id);
    expect(restored.remote?.githubId).toBe(42);
    expect(restored.revisionId).toBe("c".repeat(64));
    recovered.recoverActions(task.id, run.id, 42);
    expect(recoveries).toBe(2);
  } finally {
    await recovered.close();
  }
});
it("keeps a staged run pending when execution is unavailable", async () => {
  const live = new LiveFactory(ledger, repo, undefined, undefined, false);
  const task = await live.create(input);
  const run = task.execution!.runs[0];
  const before = ledger.history("live", task.id);

  expect(() => live.approve(task.id, run.id)).toThrow(/isolated runner/);
  expect(run.status).toBe("pending");
  expect(run.worktree).toBeUndefined();
  expect(ledger.history("live", task.id)).toEqual(before);
});
it("reconciles an ambiguous dispatch after restart and confirms cancellation without dispatching again", async () => {
  const workflowSha = "a".repeat(40);
  let dispatches = 0;
  let cancellations = 0;
  let identityReads = 0;
  let visible = false;
  class FixtureActions extends GitHubActions {
    override async ready() {
      return { workflowId: 7, workflowSha };
    }
    override async dispatch(): Promise<never> {
      dispatches++;
      throw Error("Dispatch reply timed out.");
    }
    override async find() {
      return visible ? 42 : undefined;
    }
    override async get(_runId: string, remote: Parameters<GitHubActions["get"]>[1]) {
      if (++identityReads === 1) throw Error(actionsIdentityMismatch);
      return {
        id: 42, workflow_id: 7, repository: { id: 1 }, head_repository: { id: 1 },
        actor: { id: 2 }, head_sha: remote.workflowSha, event: "workflow_dispatch" as const,
        run_attempt: 1 as const, display_title: "fixture",
        status: cancellations ? "completed" : "in_progress",
        conclusion: cancellations ? "cancelled" : null,
      };
    }
    override async cancel() {
      cancellations++;
    }
  }
  const adapter = new ActionsExecution(new FixtureActions({
    repo: "example/factory", repoId: 1, appId: "3", installation: "4", bot: 2,
    pem: "unused", ref: "factory-runner-v1", workflowSha,
  }));
  const live = new LiveFactory(ledger, repo, undefined, undefined, false, adapter);
  await live.checkRemote();
  const task = await live.create({ ...input, instructions: offlineInstruction, testFile: offlineTest });
  const run = task.execution!.runs[0];
  live.approve(task.id, run.id);
  expect(() => live.approve(task.id, run.id)).toThrow();
  await wait(() => dispatches === 1);
  await live.close();
  expect(ledger.load("live")!.tasks[0].execution!.runs[0].status).toBe("starting");

  visible = true;
  const recovered = new LiveFactory(ledger, repo, undefined, undefined, false, adapter);
  try {
    const restored = recovered.state.tasks[0].execution!.runs[0];
    await wait(() => restored.status === "running");
    expect(restored.remote?.githubId).toBe(42);
    recovered.cancel(task.id);
    await expect.poll(() => restored.status, { timeout: 8500 }).toBe("cancelled");
    expect(cancellations).toBe(1);
    expect(dispatches).toBe(1);
  } finally {
    await recovered.close();
  }
}, 20000);
it("requires exact approval, creates a worktree and recovers the event history and outcome", async () => {
  let calls = 0;
  const adapter: CodexAppServerAdapter = {
    mode: "live",
    async run(t, cwd, sink, _signal, update) {
      calls++;
      update({
        threadId: "test-thread",
        turnId: "test-turn",
        status: "running",
      });
      writeFileSync(join(cwd, "result.txt"), "result");
      sink.emit(t.id, {
        type: "run.activity",
        payload: {
          agentId: "development",
          detail: "Integration fixture executed",
        },
      });
    },
  };
  const f = new LiveFactory(ledger, repo, adapter),
    t = await f.create(input),
    run = t.execution!.runs[0];
  expect(calls).toBe(0);
  expect(run.worktree).toBeUndefined();
  expect(() => f.approve(t.id, "stale")).toThrow();
  f.approve(t.id, run.id);
  expect(() => f.approve(t.id, run.id)).toThrow();
  await wait(() => run.status === "completed");
  expect(calls).toBe(1);
  expect(run.files).toEqual(["result.txt"]);
  expect(existsSync(join(repo, "result.txt"))).toBe(false);
  expect(readFileSync(join(run.worktree!, "result.txt"), "utf8")).toBe(
    "result",
  );
  const history = ledger.history("live", t.id);
  expect(history.every((e) => e.runId === run.id)).toBe(true);
  ledger.db.close();
  ledger = new Ledger(join(repo, "factory.sqlite"));
  expect(new LiveFactory(ledger, repo, adapter).state.tasks[0]).toEqual(t);
  expect(ledger.history("live", t.id)).toEqual(history);
  expect(calls).toBe(1);
});
it("cancels during execution and limits retries to a fresh approved run", async () => {
  const adapter: CodexAppServerAdapter = {
    mode: "live",
    async run(t, _cwd, _sink, signal, update) {
      update({ status: "running" });
      if (t.execution!.runs.length === 1) throw new Error("Fixture failure");
      await new Promise<void>((_, reject) =>
        signal.addEventListener("abort", () => reject(new Error("cancelled")), {
          once: true,
        }),
      );
    },
  };
  const f = new LiveFactory(ledger, repo, adapter),
    t = await f.create(input),
    first = t.execution!.runs[0];
  f.approve(t.id, first.id);
  await wait(() => first.status === "failed");
  f.retry(t.id);
  const next = t.execution!.runs[1];
  expect(next.status).toBe("pending");
  expect(next.id).not.toBe(first.id);
  expect(() => f.approve(t.id, first.id)).toThrow();
  f.approve(t.id, next.id);
  await wait(() => next.status === "running");
  f.cancel(t.id);
  await wait(() => next.status === "cancelled");
  expect(next.worktree).not.toBe(first.worktree);
  expect(() => f.retry(t.id)).toThrow();
});
it("restores demo state and records an interrupted live run without relaunch", async () => {
  const demo = ledger.demo();
  demo.pause(true);
  const before = demo.create("Durable demo");
  const saved = ledger.load("demo")!;
  expect(saved.paused).toBe(true);
  expect(ledger.demo().create("After restart").id).not.toBe(before.id);
  const f = new LiveFactory(ledger, repo),
    t = await f.create(input);
  const snapshot = ledger.load("live")!;
  snapshot.tasks[0].execution!.runs[0].status = "running";
  ledger.save(snapshot);
  const recovered = new LiveFactory(ledger, repo);
  expect(recovered.state.tasks[0].execution!.runs[0].status).toBe(
    "interrupted",
  );
  expect(ledger.history("live", t.id)[0].type).toBe("run.activity");
});
it("rejects foreign-origin commands, stale approvals and unsafe test paths", async () => {
  const app = api(ledger.demo(), 60000, {
    live: new LiveFactory(ledger, repo),
    ledger,
  });
  try {
    const post = (
      url: string,
      payload: object,
      origin = "http://localhost:80",
    ) =>
      app.inject({
        method: "POST",
        url,
        headers: { origin, host: "localhost:80" },
        payload,
      });
    expect(
      (await post("/api/live/tasks", input, "https://example.org")).statusCode,
    ).toBe(403);
    expect(
      (
        await post("/api/live/tasks", {
          ...input,
          testFile: "../escape.test.js",
        })
      ).statusCode,
    ).toBe(400);
    const task = (await post("/api/live/tasks", input)).json();
    expect(
      (await post("/api/live/tasks/" + task.id + "/approve", {})).statusCode,
    ).toBe(400);
    expect(
      (await post("/api/live/tasks/" + task.id + "/cancel", {})).statusCode,
    ).toBe(202);
    expect(
      (
        await post("/api/live/tasks/" + task.id + "/approve", {
          runId: task.execution.runs[0].id,
        })
      ).statusCode,
    ).toBe(409);
  } finally {
    await app.close();
  }
});

it("enforces the deadline and stops an attempt on reported usage", async () => {
  const adapter: CodexAppServerAdapter = {
    mode: "live",
    async run(task, _cwd, _sink, signal, update) {
      update({ status: "running" });
      const stopped = new Promise<void>((_, reject) =>
        signal.addEventListener("abort", () => reject(new Error("Stopped")), {
          once: true,
        }),
      );
      if (task.title === "Usage test") update({ totalTokens: 11 });
      await stopped;
    },
  };
  const f = new LiveFactory(ledger, repo, adapter, {
    ...limits,
    maxWallSecondsPerTask: 1,
    maxTotalTokensPerTask: 10,
  });
  const usage = await f.create({ ...input, title: "Usage test" }),
    first = usage.execution!.runs[0];
  f.approve(usage.id, first.id);
  await wait(() => first.status === "failed");
  expect(first.totalTokens).toBe(11);
  const timed = await f.create(input),
    second = timed.execution!.runs[0];
  f.approve(timed.id, second.id);
  await wait(() => second.status === "timed_out");
});
it("keeps cumulative usage per fresh run and persists one advisory warning", async () => {
  const adapter: CodexAppServerAdapter = {
    mode: "live",
    async run(_task, _cwd, _sink, signal, update) {
      for (const totalTokens of [9, 12, 12, 10])
        update({
          totalTokens,
          inputTokens: totalTokens - 2,
          cachedInputTokens: 4,
          outputTokens: 2,
        });
      expect(signal.aborted).toBe(false);
    },
  };
  const factory = new LiveFactory(ledger, repo, adapter);
  for (let i = 0; i < 2; i++) {
    const t = await factory.create({
      ...input,
      tokenLimit: 10,
      budgetPolicy: "warn",
      softPercent: 80,
      profile: "small",
    });
    const run = t.execution!.runs[0];
    factory.approve(t.id, run.id);
    await wait(() => run.status === "completed");
    expect(run).toMatchObject({
      totalTokens: 12,
      inputTokens: 10,
      outputTokens: 2,
      cachedInputTokens: 4,
      warned: true,
      profile: "small",
    });
    expect(
      ledger
        .history("live", t.id)
        .filter(
          (e) =>
            e.type === "run.activity" &&
            e.payload.detail.includes("soft warning"),
        ),
    ).toHaveLength(1);
  }
});
