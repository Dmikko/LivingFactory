import { setTimeout as sleep } from "node:timers/promises";
import {
  claimRequest, claimResponse, heartbeatResponse, resultResponse, reservation,
  examModel, type CodexAppServerAdapter, type ClaimedJob, type Execution,
  type LocalReport, type Task, type Reservation,
} from "@factory/contracts";
import { checkout, baseCommit, worktreeFor } from "./worktree.ts";
import { plumbing, snapshot } from "./revision.ts";
import { examFiles } from "./actions-exam.ts";
import { digest, exceededBudget, localExamApproval, localWeightedUnits, signedResult, tokenCounters } from "./local-result.ts";
import { InvalidLocalUsage, LocalCodex } from "./codex.ts";

export type Post = (op: string, body: unknown) => Promise<unknown>;

export function runnerTransport(origin: string, token: string): Post {
  const url = new URL(origin);
  if (url.origin !== origin || !(url.protocol === "https:" ||
      (url.protocol === "http:" && url.hostname === "127.0.0.1")))
    throw Error("Use an HTTPS origin or loopback HTTP.");
  return async (op, body) => {
    const response = await fetch(origin + "/api/runner/" + op, {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw Error("Core declined the request.");
    return response.json();
  };
}

async function implement(
  repo: string, claim: ClaimedJob, adapter: CodexAppServerAdapter, control: AbortController,
): Promise<LocalReport> {
  const { base, runId, specHash, job } = claim;
  const { signal } = control;
  const work = worktreeFor(repo, runId);
  const run: Execution = {
    id: runId, base, ...work, requested: new Date().toISOString(), status: "starting",
    decision: "approved", files: [], tokenLimit: job.tokens, profile: "small",
  };
  const task: Task = {
    id: job.taskId, title: job.title, status: "working", island: "development",
    progress: 0, retried: false, created: run.requested,
    exam: { issueId: job.issueId, number: job.number, approvalId: job.approvalId, paths: job.paths },
    execution: { instructions: job.instructions, testFile: job.testFile, retryLimit: 0, runs: [run] },
  };
  const usage: LocalReport["usage"] = {};
  const common = { base, specHash, usage };
  try {
    await checkout(repo, runId, base, signal);
    if (await baseCommit(work.worktree) !== base) throw Error("Unexpected checkout.");
    signal.throwIfAborted();
    await adapter.run(task, work.worktree, { emit() {} }, signal, fields => {
      signal.throwIfAborted();
      if (job.budget && tokenCounters.some(key => fields[key] !== undefined)) {
        if (localWeightedUnits(fields, job.budget) === undefined ||
            tokenCounters.some(key => fields[key]! < (usage[key] ?? 0))) {
          control.abort("invalid_usage");
          return;
        }
      }
      for (const key of [...tokenCounters, "toolCalls", "toolFailures", "transportRetries"] as const) {
        const value = fields[key];
        if (value !== undefined) usage[key] = Math.max(usage[key] ?? 0, value);
      }
      Object.assign(run, fields);
      if (exceededBudget(usage, job.tokens, job.budget)) control.abort("budget");
    });
    if (job.budget && localWeightedUnits(usage, job.budget) === undefined) control.abort("invalid_usage");
    signal.throwIfAborted();
    const test = run.verification;
    if (run.examResult?.kind !== "done" || !test || test.file !== job.testFile ||
        test.exitCode !== 0 || !test.tests || test.tests !== test.passed ||
        (run.model && run.model !== examModel) || await baseCommit(work.worktree) !== base)
      throw Error("Incomplete execution.");
    const s = await snapshot(repo, run, base);
    if (!s.eligible) throw Error("No eligible revision.");
    const names = await examFiles(repo, base, s.tree, job.paths);
    const files = [];
    for (const path of names) {
      signal.throwIfAborted();
      const text = await plumbing(repo, ["cat-file", "blob", s.tree + ":" + path]);
      files.push({ path, content: Buffer.from(text).toString("base64") });
    }
    return { ...common, ...run.examResult, verification: test, revision: s.revision, tree: s.tree, files };
  } catch (error) {
    if (job.budget && error instanceof InvalidLocalUsage) control.abort("invalid_usage");
    const outcome = run.examResult;
    if (job.budget && outcome?.kind === "question" && localWeightedUnits(usage, job.budget) === undefined)
      control.abort("invalid_usage");
    if (signal.aborted) return { ...common, kind: "interrupted", message: "Local execution interrupted.",
      ...(signal.reason === "invalid_usage" ? { abortReason: "invalid_usage" } : {}) };
    if (outcome && outcome.kind !== "done")
      return { ...common, kind: outcome.kind, message: outcome.message };
    return { ...common, kind: "stuck", message: "Local checkout, scope or tests failed.",
      ...(run.verification ? { verification: run.verification } : {}) };
  }
}

export async function pollOnce(
  post: Post, repo: string, kind: ClaimedJob["kind"],
  adapter: CodexAppServerAdapter = new LocalCodex(undefined, true), interval = 8000,
) {
  const claim = claimResponse.parse(await post("claim", claimRequest.parse({ kind })));
  if (!claim) return;
  const { runId, lease, approval, base, deadline, specHash, job } = claim;
  if (claim.kind !== kind || approval !== digest([specHash, localExamApproval(runId, base, deadline, job)]))
    throw Error("Unexpected claim.");
  if (kind === "execute" && !job.budget) throw Error("Local Basic B budget policy required.");
  const proof: Reservation = reservation.parse({ runId, lease, approval });
  const control = new AbortController();
  const watchdog = new AbortController();
  let timer: NodeJS.Timeout;
  function arm(expiry: number) {
    clearTimeout(timer);
    const remaining = Math.min(deadline, expiry) - Date.now();
    if (remaining <= 0) control.abort("expired");
    else timer = setTimeout(() => control.abort("expired"), remaining);
  }
  async function beat() {
    const reply = heartbeatResponse.parse(await post("heartbeat", proof));
    if (reply.stop) control.abort("cancelled");
    else arm(reply.expires);
  }
  arm(claim.expires);
  try {
    control.signal.throwIfAborted();
    await beat();
    if (control.signal.aborted) return;
    const watch = async () => {
      while (!control.signal.aborted && !watchdog.signal.aborted) {
        await sleep(interval, undefined, { signal: watchdog.signal });
        await beat();
      }
    };
    void watch().catch(() => {
      if (!watchdog.signal.aborted) control.abort("disconnected");
    });
    const result = kind === "probe" ? { ...proof, outcome: "acknowledged" } :
      signedResult(proof, await implement(repo, claim, adapter, control));
    if (control.signal.aborted && !["budget", "invalid_usage"].includes(control.signal.reason)) return;
    try {
      resultResponse.parse(await post("result", result));
    } catch {
      // Retry the identical signed payload if the response was lost after commit.
      resultResponse.parse(await post("result", result));
    }
    return runId;
  } finally {
    watchdog.abort();
    clearTimeout(timer!);
  }
}
