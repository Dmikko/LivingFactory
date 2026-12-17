import { createHash, randomUUID } from "node:crypto";
import type { LocalResult } from "@factory/contracts";
import { digest, exceededBudget, localExamApproval, localWeightedUnits, reconstruct, signedResult, tokenCounters } from "./local-result.ts";
import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import { claimedJob, examJob, examModel, localExamJob, localExamTotalTokens, localBudgetPolicy, type LocalBudgetPolicy, type Reservation, type ProbeResult, eventSchema, islands, liveInput } from "@factory/contracts";
import type {
  AgentStatus,
  CodexAppServerAdapter,
  EventInput,
  Execution,
  FactoryState,
  RunStatus,
  Task,
} from "@factory/contracts";
import { Ledger } from "./ledger.ts";
import { LocalCodex } from "./codex.ts";
import { baseCommit, changedFiles, checkout, worktreeFor } from "./worktree.ts";
import { snapshot, retainRevision } from "./revision.ts";
import type { Feedback } from "@factory/contracts";
import { RingStore } from "./factory.ts";
import type { ActionsExecution } from "./actions-execution.ts";
import { actionsIdentityMismatch } from "./actions.ts";
import { examApproval, examWallSeconds } from "./actions-exam.ts";

const leaseMs = 30_000;

const budget = z.object({
  maxWallSecondsPerTask: z.number().positive().max(3600),
  maxTotalTokensPerTask: z.number().int().positive(),
  maxLocalBasicBTokensPerTask: z.int().min(1024).max(localExamTotalTokens).optional(),
  localBasicBBudget: localBudgetPolicy.optional(),
  maxRetriesPerTask: z.number().int().min(0).max(3),
});
export const limits = budget.parse(
  JSON.parse(
    readFileSync(
      new URL("../../../config/task-budgets.json", import.meta.url),
      "utf8",
    ),
  ),
);
const transient = (s: RunStatus) =>
  ["starting", "running", "verifying"].includes(s);
export class Conflict extends Error {}
export const runnerUnavailable = "Live execution is unavailable on staging until an isolated runner is connected.";
export class LiveFactory {
  state: FactoryState;
  store = new RingStore();
  listeners = new Set<() => void>();
  private ledger: Ledger;
  private policy: typeof limits;
  readonly repo: string;
  readonly executionAvailable: boolean;
  private adapter: CodexAppServerAdapter;
  private remote?: ActionsExecution;
  private active?: {
    id: string;
    controller: AbortController;
    done: Promise<void>;
  };
  constructor(
    ledger: Ledger,
    repo: string,
    adapter: CodexAppServerAdapter = new LocalCodex(),
    policy = limits,
    executionAvailable = true,
    remote?: ActionsExecution,
  ) {
    this.ledger = ledger;
    this.repo = repo;
    this.executionAvailable = executionAvailable;
    this.remote = remote;
    this.adapter = adapter;
    this.policy = budget.parse(policy);
    this.state = ledger.load("live") ?? {
      mode: "live",
      paused: false,
      runId: randomUUID(),
      sequence: 0,
      tasks: [],
      agents: islands.map((i) => ({ id: i.id, status: "idle", taskId: null })),
      events: [],
    };
    this.state.runnerStatus = executionAvailable ? "ready" : "unavailable";
    this.state.events.forEach((e) => this.store.append(e));
    for (const t of this.state.tasks) {
      const run = this.current(t);
      if (this.remote && run.status === "failed" && run.error === actionsIdentityMismatch &&
          run.remote?.githubId && !run.remote.stopped && !this.active &&
          !run.revisionId) {
        run.status = "starting";
        run.error = undefined;
        run.ended = undefined;
        t.status = "queued";
        this.activity(t, "Reconciling the previously dispatched Actions run.");
        this.notify();
      }
      if (transient(run.status) && run.remote && this.remote && !this.active)
        this.watchRemote(t, run);
      else if (transient(run.status))
        this.finish(
          t,
          "interrupted",
          "Backend restarted during execution. Inspect the worktree before requesting another attempt.",
        );
    }
  }
  private current(t: Task) {
    return t.execution!.runs.at(-1)!;
  }
  private task(id: string) {
    const t = this.state.tasks.find((t) => t.id === id);
    if (!t) throw new Conflict("Live task does not exist.");
    return t;
  }
  private notify(feedbackRevision?: string) {
    if (this.executionAvailable || this.remote || this.probesEnabled || this.localEnabled) {
      const active = this.state.tasks.some((task) => transient(this.current(task).status));
      const latest = this.state.tasks.flatMap((task) => task.execution?.runs ?? [])
        .filter((run) => run.decided && run.ended)
        .sort((a, b) => b.ended!.localeCompare(a.ended!))[0];
      this.state.runnerStatus = active
        ? "running"
        : latest?.status === "failed" || latest?.status === "timed_out"
          ? "blocked"
          : this.executionAvailable || this.remote?.ready || this.remote?.examReady ? "ready" : "unavailable";
    }
    this.state.events = this.store.after(0);
    this.ledger.save(this.state, feedbackRevision);
    for (const f of this.listeners) f();
  }
  async checkRemote() {
    if (this.remote) {
      await this.remote.check();
      this.notify();
    }
  }
  private append(t: Task, input: EventInput) {
    const event = eventSchema.parse({
      ...input,
      version: 1,
      id: randomUUID(),
      taskId: t.id,
      runId: this.current(t).id,
      timestamp: new Date().toISOString(),
      sequence: this.state.sequence + 1,
    });
    this.store.append(event);
    this.state.sequence = event.sequence;
  }
  emit(id: string, input: EventInput) {
    const t = this.task(id);
    this.append(t, input);
    this.notify();
  }
  private activity(t: Task, detail: string) {
    this.append(t, {
      type: "run.activity",
      payload: { agentId: t.island, detail },
    });
  }
  private station(t: Task, id: Task["island"], status: AgentStatus) {
    for (const a of this.state.agents)
      if (a.taskId === t.id && a.id !== id) {
        a.status = "idle";
        a.taskId = null;
      }
    const a = this.state.agents.find((a) => a.id === id)!;
    a.taskId = t.id;
    a.status = status;
    t.island = id;
    this.append(t, {
      type: "agent.status_changed",
      payload: { agentId: id, status },
    });
  }
  // One Core process owns the ledger. Mutations stay synchronous through notify().
  private leasedTask?: Task;
  private leaseTimer?: NodeJS.Timeout;

