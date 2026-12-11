import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import type { Execution, Task } from "@factory/contracts";
import { ActionsHttpError, GitHubActions, actionsIdentityMismatch, offlineInstruction, offlineMarker, offlineReceipt, offlineTest, waitForActions } from "./actions.ts";
import type { Ledger } from "./ledger.ts";
import { plumbing, renderTree, retainRevision } from "./revision.ts";
import { examApproval, examFiles, examJob, examModel, examReceipt, type ExamJob } from "./actions-exam.ts";

const exec = promisify(execFile);

export async function awaitRunVisibility<T>(
  read: (signal: AbortSignal) => Promise<T>,
  deadline: number,
  signal: AbortSignal,
) {
  const end = Math.min(deadline, Date.now() + 30000);
  let backoff = 1000;
  let missing: ActionsHttpError | undefined;
  while (Date.now() < end) {
    signal.throwIfAborted();
    const timeout = AbortSignal.timeout(Math.max(1, end - Date.now()));
    try {
      return await read(AbortSignal.any([signal, timeout]));
    } catch (error) {
      if (timeout.aborted && missing) throw missing;
      if (!(error instanceof ActionsHttpError) || error.status !== 404) throw error;
      missing = error;
      if (Date.now() + backoff >= end) break;
      await sleep(backoff, undefined, { signal });
      backoff = Math.min(backoff * 2, 8000);
    }
  }
  throw missing ?? Error("GitHub Actions lookup deadline reached.");
}

export class ActionsExecution {
  private github: GitHubActions;
  private examGitHub?: GitHubActions;
  ready = false;
  examReady = false;
  constructor(github: GitHubActions, examGitHub?: GitHubActions) {
    this.github = github;
    this.examGitHub = examGitHub;
  }

  async check() {
    try {
      await this.github.ready();
      this.ready = true;
    } catch {
      this.ready = false;
    }
    this.examReady = !!(await this.examGitHub?.ready().catch(() => undefined));
    return this.ready || this.examReady;
  }

  supports(task: Task) {
    if (task.exam)
      return !!this.examGitHub && !!this.examScope(task);
    return !task.exam && !task.goal && task.execution?.instructions === offlineInstruction &&
      task.execution.testFile === offlineTest && !task.execution.runs.at(-1)?.followUp;
  }

  examScope(task: Task): ExamJob | undefined {
    if (!task.exam || task.goal || task.execution?.runs.at(-1)?.followUp) return;
    const job = examJob.safeParse({
      issueId: task.exam.issueId,
      number: task.exam.number,
      approvalId: task.exam.approvalId,
      taskId: task.id,
      title: task.title,
      instructions: task.execution?.instructions,
      paths: task.exam.paths,
      testFile: task.execution?.testFile,
      model: examModel,
      tokens: task.execution?.runs.at(-1)?.tokenLimit,
    });
    return job.success ? job.data : undefined;
  }

  private service(run: Execution) {
    const github = run.remote?.exam ? this.examGitHub : this.github;
    if (!github) throw Error("The approved exam workflow is unavailable.");
    return github;
  }

  async run(
    ledger: Ledger,
    repo: string,
    task: Task,
    run: Execution,
    signal: AbortSignal,
    persist: (activity?: string) => void,
  ) {
    const remote = run.remote!;
    const github = this.service(run);
    if (!remote.dispatchRequested) {
      await plumbing(repo, ["cat-file", "-e", run.base + "^{commit}"]);
      if (remote.exam && examApproval(run.id, run.base, remote.deadline, remote.exam) !== remote.approval)
        throw Error("Approved exam scope changed.");
      if (!remote.exam && (await plumbing(repo, ["ls-tree", run.base, "--", offlineMarker])).trim())
        throw Error("The offline proof marker already exists at the approved base.");
      const trusted = await github.ready();
      signal.throwIfAborted();
      if (remote.stopped) return;
      Object.assign(remote, trusted, { dispatchRequested: true });
      persist("Actions dispatch requested for the approved base.");
      try {
        remote.githubId = await github.dispatch(run.id, run.base, remote);
        persist();
      } catch {
        persist("Dispatch reply unavailable. Reconciling by approval ID.");
      }
    }
    let cancelSent = false;
    let cancellationChecks = 0;
    let identityChecks = 0;
    while (true) {
      signal.throwIfAborted();
      if (!remote.githubId) {
        remote.githubId = await github.find(run.id, remote);
        if (remote.githubId)
          persist("GitHub Actions run " + remote.githubId + " identified.");
        else if (remote.stopped && Date.now() >= remote.deadline) return;
      }
      if (remote.githubId) {
        const githubId = remote.githubId;
        const read = (lookupSignal: AbortSignal) => github.get(run.id, remote, githubId, lookupSignal);
        const lookup = !remote.stopped && Date.now() < remote.deadline
          ? awaitRunVisibility(read, remote.deadline, signal)
          : read(signal);
        const job = await lookup.catch((error: unknown) => {
          if (error instanceof Error && error.message === actionsIdentityMismatch && ++identityChecks < 4)
            return undefined;
          throw error;
        });
        if (!job) {
          await waitForActions(signal);
          continue;
        }
        identityChecks = 0;
        if (job.status === "completed") {
          if (remote.stopped) return;
          this.requireSuccess(job);
          run.status = "verifying";
          task.status = "reviewing";
          persist("Validating the completed Actions artifact.");
          await this.storeCompleted(ledger, repo, task, run, githubId, signal);
          persist("Independently verified revision and test receipt retained.");
          return;
        }
        if (Date.now() >= remote.deadline)
          remote.stopped ??= "timed_out";
        if (remote.stopped) {
          if (!cancelSent) {
            await github.cancel(run.id, remote, remote.githubId);
            cancelSent = true;
            persist("Cancellation requested from GitHub Actions.");
          }
          if (++cancellationChecks >= 10)
            throw Error("GitHub has not confirmed cancellation. The hosted job remains bounded by its timeout.");
        }
        if (!remote.stopped && job.status === "in_progress" && run.status === "starting") {
          run.status = "running";
          task.status = "working";
          task.progress = 25;
          persist("GitHub-hosted runner started.");
        }
      }
      await waitForActions(signal);
    }
  }

