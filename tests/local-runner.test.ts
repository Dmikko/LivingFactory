import { randomBytes, randomUUID } from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { claimedJob, examJob, type CodexAppServerAdapter } from "@factory/contracts";
import { pollOnce } from "../apps/api/src/local-runner.ts";
import { localWeightedUnits, signedResult } from "../apps/api/src/local-result.ts";
import { Ledger } from "../apps/api/src/ledger.ts";
import { LiveFactory } from "../apps/api/src/live.ts";
import { api } from "../apps/api/src/server.ts";
import { gateway } from "../apps/api/src/gateway.ts";

const token = randomBytes(32).toString("hex");
const internal = randomBytes(32).toString("hex");
const specHash = "c".repeat(64);
const base = "a".repeat(40);
const file = "examples/queue-board/queue.test.mjs";
const claim = { kind: "probe" };
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const close of cleanup.splice(0)) await close();
});

async function fixture(approve = true, db = ":memory:", execution = false, repo = process.cwd(), approvedBase = base) {
  const ledger = new Ledger(db);
  const live = new LiveFactory(ledger, repo, undefined, undefined, false);
  const app = api(ledger.demo(), 6500, { live, ledger }, internal, token, execution);
  cleanup.push(() => app.close());
  const task = await live.create(
    { title: "Test", instructions: "Test the queue", testFile: file },
    { id: "LIVE-" + randomUUID(), base: approvedBase,
      exam: { issueId: "101", number: 1, approvalId: "7", paths: [file] } },
  );
  const run = task.execution!.runs[0];
  if (approve) live.approve(task.id, run.id, undefined, specHash);
  const post = (op: string, payload: object, secret = token) =>
    app.inject({ method: "POST", url: "/api/runner/" + op,
      headers: { authorization: "Bearer " + secret }, payload });
  async function reserve() {
    const { runId, lease, approval } = claimedJob.parse((await post("claim", claim)).json());
    return { runId, lease, approval };
  }
  return { app, live, ledger, task, run, post, reserve };
}

it("isolates runner credentials and does not expose unapproved work", async () => {
  const { post, app } = await fixture(false);
  for (const op of ["claim", "heartbeat", "result"]) {
    expect((await post(op, claim, internal)).statusCode).toBe(401);
    expect((await post(op, claim, "invalid")).statusCode).toBe(401);
  }
  expect((await app.inject({ url: "/api/live/state",
    headers: { authorization: "Bearer " + token } })).statusCode).toBe(401);
  expect((await post("claim", claim)).json()).toBeNull();
});

it("reserves exactly once and binds the approved scope without leaking the lease", async () => {
  const { post, run, live, ledger } = await fixture();
  const replies = await Promise.all([post("claim", claim), post("claim", claim)]);
  expect(replies.map(r => r.statusCode).sort()).toEqual([200, 409]);
  const job = claimedJob.parse(replies.find(r => r.statusCode === 200)!.json());
  expect(job).toMatchObject({ runId: run.id, base, specHash,
    job: { paths: [file], testFile: file, approvalId: "7" } });
  expect(live.occupied).toBe(true);
  expect(JSON.stringify(ledger.load("live"))).not.toContain(job.lease);
  expect(run.remote).toBeUndefined();
});

it("renews until the deadline and stops after operator cancellation", async () => {
  const { reserve, live, post, task, run } = await fixture();
  const proof = await reserve();
  const original = run.probe!.expires!;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(original - 1000);
  expect((await post("heartbeat", proof)).json()).toEqual({ stop: false, expires: original + 29000 });
  expect((await post("heartbeat", { ...proof, lease: randomUUID() })).json()).toEqual({ stop: true });
  live.cancel(task.id);
  expect((await post("heartbeat", proof)).json()).toEqual({ stop: true });
  expect((await post("result", { ...proof, outcome: "acknowledged" })).statusCode).toBe(409);
  expect(run.status).toBe("cancelled");
  expect(live.occupied).toBe(false);
});