  private scope(t: Task, specHash: string, deadline: number, budget = this.current(t).local?.budget) {
    const run = this.current(t);
    const job = (this.localEnabled ? localExamJob : examJob).parse({
      ...t.exam, taskId: t.id, title: t.title, instructions: t.execution!.instructions,
      testFile: t.execution!.testFile, model: examModel, tokens: run.tokenLimit,
      ...(budget ? { budget } : {}),
    });
    const approval = digest([specHash, localExamApproval(run.id, run.base, deadline, job)]);
    return { job, specHash, approval, deadline, base: run.base, runId: run.id };
  }

  private lease(t: Task) {
    const run = this.current(t);
    return run.local ?? run.probe!;
  }

  private scheduleExpiry() {
    clearTimeout(this.leaseTimer);
    const probe = this.lease(this.leasedTask!);
    const end = probe.expires ?? probe.deadline;
    this.leaseTimer = setTimeout(() => {
      if (this.pendingLease()) this.scheduleExpiry();
    }, Math.max(1, end - Date.now()));
    this.leaseTimer.unref();
  }

  private pendingLease() {
    const task = this.leasedTask;
    if (task) {
      const probe = this.lease(task);
      if (Date.now() >= (probe.expires ?? probe.deadline)) {
        this.finish(task, "timed_out", "Local reservation expired.");
        return;
      }
    }
    return task;
  }

  claimProbe(kind: "probe" | "execute" = "probe") {
    const t = this.pendingLease();
    if (!t) return null;
    const run = this.current(t), p = this.lease(t);
    if (kind !== (run.local ? "execute" : "probe")) return null;
    if (p.leaseHash || run.status !== "starting" || run.decision !== "approved")
      throw new Conflict("Job is already reserved.");
    const scope = this.scope(t, p.specHash, p.deadline);
    if (scope.approval !== p.approval) throw new Conflict("Approved scope changed.");
    const lease = randomUUID(), expires = Math.min(Date.now() + leaseMs, p.deadline);
    const reply = claimedJob.parse({ ...scope, lease, expires, kind });
    p.leaseHash = digest(lease);
    p.expires = expires;
    run.status = "running";
    t.status = "working";
    this.activity(t, "Local runner reserved the approved " + kind + " job.");
    this.scheduleExpiry();
    this.notify();
    return reply;
  }

