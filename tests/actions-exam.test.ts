import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ActionsExecution } from "../apps/api/src/actions-execution";
import { examApproval, examFiles, examJob, examModel, examReceipt } from "../apps/api/src/actions-exam";
import { GitHubActions } from "../apps/api/src/actions";
import { Ledger } from "../apps/api/src/ledger";
import { LiveFactory } from "../apps/api/src/live";

const source = "examples/queue-board/queue.mjs";
const testFile = "examples/queue-board/queue.test.mjs";
const workflowSha = "a".repeat(40);
const config = {
  repo: "example/factory", repoId: 1, appId: "3", installation: "4", bot: 2,
  pem: "unused", ref: "factory-runner-v2", workflowSha,
};
const scope = examJob.parse({
  issueId: "6883157548", number: 2, approvalId: "19",
  taskId: "LIVE-" + randomUUID(), title: "Cap large queue counts",
  instructions: "Display 99+ tasks waiting from 100 and preserve RangeError, queueText(), styling and language.",
  paths: [source, testFile], testFile, model: examModel, tokens: 32000,
});

it("binds the exam approval to the exact model, budget, scope, issue, task, base and deadline", () => {
  const run = randomUUID(), deadline = 10000, base = "b".repeat(40);
  const bound = examApproval(run, base, deadline, scope);
  expect(examApproval(run, base, deadline, { ...scope, tokens: 12000 })).not.toBe(bound);
  expect(examApproval(run, base, deadline, { ...scope, instructions: "Changed approval" })).not.toBe(bound);
  expect(examApproval(run, base, deadline + 1000, scope)).not.toBe(bound);
  expect(examApproval(run, "c".repeat(40), deadline, scope)).not.toBe(bound);
  expect(examJob.safeParse({ ...scope, paths: [".github/workflows/test.yml", testFile] }).success).toBe(false);
  expect(examJob.safeParse({ ...scope, paths: [source] }).success).toBe(false);
  expect(examJob.safeParse({ ...scope, model: "different-model" }).success).toBe(false);
  expect(examJob.safeParse({ ...scope, tokens: 32001 }).success).toBe(false);
  const receipt = {
    runId: run, githubRunId: 45, approval: bound, base, revision: "c".repeat(40), sha256: "d".repeat(64),
    model: examModel, usage: { input: 4000, output: 1000, requests: 2 }, testFile, tests: 3, passed: 3,
  };
  expect(examReceipt.parse(receipt)).toEqual(receipt);
  expect(examReceipt.safeParse({ ...receipt, passed: 2 }).success).toBe(false);
});

it("blocks relay model changes and concurrent requests, and closes on missing or excess usage", () => {
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { examModelBudget, observeModelUsage } from "./ops/cloud/model-budget.mjs";
    const request = () => ({model:"gpt-6.2-sol",stream:true,input:[]});
    const budget = examModelBudget(1024);
    assert.equal(budget.admit({...request(),model:"other"}),false);
    assert.equal(budget.admit({...request(),input:[{type:"input_file",file_id:"file"}]}),false);
    const first = request();
    assert.equal(budget.admit(first),true);
    assert.equal(first.max_output_tokens,1024);
    assert.equal(budget.admit(request()),false);
    let usage;
    const frame = Buffer.from('data: {"type":"response.completed","response":{"usage":{"input_tokens":800,"output_tokens":50}}}\\n\\n');
    for await (const chunk of observeModelUsage([frame.subarray(0,30),frame.subarray(30)], value=>usage=value))
      assert.ok(chunk.length>0);
    assert.deepEqual(budget.finish(usage),{input:800,output:50,requests:1,blocked:false});
    const next=request();
    assert.equal(budget.admit(next),true);
    assert.equal(next.max_output_tokens,174);
    assert.equal(budget.finish({input_tokens:175,output_tokens:1}).blocked,true);
    assert.equal(budget.admit(request()),false);
    const missing=examModelBudget(1024);
    assert.equal(missing.admit(request()),true);
    assert.equal(missing.finish().blocked,true);
    assert.equal(missing.admit(request()),false);
  `], { windowsHide: true });
});

it("rejects out-of-scope paths and executable changes in an otherwise valid Git candidate", async () => {
  const repo = mkdtempSync(join(tmpdir(), "factory-exam-scope-"));
  const git = (...args: string[]) => execFileSync("git", [
    "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=" + (process.platform === "win32" ? "NUL" : "/dev/null"),
    ...args,
  ], { cwd: repo, encoding: "utf8", windowsHide: true }).trim();
  try {
    git("init", "-q");
    git("commit", "--allow-empty", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    writeFileSync(join(repo, "allowed.mjs"), "export const test = true;\n");
    git("add", "allowed.mjs");
    git("commit", "-qm", "candidate");
    expect(await examFiles(repo, base, "HEAD", ["allowed.mjs"])).toEqual(["allowed.mjs"]);
    await expect(examFiles(repo, base, "HEAD", ["other.mjs"])).rejects.toThrow("scope");
    git("update-index", "--chmod=+x", "allowed.mjs");
    git("commit", "-qm", "executable");
    await expect(examFiles(repo, base, "HEAD", ["allowed.mjs"])).rejects.toThrow("scope");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

it("persists one exam dispatch and reconciles ambiguous replies against the exam workflow", async () => {
  const ledger = new Ledger(":memory:");
  let dispatches = 0, finds = 0;
  const repo = mkdtempSync(join(tmpdir(), "factory-exam-dispatch-"));
  const base = "b".repeat(40);
  class TestExamActions extends GitHubActions {
    override async ready() { return { workflowId: 7, workflowSha }; }
    override async dispatch(run: string, commit: string, remote: Parameters<GitHubActions["dispatch"]>[2]): Promise<never> {
      expect(remote.exam?.testFile).toBe(testFile);
      expect(commit).not.toBe(base);
      expect(remote.approval).toBe(examApproval(run, commit, remote.deadline, remote.exam!));
      expect(ledger.load("live")!.tasks[0].execution!.runs[0].remote?.dispatchRequested).toBe(true);
      dispatches++;
      throw Error("Dispatch reply lost.");
    }
    override async find() { finds++; return undefined; }
  }
  const adapter = new ActionsExecution(new GitHubActions(config), new TestExamActions({ ...config, exam: true }));
  adapter.examReady = true;
  const git = (...args: string[]) => execFileSync("git", [
    "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", ...args,
  ], { cwd: repo, encoding: "utf8", windowsHide: true }).trim();
  const live = new LiveFactory(ledger, repo, undefined, undefined, false, adapter);
  try {
    git("init", "-q");
    git("commit", "--allow-empty", "-qm", "base");
    const task = await live.create({ title: scope.title, testFile, instructions: scope.instructions }, {
      base: git("rev-parse", "HEAD"), id: scope.taskId,
      exam: { issueId: scope.issueId, number: scope.number, approvalId: scope.approvalId, paths: scope.paths },
    });
    const run = task.execution!.runs[0];
    live.approve(task.id, run.id);
    expect(() => live.approve(task.id, run.id)).toThrow();
    await expect.poll(() => finds).toBe(1);
    await live.close();
    const recovered = new LiveFactory(ledger, repo, undefined, undefined, false, adapter);
    try {
      await expect.poll(() => finds).toBe(2);
      expect(dispatches).toBe(1);
    } finally { await recovered.close(); }
  } finally {
    await live.close();
    rmSync(repo, { recursive: true, force: true });
  }
});
