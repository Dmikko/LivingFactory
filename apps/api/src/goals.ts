import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rmdir } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";
import { goalInput, validatePlan } from "@factory/contracts";
import type {
  Goal,
  GoalInput,
  GoalStep,
  PlanNode,
  Usage,
} from "@factory/contracts";
import { Conflict, LiveFactory } from "./live.ts";
import { LocalCodex } from "./codex.ts";
import { Ledger } from "./ledger.ts";
import { baseCommit } from "./worktree.ts";
import { plumbing, renderTree } from "./revision.ts";
import { verifyIntegration } from "./verification.ts";

const policy = z
  .object({
    dailyGoalTokens: z.number().int().positive(),
    dailyCodingRuns: z.number().int().positive(),
    plannerTokens: z.number().int().positive(),
    plannerSeconds: z.number().positive(),
    repairsPerStep: z.number().int().min(0).max(3),
    smallProfile: z.enum(["small", "local"]),
    complexProfile: z.enum(["architecture", "local"]),
  })
  .parse(
    JSON.parse(
      readFileSync(
        new URL("../../../config/goal-budgets.json", import.meta.url),
        "utf8",
      ),
    ),
  );
const now = () => new Date().toISOString();
const message = (e: unknown) =>
  e instanceof Error ? e.message.slice(0, 450) : "Goal operation failed.";