  private requireSuccess(job: { status: string; conclusion: string | null }) {
    if (job.status !== "completed" || job.conclusion !== "success")
      throw Error("GitHub Actions concluded: " + (job.conclusion ?? job.status));
  }

  async reconcileCompleted(ledger: Ledger, repo: string, task: Task, run: Execution, signal: AbortSignal) {
    const remote = run.remote;
    if (!remote?.dispatchRequested || !remote.githubId || remote.stopped || run.decision !== "approved")
      throw Error("Recovery requires an already approved, dispatched Actions run.");
    const githubId = remote.githubId;
    const job = await awaitRunVisibility(
      (lookupSignal) => this.service(run).get(run.id, remote, githubId, lookupSignal),
      Date.now() + 30000, signal,
    );
    this.requireSuccess(job);
    await this.storeCompleted(ledger, repo, task, run, githubId, signal);
  }

  private async storeCompleted(ledger: Ledger, repo: string, task: Task, run: Execution, githubId: number, signal: AbortSignal) {
    const seconds = await this.service(run).verifiedJob(githubId, run.remote!.deadline);
    await this.accept(ledger, repo, task, run, githubId, signal);
    run.remote!.runnerSeconds = seconds;
  }

  private async accept(ledger: Ledger, repo: string, task: Task, run: Execution, githubId: number, signal: AbortSignal) {
    const temp = await mkdtemp(join(tmpdir(), "factory-actions-"));
    try {
      const archive = join(temp, "receipt.zip");
      await writeFile(archive, await this.service(run).artifact(run.id, githubId));
      const readEntry = async (name: string) => (await exec("unzip", ["-p", archive, name], {
        encoding: "buffer", timeout: 5000, maxBuffer: 65536,
      })).stdout;
      const scope = run.remote?.exam;
      const receiptBytes = await readEntry("receipt.json");
      const data: unknown = JSON.parse(receiptBytes.toString());
      const paid = scope ? examReceipt.parse(data) : undefined;
      const receipt = paid ?? offlineReceipt.parse(data);
      if (scope && paid && (examApproval(run.id, run.base, run.remote!.deadline, scope) !== run.remote!.approval ||
          paid.testFile !== scope.testFile || paid.usage.input + paid.usage.output > scope.tokens))
        throw Error("Exam receipt exceeds the approved scope or budget.");
      const bytes = await readEntry("revision.bundle");
      if (receipt.runId !== run.id || receipt.approval !== run.remote?.approval ||
          receipt.githubRunId !== githubId || receipt.base !== run.base ||
          receipt.tests !== receipt.passed ||
          createHash("sha256").update(bytes).digest("hex") !== receipt.sha256)
        throw Error("Actions receipt does not match the approved execution.");
      const bundle = join(temp, "revision.bundle");
      await writeFile(bundle, bytes);
      const bundleHead = (await plumbing(repo, ["bundle", "list-heads", bundle])).trim();
      if (bundleHead !== receipt.revision + " HEAD")
        throw Error("Unexpected Actions bundle head.");
      await plumbing(repo, ["bundle", "unbundle", bundle]);
      const ancestry = (await plumbing(repo, ["rev-list", "--parents", "-n", "1", receipt.revision])).trim();
      if (ancestry !== receipt.revision + " " + run.base)
        throw Error("Remote revision must have exactly the approved parent.");
      const files = await examFiles(repo, receipt.base, receipt.revision, scope?.paths ?? [offlineMarker]);
      if (!scope && ((await plumbing(repo, ["ls-tree", run.base, "--", offlineMarker])).trim() ||
          await plumbing(repo, ["show", receipt.revision + ":" + offlineMarker]) !== "ok"))
        throw Error("Remote revision exceeded the offline proof scope.");
      const tree = (await plumbing(repo, ["rev-parse", receipt.revision + "^{tree}"])).trim();
      const review = await renderTree(repo, run.id, run.base, run.base, tree);
      signal.throwIfAborted();
      if (run.remote!.stopped) return;
      await retainRevision(ledger, repo, task.id, run, review, paid ? receipt.revision : undefined);
      run.files = files;
      run.revisionId = review.revision;
      run.remote!.revision = receipt.revision;
      if (paid) run.remote!.examReceiptSha256 = createHash("sha256").update(receiptBytes).digest("hex");
      run.verification = { file: scope?.testFile ?? offlineTest, exitCode: 0, tests: receipt.tests, passed: receipt.passed };
      if (paid) Object.assign(run, {
        model: paid.model, inputTokens: paid.usage.input, outputTokens: paid.usage.output,
        totalTokens: paid.usage.input + paid.usage.output,
        examResult: { kind: "done", message: "Hosted verifier passed. Revision is ready for human review." },
      });
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
}