it("does not extend a lease beyond Core's deadline or admit a second task", async () => {
  const { task, live, reserve, run, post } = await fixture(false);
  const end = Date.now() + 15000;
  live.approve(task.id, run.id, end, specHash);
  const proof = await reserve();
  const next = await live.create(
    { title: "Next", instructions: "Test", testFile: file },
    { id: "LIVE-" + randomUUID(), base,
      exam: { issueId: "102", number: 2, approvalId: "8", paths: [file] } },
  );
  expect(() => live.approve(next.id, next.execution!.runs[0].id, undefined, specHash)).toThrow();
  expect((await post("heartbeat", proof)).json()).toEqual({ stop: false, expires: end });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(end);
  expect((await post("heartbeat", proof)).json()).toEqual({ stop: true });
  expect(run.status).toBe("timed_out");
});

it("expires without reassigning the approved attempt or accepting late results", async () => {
  const { reserve, post, run } = await fixture();
  const proof = await reserve();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(run.probe!.expires!);
  expect((await post("heartbeat", proof)).json()).toEqual({ stop: true });
  expect((await post("result", { ...proof, outcome: "acknowledged" })).statusCode).toBe(409);
  expect((await post("claim", claim)).json()).toBeNull();
  expect(run.status).toBe("timed_out");
});

it("persists one receipt across restart and rejects changes or forged verification", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lf-probe-"));
  const file = join(dir, "ledger.db");
  const { app, post, reserve, live, run } = await fixture(true, file);
  const receipt = { ...await reserve(), outcome: "acknowledged" };
  expect((await post("result", { ...receipt, approval: specHash })).statusCode).toBe(409);
  expect((await post("result", { ...receipt, revisionId: base })).statusCode).toBe(400);
  expect((await post("result", receipt)).statusCode).toBe(200);
  const seq = live.state.sequence;
  expect((await post("result", receipt)).statusCode).toBe(200);
  expect(live.state.sequence).toBe(seq);
  expect(run.revisionId).toBeUndefined();
  expect(run.status).toBe("interrupted");
  await app.close();
  const next = await fixture(false, file);
  const restored = next.live.state.sequence;
  expect((await next.post("result", receipt)).statusCode).toBe(200);
  expect((await next.post("result", { ...receipt, outcome: "failed" })).statusCode).toBe(409);
  expect(next.live.state.sequence).toBe(restored);
  await next.app.close();
  unlinkSync(file);
  rmdirSync(dir);
});

it("forwards the runner bearer only for exact gateway paths", async () => {
  const transport = vi.fn(async () => Response.json(null));
  const proxy = gateway({ origin: "https://web.test", api: "https://api.test",
    clientId: "id", clientSecret: "secret", operatorIds: ["1"], core: "http://core:8081",
    coreToken: internal, runnerProbes: true }, transport);
  cleanup.push(() => proxy.close());
  for (const operation of ["claim", "claim?other", "claim/other"]) {
    const result = await proxy.inject({ method: "POST", url: "/api/runner/" + operation,
      headers: { host: "api.test", authorization: "Bearer " + token }, payload: claim });
    expect(result.statusCode).toBe(operation === "claim" ? 200 : 403);
  }
  expect(transport).toHaveBeenCalledTimes(1);
  expect(transport).toHaveBeenCalledWith("http://core:8081/api/runner/claim",
    expect.objectContaining({ headers: { Authorization: "Bearer " + token, "content-type": "application/json" } }));
});

it("runs the outbound CLI once against a loopback Core without Codex", async () => {
  const { app, run } = await fixture();
  const url = await app.listen({ host: "127.0.0.1", port: 0 });
  const dir = mkdtempSync(join(tmpdir(), "lf-probe-"));
  const path = join(dir, "token");
  try {
    writeFileSync(path, token, { mode: 0o600 });
    const result = await promisify(execFile)(process.execPath, ["scripts/local-runner.mjs", "--once"], {
      env: { ...process.env, FACTORY_RUNNER_URL: url, FACTORY_RUNNER_TOKEN_FILE: path },
      timeout: 15000, windowsHide: true,
    });
    expect(result.stdout).toContain(run.id);
    expect(result.stdout).not.toContain(token);
    expect(run.probe?.outcome).toBe("acknowledged");
  } finally {
    unlinkSync(path);
    rmdirSync(dir);
  }
}, 20000);