  private reserved(input: Reservation) {
    const t = this.pendingLease();
    if (!t) return;
    const run = this.current(t), p = this.lease(t);
    if (run.id === input.runId && run.status === "running" && run.decision === "approved" &&
        p.approval === input.approval && p.leaseHash === digest(input.lease))
      return t;
  }

  heartbeat(input: Reservation) {
    const t = this.reserved(input);
    if (!t) return { stop: true };
    const p = this.lease(t);
    p.expires = Math.min(Date.now() + leaseMs, p.deadline);
    this.scheduleExpiry();
    this.notify();
    return { stop: false, expires: p.expires };
  }

  private importing = new Map<string, Promise<void>>();

  async receiveLocal(input: LocalResult) {
    const receipt = digest(input);
    const previous = this.importing.get(receipt);
    if (previous) return previous;
    const t = this.reserved(input);
    if (!t) {
      const saved = this.ledger.load("live")?.tasks
        .flatMap(task => task.execution?.runs ?? []).find(r => r.id === input.runId);
      if (saved?.local?.receipt === receipt) return;
      throw new Conflict("Invalid or expired execution.");
    }
    const run = this.current(t), local = run.local;
    if (!local || this.importing.size) throw new Conflict("Unexpected local result.");
    const { report, checksum, ...proof } = input;
    const { job, approval } = this.scope(t, local.specHash, local.deadline);
    const budget = local.budget;
    const weightedUnits = budget && localWeightedUnits(report.usage, budget);
    const invalidUsage = report.kind === "interrupted" && report.abortReason === "invalid_usage";
    const measured = tokenCounters.some(key => report.usage[key] !== undefined);
    const budgetExceeded = exceededBudget(report.usage, job.tokens, budget);
    if (report.base !== run.base || report.specHash !== local.specHash ||
        approval !== input.approval || signedResult(proof, report).checksum !== checksum ||
        (report.verification && report.verification.file !== job.testFile) ||
        (invalidUsage && (!budget || budgetExceeded)) ||
        (budget && weightedUnits === undefined && (measured || report.kind === "done" || report.kind === "question")) ||
        ((report.kind === "interrupted") !== Boolean(budgetExceeded || invalidUsage)))
      throw new Conflict("Local report does not match approval.");
    const guard = () => {
      if (this.reserved(input) !== t) throw new Conflict("Reservation ended during import.");
    };
    const persist = async () => {
      if (report.kind === "done") {
        const v = report.verification;
        if (v.exitCode !== 0 || !v.tests || v.tests !== v.passed)
          throw new Conflict("Agent checks did not pass.");
        const s = await reconstruct(this.repo, run, job.paths, report);
        guard();
        const head = await retainRevision(this.ledger, this.repo, t.id, run, s, undefined, guard);
        guard();
        local.source = head;
        run.files = s.files.map(f => f.path).sort();
        run.revisionId = s.revision;
      }
      Object.assign(run, report.usage);
      run.verification = report.verification;
      if (report.kind !== "interrupted")
        run.examResult = { kind: report.kind, message: report.message };
      local.receipt = receipt;
      local.outcome = report.kind;
      if (weightedUnits !== undefined) local.weightedUnits = weightedUnits;
      if (invalidUsage) local.abortReason = "invalid_usage";
      if (budgetExceeded) {
        local.abortReason = "budget";
        local.budgetExceeded = budgetExceeded;
      }
      this.activity(t, "Local result accepted: " + report.kind);
      if (report.kind === "done") this.finish(t, "completed");
      else if (budgetExceeded) {
        const { metric, limit } = budgetExceeded;
        this.finish(t, "interrupted", `Local execution exceeded ${metric} budget (${metric === "weightedUnits" ? weightedUnits : report.usage[metric]} / ${limit}).`);
      } else if (invalidUsage) this.finish(t, "interrupted", "Local Codex usage was missing or invalid.");
      else this.finish(t, "failed", "Local execution " + report.kind + ".");
    };
    const pending = persist();
    this.importing.set(receipt, pending);
    try {
      await pending;
    } finally {
      this.importing.delete(receipt);
    }
  }