const conflict = (s: string): never => {
  throw new Conflict(s);
};
type Revision = Goal["plans"][number];
function identity(g: Goal, r: Omit<Revision, "revision">, index: number) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        g.id,
        g.base,
        g.input,
        index,
        r.plan,
        r.feedback,
        r.profiles,
      ]),
    )
    .digest("hex");
}
export class Goals {
  private all = new Map<string, Goal>();
  private live: LiveFactory;
  private ledger: Ledger;
  private planner: LocalCodex["plan"];
  private verify: typeof verifyIntegration;
  private timer?: ReturnType<typeof setInterval>;
  private pending?: Promise<void>;
  private planning?: { id: string; ctl: AbortController; done: Promise<void> };
  private closed = false;
  constructor(
    ledger: Ledger,
    live: LiveFactory,
    planner?: LocalCodex["plan"],
    verify = verifyIntegration,
  ) {
    this.ledger = ledger;
    this.live = live;
    const codex = new LocalCodex();
    this.planner = planner ?? codex.plan.bind(codex);
    this.verify = verify;
    for (const row of ledger.db
      .prepare("SELECT projection FROM goals ORDER BY rowid")
      .all()) {
      const g = JSON.parse(String(row.projection)) as Goal;
      this.all.set(g.id, g);
      if (g.status === "planning") {
        g.planning.at(-1)!.ended = now();
        this.block(
          g,
          "Planning was interrupted by a backend restart. Request a new plan.",
        );
      }
    }
  }
  start() {
    this.timer = setInterval(() => {
      void this.tick();
    }, 650);
    this.timer.unref();
  }
  async close() {
    this.closed = true;
    clearInterval(this.timer);
    this.planning?.ctl.abort();
    await Promise.allSettled([this.pending, this.planning?.done]);
  }
  get(id: string) {
    return this.all.get(id) ?? conflict("Unknown goal.");
  }
  private save(g: Goal, detail?: string) {
    if (detail) g.log.push({ at: now(), detail });
    this.ledger.db
      .prepare(
        "INSERT INTO goals(id,projection) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET projection=excluded.projection",
      )
      .run(g.id, JSON.stringify(g));
  }
  private block(g: Goal, detail: string) {
    g.status = "blocked";
    g.error = detail;
    this.save(g, detail);
  }
  private attempts(g: Goal) {
    return this.live.state.tasks
      .filter((t) => t.goal?.id === g.id)
      .flatMap((t) => t.execution!.runs);
  }
  metrics(g: Goal) {
    const runs = this.attempts(g),
      receipts: Usage[] = [...g.planning.map((p) => p.usage), ...runs];
    const sum = (
      k: keyof Pick<
        Usage,
        | "inputTokens"
        | "outputTokens"
        | "cachedInputTokens"
        | "totalTokens"
        | "toolCalls"
        | "transportRetries"
      >,
    ) => receipts.reduce((n, r) => n + (r[k] ?? 0), 0);
    return {
      inputTokens: sum("inputTokens"),
      cachedInputTokens: sum("cachedInputTokens"),
      outputTokens: sum("outputTokens"),
      totalTokens: sum("totalTokens"),
      toolCalls: sum("toolCalls"),
      transportRetries: sum("transportRetries"),
      runs: runs.length,
      repairs: runs.filter((r) => r.followUp).length,
      completed: g.steps.filter((s) => s.status === "complete").length,
      durationMs: [
        ...g.planning.map((p) => [p.started, p.ended]),
        ...runs.map((r) => [r.decided, r.ended]),
      ].reduce(
        (n, [a, b]) =>
          n + (a ? (b ? Date.parse(b) : Date.now()) - Date.parse(a) : 0),
        0,
      ),
    };
  }
  private available(g: Goal) {
    const today = now().slice(0, 10);
    let daily = 0;
    for (const goal of this.all.values()) {
      for (const p of goal.planning)
        if (p.started.startsWith(today)) daily += p.usage.totalTokens ?? 0;
      for (const r of this.attempts(goal))
        if ((r.decided ?? r.requested).startsWith(today))
          daily += r.totalTokens ?? 0;
    }
    return Math.min(
      g.input.tokens - this.metrics(g).totalTokens,
      policy.dailyGoalTokens - daily,
    );
  }
  list() {
    return [...this.all.values()].map((g) => ({
      ...g,
      metrics: this.metrics(g),
      activeIsland:
        g.status === "planning"
          ? "planning"
          : g.steps.some((s) => s.status === "verifying") &&
              g.status === "running"
            ? "quality"
            : this.live.state.agents.find(
                (a) =>
                  a.taskId &&
                  g.steps.some((s) => s.taskId === a.taskId) &&
                  ["working", "reviewing"].includes(a.status),
              )?.id,
    }));
  }
  async diff(id: string) {
    const g = this.get(id);
    return renderTree(this.live.repo, g.id, g.base, g.base, g.head);
  }
  async create(raw: GoalInput) {
    const input = goalInput.parse(raw),
      id = randomUUID(),
      base = await baseCommit(this.live.repo);
    if (this.live.occupied) conflict("The Codex slot is occupied.");
    const g: Goal = {
      id,
      base,
      head: base,
      branch: "factory/goal-" + id,
      created: now(),
      input,
      plans: [],
      planning: [],
      log: [],
      steps: [],
      status: "planning",
    };
    this.all.set(id, g);
    this.plan(g, "");
    return g;
  }
  private plan(g: Goal, feedback: string) {
    if (!this.live.executionAvailable) {
      this.block(g, "Goal saved. Codex planning is unavailable on this staging host.");
      return;
    }
    if (this.live.occupied) conflict("The Codex slot is occupied.");
    const cap = Math.min(policy.plannerTokens, this.available(g));
    if (cap <= 0) {
      this.block(g, "Planning token budget exhausted.");
      return;
    }
    this.live.planning = true;
    const ctl = new AbortController(),
      entry: Goal["planning"][number] = { started: now(), usage: {} };
    g.planning.push(entry);
    g.status = "planning";
    delete g.error;
    this.save(g, "Read-only planning started.");
    const timer = setTimeout(
      () => ctl.abort("Planning deadline reached."),
      policy.plannerSeconds * 1000,
    );
    const done = (async () => {
      let cwd: string | undefined;
      try {
        cwd = await mkdtemp(join(tmpdir(), "living-factory-plan-"));
        const brief = JSON.stringify({
          objective: g.input.objective,
          constraints: g.input.constraints,
          acceptance: g.input.acceptance,
          allowedFiles: g.input.paths,
          maxTasks: Math.min(6, g.input.maxRuns),
          feedback,
          previousPlan: g.plans.at(-1)?.plan,
          requirements:
            "Use short lowercase task keys. Give each task its own scoped Node .test.mjs file and list all changed files. Escalate strategic, sensitive or external work. Each task must be verifiable at its dependency frontier.",
        });
        const raw = await this.planner(g.id, brief, cwd, ctl.signal, (u) => {
          if (
            u.totalTokens !== undefined &&
            u.totalTokens < (entry.usage.totalTokens ?? 0)
          )
            return;
          for (const k of [
            "model",
            "threadId",
            "turnId",
            "toolCalls",
            "transportRetries",
            "totalTokens",
            "inputTokens",
            "cachedInputTokens",
            "outputTokens",
          ] as const) {
            if (
              u[k] !== undefined &&
              (k !== "totalTokens" ||
                Number(u[k]) >= (entry.usage.totalTokens ?? 0))
            )
              Object.assign(entry.usage, { [k]: u[k] });
          }
          this.save(g);
          if ((entry.usage.totalTokens ?? 0) > cap)
            ctl.abort("Planning token threshold exceeded.");
        });
        ctl.signal.throwIfAborted();
        const plan = validatePlan(raw, g.input),
          record = {
            plan,
            feedback,
            profiles: {
              small: policy.smallProfile,
              complex: policy.complexProfile,
            },
          };
        g.plans.push({
          ...record,
          revision: identity(g, record, g.plans.length),
        });
        g.status = "review";
        this.save(g, "Codex plan ready for review.");
      } catch (e) {
        if (g.status !== "cancelled")
          this.block(
            g,
            ctl.signal.aborted ? String(ctl.signal.reason) : message(e),
          );
      } finally {
        if (cwd) await rmdir(cwd).catch(() => {});
        entry.ended = now();
        this.save(g);
        clearTimeout(timer);
        this.live.planning = false;
        this.planning = undefined;
      }
    })();
    this.planning = { id: g.id, ctl, done };
  }
  command(id: string, action: string, revision: string, feedback = "") {
    const g = this.get(id),
      r = g.plans.at(-1);
    if (revision !== (r?.revision ?? "")) conflict("Plan revision is stale.");
    if (action === "reviewed") {
      if (
        g.status !== "completed" ||
        !g.approved ||
        g.approved !== revision ||
        feedback !== g.head
      )
        conflict("Review the exact completed goal commit.");
      if (!g.reviewed) {
        g.reviewed = { commit: g.head, at: now() };
        this.save(g, "Operator reviewed final commit " + g.head);
      }
      return g;
    }
    if (action === "cancel") {
      if (["cancelled", "completed"].includes(g.status)) return g;
      g.status = "cancelled";
      this.save(g, "Operator cancelled goal.");
      if (this.planning?.id === id) this.planning.ctl.abort();
      for (const s of g.steps) {
        const t = this.task(s),
          run = t?.execution?.runs.at(-1);
        if (
          run &&
          ["pending", "running", "starting", "verifying"].includes(run.status)
        )
          this.live.cancel(s.taskId);
      }
      return g;
    }
    if (action === "replan") {
      if (
        g.approved ||
        !["review", "rejected", "blocked"].includes(g.status) ||
        !feedback.trim()
      )
        conflict("An unapproved plan and change request are required.");
      this.plan(g, feedback);
      return g;
    }
    if (action === "pause" && g.status === "running") {
      g.status = "paused";
      this.save(
        g,
        "Paused dispatch and branch advancement. Active work may finish.",
      );
      return g;
    }
    if (action === "resume" && g.status === "paused") {
      if (!this.live.executionAvailable) conflict("Goal execution requires an isolated runner.");
      g.status = "running";
      this.save(g, "Operator resumed goal.");
      return g;
    }
    if (
      action === "advance" &&
      g.status === "blocked" &&
      g.approved === revision &&
      !g.input.internal
    ) {
      if (!this.live.executionAvailable) conflict("Goal promotion requires an isolated runner.");
      const s = g.steps.find((s) => s.status === "verified");
      if (!s || feedback !== s.revision)
        conflict("Select the exact verified step revision.");
      g.status = "running";
      g.error = undefined;
      s!.promotionApproval = s!.revision;
      this.save(g, "Operator authorized promotion " + s!.revision);
      return g;
    }
    if (!r || g.status !== "review")
      return conflict("Plan is not awaiting a decision.");
    if (action === "reject") {
      g.status = "rejected";
      this.save(g, "Operator rejected " + revision);
      return g;
    }
    if (
      action !== "approve" ||
      r.plan.risk !== "ordinary" ||
      identity(g, r, g.plans.length - 1) !== revision
    )
      conflict("An unchanged ordinary-risk plan is required.");
    if (!this.live.executionAvailable) conflict("Goal execution requires an isolated runner.");
    g.approved = revision;
    g.status = "running";
    g.deadline = Date.now() + g.input.minutes * 60000;
    g.steps = r.plan.tasks.map((t) => ({
      key: t.key,
      taskId: "LIVE-" + randomUUID(),
      status: "queued",
      checks: [],
      diagnostics: [],
    }));
    this.save(g, "Operator approved plan " + revision);
    return g;
  }
  private task(s: GoalStep) {
    return this.live.state.tasks.find((t) => t.id === s.taskId);
  }
  tick() {
    if (this.closed || this.pending || !this.live.executionAvailable) return this.pending;
    this.pending = this.cycle().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }
  private async cycle() {
    for (const g of this.all.values()) {
      if (!["running", "paused"].includes(g.status)) continue;
      try {
        const r = g.plans.at(-1)!;
        if (
          g.approved !== r.revision ||
          identity(g, r, g.plans.length - 1) !== g.approved
        )
          throw Error("Plan authorization changed.");
        if (Date.now() > g.deadline! || this.available(g) <= 0) {
          for (const s of g.steps) {
            const run = this.task(s)?.execution?.runs.at(-1);
            if (
              run &&
              ["pending", "starting", "running", "verifying"].includes(
                run.status,
              )
            )
              this.live.cancel(s.taskId);
          }
          throw Error("Goal time or token budget exhausted.");
        }
        if (g.status === "paused") continue;
        const step = g.steps.find(
          (s) =>
            s.status !== "complete" &&
            r.plan.tasks
              .find((n) => n.key === s.key)!
              .dependencies.every((k) =>
                g.steps.some((v) => v.key === k && v.status === "complete"),
              ),
        );
        if (!step) {
          if (g.steps.some((s) => s.status !== "complete"))
            throw Error("Unverified dependency.");
          await this.checkGoalHead(g);
          if (g.status !== "running" || this.closed) continue;
          g.status = "completed";
          this.save(g, "All tasks verified on the combined goal branch.");
          continue;
        }
        try {
          await this.step(g, r, step);
        } catch (e) {
          step.status = "blocked";
          throw e;
        }
      } catch (e) {
        if (g.status === "running" || g.status === "paused")
          this.block(g, message(e));
      }
    }
  }
  private async step(g: Goal, r: Revision, s: GoalStep) {
    const spec = r.plan.tasks.find((n) => n.key === s.key)!;
    if (s.status === "verified") {
      await this.promote(g, s);
      return;
    }
    if (s.status === "backoff" && Date.now() < (s.retryAt ?? 0)) return;
    let task = this.task(s);
    const remaining = Math.min(this.available(g), g.input.runTokens);
    if (!task) {
      if (this.live.occupied) return;
      if (this.attempts(g).length >= g.input.maxRuns)
        throw Error("Execution count budget exhausted.");
      await this.checkGoalHead(g);
      if (g.status !== "running" || this.closed) return;
      s.base = g.head;
      this.save(g);
      task = await this.live.create(
        {
          title: spec.title,
          instructions: [
            spec.deliverable,
            "Allowed changed files: " + spec.paths.join(", "),
            "Verification: " + spec.verification,
            "Constraints: " + g.input.constraints,
          ].join("\n"),
          testFile: spec.testFile,
          profile: r.profiles[spec.complexity],
          tokenLimit: remaining,
        },
        {
          id: s.taskId,
          base: s.base,
          goal: { id: g.id, revision: r.revision, key: s.key },
        },
      );
    }
    if (g.status !== "running" || this.closed) return;
    let run = task.execution!.runs.at(-1)!;
    if (s.status === "backoff" && run.status !== "pending") {
      if (
        !run.revisionId ||
        !s.candidate ||
        this.attempts(g).length >= g.input.maxRuns
      )
        throw Error("Repair execution budget exhausted.");
      run = this.live.followUp(
        task.id,
        run,
        {
          revision: run.revisionId,
          feedback: "Correct the diagnosed failure: " + s.diagnostics.at(-1),
          criteria: [{ kind: "human", description: spec.verification }],
        },
        s.candidate,
      );
      s.checks = [];
      delete s.revision;
      delete s.candidate;
      this.save(g, "Repair queued for " + s.key);
    }
    if (run.status === "pending") {
      if (this.live.occupied) return;
      run.tokenLimit = Math.min(run.tokenLimit ?? remaining, remaining);
      const today = now().slice(0, 10);
      const dispatched = this.live.state.tasks
        .filter((t) => t.goal)
        .flatMap((t) => t.execution!.runs)
        .filter(
          (r) => r.decided?.startsWith(today) && r.decision === "approved",
        ).length;
      if (dispatched >= policy.dailyCodingRuns)
        throw Error("Global daily execution limit reached.");
      this.live.approve(task.id, run.id, g.deadline);
      s.status = "running";
      this.save(g, "Plan dispatched " + s.key + " · " + run.id);
      return;
    }
    if (["starting", "running", "verifying"].includes(run.status)) return;
    if (!["completed", "failed"].includes(run.status) || !run.revisionId)
      throw Error(
        s.key +
          ": " +
          (run.error ?? run.status) +
          "; inspect the retained attempt.",
      );
    const row = this.ledger.db
      .prepare(
        "SELECT source_commit,snapshot FROM revisions WHERE revision=? AND run_id=? AND task_id=?",
      )
      .get(run.revisionId, run.id, task.id);
    if (!row) throw Error("Verified output snapshot is missing.");
    const snapshot = JSON.parse(
      String(row.snapshot),
    ) as import("@factory/contracts").ReviewSnapshot;
    if (
      !snapshot.eligible ||
      !snapshot.files.length ||
      snapshot.files.some(
        (f) =>
          !spec.paths.includes(f.path) ||
          (f.previous && !spec.paths.includes(f.previous)),
      )
    )
      throw Error("Output exceeded approved file scope.");
    s.candidate = String(row.source_commit);
    s.revision = run.revisionId;
    if (
      run.status === "failed" ||
      !run.verification?.passed ||
      run.verification.exitCode !== 0
    ) {
      this.repair(g, s, spec, run.error ?? "Node verification did not pass.");
      return;
    }
    const ref = "refs/heads/factory/candidate-" + run.id;
    await this.ensureRef(ref, s.candidate);
    if (g.status !== "running" || this.closed) return;
    s.status = "verifying";
    s.checks = [];
    this.save(g, "Verifying combined commit " + s.candidate);
    const prior = r.plan.tasks
      .filter((n) =>
        g.steps.some(
          (step) => step.key === n.key && step.status === "complete",
        ),
      )
      .map((n) => n.testFile);
    const ok = await this.verify(
      this.live.repo,
      run,
      (c) => {
        s.checks.push(c);
        this.save(g);
      },
      s.candidate,
      ref,
      prior,
    );
    if (this.get(g.id).status === "cancelled" || this.closed) return;
    if (!ok) {
      const failed = s.checks.at(-1);
      this.repair(
        g,
        s,
        spec,
        (failed?.name ?? "Verification") + ": " + (failed?.detail ?? "failed"),
      );
      return;
    }
    s.status = "verified";
    this.save(g, "Verified " + s.key + " at " + s.candidate);
  }
  private repair(g: Goal, s: GoalStep, spec: PlanNode, detail: string) {
    const fingerprint = (value: string) => value.split(" Local receipt:")[0];
    const previous = s.diagnostics.some(
        (d) => fingerprint(d) === fingerprint(detail),
      ),
      repairs = this.task(s)!.execution!.runs.length - 1;
    s.diagnostics.push(detail);
    if (
      previous ||
      repairs >= policy.repairsPerStep ||
      this.attempts(g).length >= g.input.maxRuns ||
      !s.candidate ||
      detail.includes("Prepare isolated verifier")
    ) {
      s.status = "blocked";
      throw Error(spec.title + ": " + detail);
    }
    s.status = "backoff";
    s.retryAt = Date.now() + 10000 * 2 ** repairs;
    this.save(g, "Repair scheduled: " + detail);
  }
  private async checkGoalHead(g: Goal) {
    const ref = (
      await plumbing(this.live.repo, [
        "for-each-ref",
        "--format=%(objectname)",
        "refs/heads/" + g.branch,
      ])
    ).trim();
    if (ref !== g.head && (ref || g.head !== g.base))
      throw Error("Goal branch diverged from the last verified commit.");
  }
  private async ensureRef(ref: string, commit: string) {
    try {
      await plumbing(this.live.repo, [
        "update-ref",
        ref,
        commit,
        "0".repeat(commit.length),
      ]);
    } catch {
      if (
        (
          await plumbing(this.live.repo, ["rev-parse", "--verify", ref])
        ).trim() !== commit
      )
        throw Error("Factory branch changed outside the goal.");
    }
  }
  private async promote(g: Goal, s: GoalStep) {
    if (!g.input.internal && s.promotionApproval !== s.revision) {
      this.block(
        g,
        "Explicit approval required for verified revision " + s.revision,
      );
      return;
    }
    const ref = "refs/heads/" + g.branch;
    if (g.head === g.base) {
      const known = (
        await plumbing(this.live.repo, [
          "for-each-ref",
          "--format=%(objectname)",
          ref,
        ])
      ).trim();
      if (!known) await this.ensureRef(ref, g.base);
    }
    const current = (
      await plumbing(this.live.repo, ["rev-parse", "--verify", ref])
    ).trim();
    if (current !== s.candidate) {
      if (current !== s.base || g.head !== s.base)
        throw Error("Goal branch moved outside its authorized lineage.");
      if (
        (await plumbing(this.live.repo, ["worktree", "list", "--porcelain"]))
          .split(/\r?\n/)
          .includes("branch " + ref)
      )
        throw Error(
          "Goal branch is checked out. Release it before advancement.",
        );
      if (g.status !== "running" || this.closed || Date.now() > g.deadline!)
        return;
      await plumbing(this.live.repo, [
        "update-ref",
        ref,
        s.candidate!,
        current,
      ]);
    }
    g.head = s.candidate!;
    s.status = "complete";
    this.save(g, "Advanced " + g.branch + " to " + g.head);
  }
}