it.each([
  { metric: "totalTokens", limit: 500000, totalTokens: 500001, outputTokens: 3600 },
  { metric: "weightedUnits", limit: 1800000, totalTokens: 362000, outputTokens: 3600 },
  { metric: "outputTokens", limit: 8192, totalTokens: 327000, outputTokens: 8193 },
] as const)("persists a local $metric abort from cumulative reports and keeps hosted scope capped", async (crossing) => {
  const repo = mkdtempSync(join(tmpdir(), "lf-budget-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-m", "Base");
  const approvedBase = git("rev-parse", "HEAD");
  const { task, live, ledger, post, run } = await fixture(true, ":memory:", true, repo, approvedBase);
  cleanup.push(async () => { rmSync(repo, { recursive: true, force: true }); });
  const ordinary = await live.create({ title: "Ordinary task", instructions: "Inspect the queue" });
  expect(ordinary.execution!.runs[0].tokenLimit).toBe(32000);
  expect(run.tokenLimit).toBe(500000);
  expect(run.local!.deadline - Date.parse(run.requested)).toBeLessThanOrEqual(601000);
  expect(run.local!.deadline - Date.parse(run.decided!)).toBeGreaterThan(599000);

  const intermediate = { totalTokens: 322122, inputTokens: 318557, cachedInputTokens: 289445, outputTokens: 3565 };
  const last = {
    totalTokens: crossing.totalTokens,
    outputTokens: crossing.outputTokens,
    inputTokens: crossing.totalTokens - crossing.outputTokens,
    cachedInputTokens: 290000,
  };
  const adapter: CodexAppServerAdapter = {
    mode: "live",
    async run(_task, _cwd, _sink, signal, update) {
      for (let i = 0; i < 6; i++) update(intermediate);
      expect(signal.aborted).toBe(false);
      update(last);
      expect(signal.reason).toBe("budget");
    },
  };
  const transport: Parameters<typeof pollOnce>[0] = async (op, body) => {
    const response = await post(op, body as object);
    expect(response.statusCode).toBe(200);
    const value = response.json();
    if (op === "claim" && value) {
      const job = claimedJob.parse(value);
      expect(job.job.tokens).toBe(500000);
      expect(localWeightedUnits(intermediate, job.job.budget!)).toBe(1228185);
      expect(examJob.safeParse(job.job).success).toBe(false);
      const { budget, ...hosted } = job.job;
      expect(budget?.weightedLimit).toBe(1800000);
      expect(examJob.safeParse({ ...hosted, tokens: 32000 }).success).toBe(true);
      expect(examJob.safeParse({ ...hosted, tokens: 32001 }).success).toBe(false);
      expect(claimedJob.safeParse({ ...job, kind: "probe" }).success).toBe(false);
      const proof = { runId: job.runId, lease: job.lease, approval: job.approval };
      const rejected = await post("result", signedResult(proof, {
        kind: "interrupted", message: "Below the authorized budget",
        base: approvedBase, specHash, usage: intermediate,
      }));
      expect(rejected.statusCode).toBe(409);
      const overLimit = await post("result", signedResult(proof, {
        kind: "question", message: "Reported as a normal result above budget",
        base: approvedBase, specHash, usage: last,
      }));
      expect(overLimit.statusCode).toBe(409);
    }
    return value;
  };

  expect(await pollOnce(transport, repo, "execute", adapter)).toBe(run.id);
  const retained = ledger.load("live")!.tasks.find(({ id }) => id === task.id)!.execution!.runs[0];
  expect(retained).toMatchObject({
    ...last, status: "interrupted", tokenLimit: 500000,
    local: { outcome: "interrupted", abortReason: "budget", budgetExceeded: { metric: crossing.metric, limit: crossing.limit } },
  });
});