  receiveProbe(input: ProbeResult) {
    const receipt = digest(input);
    const t = this.reserved(input);
    if (!t) {
      // Only an exact replay of a committed receipt is safe after restart.
      const saved = this.ledger.load("live")?.tasks
        .flatMap(task => task.execution?.runs ?? []).find(r => r.id === input.runId);
      if (saved?.probe?.receipt === receipt) return;
      throw new Conflict("Invalid or expired reservation.");
    }
    const p = this.current(t).probe;
    if (!p) throw new Conflict("Execution requires a local result.");
    p.receipt = receipt;
    p.outcome = input.outcome;
    // Transport only. No revision, examResult or successful execution is inferred.
    this.finish(t, input.outcome === "failed" ? "failed" : "interrupted",
      "Runner probe " + input.outcome + ". No implementation or verified revision.");
  }

  planning = false;
  get occupied() {
    return Boolean(this.active || this.planning || this.pendingLease());
  }
  async create(
    input: z.infer<typeof liveInput>,
    scoped?: {
      id: string;
      base: string;
      goal?: Task["goal"];
      exam?: Task["exam"];
    },
  ) {
    const data = liveInput.parse(input),
      base = scoped?.base ?? (await baseCommit(this.repo));
    const run: Execution = {
      id: randomUUID(),
      status: "pending",
      tokenLimit: scoped?.exam && this.localEnabled
        ? this.policy.maxLocalBasicBTokensPerTask ?? this.policy.maxTotalTokensPerTask
        : data.tokenLimit ?? this.policy.maxTotalTokensPerTask,
      profile: data.profile ?? "local",
      budgetPolicy: data.budgetPolicy ?? "cancel",
      softPercent: data.softPercent ?? 80,
      base,
      requested: new Date().toISOString(),
      files: [],
    };
    const t: Task = {
      id: scoped?.id ?? "LIVE-" + randomUUID(),
      ...(scoped?.goal ? { goal: scoped.goal } : {}),
      ...(scoped?.exam ? { exam: scoped.exam } : {}),
      title: data.title,
      created: run.requested,
      status: "blocked",
      progress: 0,
      island: "development",
      retried: false,
      execution: {
        retryLimit: this.policy.maxRetriesPerTask,
        instructions: data.instructions,
        testFile: data.testFile,
        runs: [run],
      },
    };
    this.state.tasks.push(t);
    this.append(t, { type: "task.created", payload: { title: t.title } });
    if (t.exam)
      this.activity(
        t,
        "Queued under human GitHub approval " + t.exam.approvalId,
      );
    else if (t.goal)
      this.activity(
        t,
        "Queued under approved goal plan " + t.goal.revision.slice(0, 12),
      );
    else
      this.append(t, {
        type: "approval.required",
        payload: {
          agentId: t.island,
          reason: "Review the scope and approve local Codex execution.",
        },
      });
    this.notify();
    return t;
  }
  followUp(
    id: string,
    parent: Execution,
    request: Feedback,
    sourceCommit: string,
  ) {
    const task = this.task(id),
      runs = task.execution!.runs;
    const previous = runs.find(
      (r) => r.followUp?.revision === request.revision,
    );
    if (previous) {
      if (
        previous.followUp?.feedback !== request.feedback ||
        JSON.stringify(previous.followUp.criteria) !==
          JSON.stringify(request.criteria)
      )
        throw new Conflict("Feedback was already submitted for this revision.");
      return previous;
    }
    if (
      this.current(task) !== parent ||
      !["completed", "failed"].includes(parent.status)
    )
      throw new Conflict(
        "Only the latest finished attempt can receive feedback.",
      );
    const depth = (parent.followUp?.depth ?? 0) + 1;
    if (depth > 3)
      throw new Conflict(
        "The limit of three follow-up revisions has been reached.",
      );
    const child: Execution = {
      id: randomUUID(),
      status: "pending",
      requested: new Date().toISOString(),
      files: [],
      base: parent.base,
      tokenLimit: parent.tokenLimit,
      budgetPolicy: parent.budgetPolicy,
      profile: parent.profile,
      softPercent: parent.softPercent,
      followUp: { ...request, parentRunId: parent.id, sourceCommit, depth },
    };
    parent.revisionId ??= request.revision;
    runs.push(child);
    task.status = "blocked";
    task.progress = 0;
    task.island = "development";
    this.activity(
      task,
      "Changes requested on " + request.revision.slice(0, 12),
    );
    if (task.goal)
      this.activity(
        task,
        "Repair queued under approved goal plan " +
          task.goal.revision.slice(0, 12),
      );
    else
      this.append(task, {
        type: "approval.required",
        payload: {
          agentId: task.island,
          reason: "Review feedback and approve a separate follow-up workspace.",
        },
      });
    this.notify(request.revision);
    return child;
  }
  retry(id: string, tokenLimit = this.policy.maxTotalTokensPerTask) {
    const t = this.task(id),
      runs = t.execution!.runs,
      previous = this.current(t);
    if (
      !["failed", "timed_out", "interrupted"].includes(previous.status) ||
      runs.filter((r) => r.followUp?.revision === previous.followUp?.revision)
        .length > this.policy.maxRetriesPerTask
    )
      throw new Conflict("No further retry is available.");
    runs.push({
      id: randomUUID(),
      status: "pending",
      tokenLimit,
      profile: previous.profile,
      budgetPolicy: previous.budgetPolicy,
      softPercent: previous.softPercent,
      followUp: previous.followUp,
      base: previous.base,
      requested: new Date().toISOString(),
      files: [],
    });
    t.status = "blocked";
    t.island = "development";
    t.progress = 0;
    t.retried = true;
    this.append(t, {
      type: "approval.required",
      payload: {
        agentId: t.island,
        reason: "Approve a new worktree and attempt.",
      },
    });
    this.notify();
  }
  probesEnabled = false;
  localEnabled = false;
  approve(id: string, runId: string, deadline?: number, specHash?: string) {
    const t = this.task(id),
      run = this.current(t);
    const probe = (this.probesEnabled || this.localEnabled) && t.exam;
    if (!probe && !this.executionAvailable && !(t.exam ? this.remote?.examReady : this.remote?.ready))
      throw new Conflict(runnerUnavailable);
    if (this.occupied || run.status !== "pending" || run.id !== runId)
      throw new Conflict(
        "This run is no longer pending or another live run is active.",
      );
    if (probe) {
      if (!specHash || !/^[a-f0-9]{64}$/.test(specHash) || !/^[a-f0-9]{40}$/.test(run.base))
        throw new Conflict("Approved exam scope required.");
      const end = Math.min(deadline ?? Infinity, Date.now() +
        Math.min(examWallSeconds, this.policy.maxWallSecondsPerTask) * 1000);
      if (end <= Date.now()) throw new Conflict("Expired approval.");
      const budget: LocalBudgetPolicy | undefined = this.localEnabled ? this.policy.localBasicBBudget : undefined;
      if (this.localEnabled && (!budget || this.policy.maxLocalBasicBTokensPerTask === undefined))
        throw new Conflict("Local Basic B budget policy required.");
      const { approval } = this.scope(t, specHash, end, budget);
      if (this.localEnabled) run.local = { specHash, deadline: end, approval, ...(budget ? { budget } : {}) };
      else run.probe = { specHash, deadline: end, approval };
      run.decision = "approved";
      run.decided = new Date().toISOString();
      run.status = "starting";
      t.status = "queued";
      this.leasedTask = t;
      this.scheduleExpiry();
      this.activity(t, this.localEnabled ? "Approved for local execution." : "Approved for local transport probe.");
      this.notify();
      return;
    }
    if (this.remote) {
      if (!this.remote.supports(t))
        throw new Conflict("This task is outside the configured Actions runner scope.");
      const exam = this.remote.examScope(t);
      const limit = exam ? Math.min(examWallSeconds, this.policy.maxWallSecondsPerTask) : this.policy.maxWallSecondsPerTask;
      const end = Math.min(deadline ?? Infinity, Date.now() + limit * 1000);
      const expires = exam ? Math.floor(end / 1000) * 1000 : end;
      const approval = exam ? examApproval(run.id, run.base, expires, exam) : createHash("sha256").update(JSON.stringify([
        t.id, run.id, run.base, expires, t.execution!.instructions, t.execution!.testFile,
      ])).digest("hex");
      run.remote = { approval, workflowId: 0, workflowSha: "", deadline: expires, ...(exam ? { exam } : {}) };
      run.status = "starting";
      run.decision = "approved";
      run.decided = new Date().toISOString();
      t.status = "queued";
      this.activity(t, "Start approved · requesting isolated GitHub Actions runner.");
      this.notify();
      this.watchRemote(t, run);
      return;
    }
    Object.assign(run, worktreeFor(this.repo, run.id), {
      status: "starting",
      decision: "approved",
      decided: new Date().toISOString(),
    });
    t.status = "queued";
    this.activity(
      t,
      t.goal
        ? "Dispatched under goal plan " + t.goal.revision.slice(0, 12)
        : "Start approved · preparing isolated worktree",
    );
    this.notify();
    const controller = new AbortController();
    const done = this.execute(t, controller, deadline).finally(() => {
      this.active = undefined;
    });
    this.active = { id, controller, done };
  }
  cancel(id: string) {
    const t = this.task(id),
      run = this.current(t);
    if (run.status === "pending") {
      run.decision = "cancelled";
      run.decided = new Date().toISOString();
      this.finish(t, "cancelled", "Start request cancelled.");
      return;
    }
    if (this.pendingLease() === t) {
      this.finish(t, "cancelled", "Local reservation cancelled.");
      return;
    }
    if (this.active?.id !== id || !transient(run.status))
      throw new Conflict("This run is no longer active.");
    if (run.remote) {
      run.remote.stopped = "cancelled";
      this.activity(t, "Operator requested Actions cancellation.");
      this.notify();
      return;
    }
    this.active.controller.abort("cancelled");
  }
  recoverActions(taskId: string, runId: string, githubId: number) {
    const task = this.task(taskId);
    const run = this.current(task);
    if (run.id !== runId || run.remote?.githubId !== githubId)
      throw new Conflict("Recovery must identify the exact persisted Factory and GitHub runs.");
    if (run.status === "completed" || run.status === "verifying") return;
    if (!this.remote?.supports(task) || this.occupied || run.status !== "failed" ||
        run.decision !== "approved" || !run.remote.dispatchRequested ||
        run.remote.stopped || run.revisionId ||
        !["GitHub Actions request failed (404).",
          "GitHub Actions GET /actions/runs/" + githubId + " failed (404)."].includes(run.error ?? ""))
      throw new Conflict("Only an approved offline Actions run stopped by a lookup 404 can be recovered.");
    run.status = "verifying";
    run.ended = undefined;
    run.error = undefined;
    task.status = "reviewing";
    this.activity(task, "Recovering the completed Actions result for run " + githubId + ".");
    this.notify();
    this.watchRemote(task, run);
  }
  private watchRemote(task: Task, run: Execution) {
    const remote = run.remote!;
    const recovery = run.status === "verifying";
    const controller = new AbortController();
    const persist = (activity?: string) => {
      if (activity) this.activity(task, activity);
      if (run.status === "running" && task.progress === 25 &&
          !this.state.agents.some((agent) => agent.taskId === task.id))
        this.station(task, "development", "working");
      this.notify();
    };
    const done = (async () => {
      if (Date.now() >= remote.deadline && !remote.githubId)
        remote.stopped ??= "timed_out";
      const remaining = remote.deadline - Date.now();
      const timer = !recovery && remaining > 0 ? setTimeout(() => {
        remote.stopped ??= "timed_out";
        persist("Actions wall-clock deadline reached.");
      }, remaining) : undefined;
      try {
        if (recovery) {
          await this.remote!.reconcileCompleted(this.ledger, this.repo, task, run, controller.signal);
          persist("Independently verified revision and test receipt retained.");
        } else {
          await this.remote!.run(this.ledger, this.repo, task, run, controller.signal, persist);
        }
        if (!controller.signal.aborted)
          this.finish(task, remote.stopped ?? "completed");
      } catch (error) {
        if (!controller.signal.aborted)
          this.finish(task, "failed", error instanceof Error && !("cmd" in error) && !(error instanceof z.ZodError)
            ? error.message.slice(0, 350) : "Actions execution could not be verified.");
      } finally {
        clearTimeout(timer);
        this.active = undefined;
      }
    })();
    this.active = { id: task.id, controller, done };
  }
  async close() {
    if (this.leasedTask) this.finish(this.leasedTask, "interrupted", "Core stopped during reservation.");
    this.active?.controller.abort("interrupted");
    await this.active?.done;
  }
  private finish(t: Task, status: RunStatus, message?: string) {
    const run = this.current(t);
    if (this.leasedTask === t) {
      clearTimeout(this.leaseTimer);
      this.leasedTask = undefined;
    }
    run.status = status;
    run.ended = new Date().toISOString();
    run.error = message;
    if (status === "completed") {
      t.status = "completed";
      t.progress = 100;
      this.station(t, t.island, "completed");
      this.append(t, {
        type: "task.completed",
        payload: { agentId: t.island },
      });
    } else {
      t.status = status === "cancelled" ? "cancelled" : "failed";
      if (this.state.agents.some((a) => a.taskId === t.id))
        this.station(t, t.island, "idle");
      this.activity(t, message ?? status);
    }
    this.notify();
  }
  private async execute(t: Task, ctl: AbortController, deadline?: number) {
    const run = this.current(t),
      signal = ctl.signal;
    const timer = setTimeout(
      () => ctl.abort("timed_out"),
      Math.min(
        t.exam ? 30 * 60 * 1000 : this.policy.maxWallSecondsPerTask * 1000,
        deadline === undefined ? Infinity : Math.max(1, deadline - Date.now()),
      ),
    );
    let outcome: RunStatus = "completed",
      message: string | undefined;
    try {
      await checkout(
        this.repo,
        run.id,
        run.followUp?.sourceCommit ?? run.base,
        signal,
      );
      this.emit(t.id, {
        type: "run.activity",
        payload: { agentId: t.island, detail: "Isolated Git worktree ready" },
      });
      await this.adapter.run(t, run.worktree!, this, signal, (fields) => {
        signal.throwIfAborted();
        if (
          fields.totalTokens !== undefined &&
          fields.totalTokens < (run.totalTokens ?? 0)
        )
          return;
        Object.assign(run, fields);
        const threshold = run.tokenLimit ?? this.policy.maxTotalTokensPerTask;
        if (
          !run.warned &&
          fields.totalTokens !== undefined &&
          fields.totalTokens >=
            Math.ceil((threshold * (run.softPercent ?? 80)) / 100)
        ) {
          run.warned = true;
          this.activity(
            t,
            "Reported token usage reached the soft warning threshold.",
          );
        }
        if (fields.status === "running") {
          t.status = "working";
          t.progress = 25;
          this.station(t, "development", "working");
          this.append(t, {
            type: "task.started",
            payload: { agentId: "development" },
          });
        }
        if (fields.status === "verifying") {
          t.status = "reviewing";
          t.progress = 75;
          this.station(t, "quality", "reviewing");
        }
        this.notify();
        if (
          run.budgetPolicy !== "warn" &&
          (fields.totalTokens ?? 0) >
            (run.tokenLimit ?? this.policy.maxTotalTokensPerTask)
        )
          ctl.abort("budget");
      });
      signal.throwIfAborted();
    } catch (error) {
      outcome = "failed";
      message =
        error instanceof Error &&
        !("cmd" in error) &&
        !(error instanceof z.ZodError)
          ? error.message.slice(0, 350)
          : "Local execution setup failed. Check Git, sandbox policy and Codex configuration.";
    } finally {
      try {
        if (run.worktree && existsSync(run.worktree))
          run.files = await changedFiles(run.worktree, run.base);
      } catch {
        if (outcome === "completed") outcome = "failed";
        message = (message ?? "") + " Unable to collect worktree changes.";
      }
      if (
        !signal.aborted &&
        run.worktree &&
        ["completed", "failed"].includes(outcome) &&
        run.files.length
      ) {
        try {
          const s = await snapshot(this.repo, run);
          if (s.eligible) {
            await retainRevision(this.ledger, this.repo, t.id, run, s);
            run.revisionId = s.revision;
          }
        } catch {
          if (outcome === "completed") outcome = "failed";
          message =
            (message ?? "") +
            " Could not retain the immutable output revision.";
        }
      }
      clearTimeout(timer);
      if (signal.aborted) {
        const reason = signal.reason;
        if (reason === "budget") {
          outcome = "failed";
          message = "Observed token usage exceeded the run limit.";
        } else if (reason === "timed_out") {
          outcome = "timed_out";
          message = "Wall-clock deadline reached.";
        } else if (reason === "interrupted") {
          outcome = "interrupted";
          message = "Backend stopped during execution.";
        } else {
          outcome = "cancelled";
          message = "Run cancelled by the user.";
        }
      }

      this.finish(t, outcome, message);
    }
  }
}
