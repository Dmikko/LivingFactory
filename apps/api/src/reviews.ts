import { mkdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import type {
  Execution,
  ReviewHistory,
  ReviewSnapshot,
} from "@factory/contracts";
import { Ledger } from "./ledger.ts";
import { plumbing, renderTree, ReviewError, snapshot } from "./revision.ts";
import { verifyIntegration, type Check } from "./verification.ts";

type Decision = "approved" | "rejected" | "changes_requested";
export class Reviews {
  private ledger: Ledger;
  private repo: string;
  private jobs = new Map<string, Promise<void>>();
  private verify: typeof verifyIntegration;
  constructor(ledger: Ledger, repo: string, verify = verifyIntegration) {
    this.ledger = ledger;
    this.repo = repo;
    this.verify = verify;
    for (const row of ledger.db
      .prepare("SELECT run_id,revision FROM reviews WHERE status='integrating'")
      .all())
      this.transition(
        String(row.run_id),
        String(row.revision),
        "interrupted",
        "Backend restarted. Inspect the retained integration branch.",
      );
  }
  private transition(id: string, rev: string, status: string, detail: string) {
    const db = this.ledger.db;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(
        "UPDATE reviews SET status=? WHERE run_id=? AND revision=?",
      ).run(status, id, rev);
      db.prepare(
        "INSERT INTO review_audit(run_id,revision,status,occurred,detail) VALUES(?,?,?,?,?)",
      ).run(id, rev, status, new Date().toISOString(), detail);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  history(id: string): ReviewHistory {
    const db = this.ledger.db;
    return {
      records: db
        .prepare(
          "SELECT revision,status,branch,commit_id,checks FROM reviews WHERE run_id=? ORDER BY rowid DESC",
        )
        .all(id)
        .map((r) => ({
          ...r,
          checks: JSON.parse(String(r.checks)),
        })) as ReviewHistory["records"],
      audit: db
        .prepare(
          "SELECT revision,status,occurred,detail FROM review_audit WHERE run_id=? ORDER BY id DESC LIMIT 100",
        )
        .all(id) as unknown as ReviewHistory["audit"],
    };
  }
  snapshot(run: Execution) {
    return snapshot(this.repo, run);
  }
  async open(run: Execution, current: boolean) {
    if (!current && run.revisionId) {
      const row = this.ledger.db
        .prepare("SELECT snapshot FROM revisions WHERE run_id=? AND revision=?")
        .get(run.id, run.revisionId);
      if (row) return JSON.parse(String(row.snapshot)) as ReviewSnapshot;
    }
    const row =
      !current &&
      this.ledger.db
        .prepare(
          "SELECT base,target,tree,revision FROM reviews WHERE run_id=? AND commit_id IS NOT NULL ORDER BY rowid DESC LIMIT 1",
        )
        .get(run.id);
    if (!row) return this.snapshot(run);
    const reviewed = await renderTree(
      this.repo,
      run.id,
      String(row.base),
      String(row.target),
      String(row.tree),
    );
    if (reviewed.revision !== row.revision)
      throw new ReviewError("Stored revision identity mismatch.");
    return reviewed;
  }
  canRequest(run: Execution) {
    if (this.jobs.has(run.id))
      throw new ReviewError("Wait for the current integration to finish.");
  }
  private superseded(run: Execution) {
    return this.ledger
      .load("live")
      ?.tasks.some((t) =>
        t.execution?.runs.some((r) => r.followUp?.parentRunId === run.id),
      );
  }
  async compare(taskId: string, left: string, right: string) {
    const retained = (rev: string) => {
      const row = this.ledger.db
        .prepare(
          "SELECT snapshot FROM revisions WHERE task_id=? AND revision=?",
        )
        .get(taskId, rev);
      if (!row)
        throw new ReviewError("Select two retained revisions from this task.");
      return JSON.parse(String(row.snapshot)) as ReviewSnapshot;
    };
    const from = retained(left),
      to = retained(right);
    const files = (
      await renderTree(this.repo, taskId, from.tree, from.tree, to.tree, {
        ignoreLineEndings: true,
      })
    ).files;
    const changed = new Set(files.flatMap((f) => [f.path, f.previous]));
    const decision = (revision: string) =>
      String(
        this.ledger.db
          .prepare("SELECT status FROM reviews WHERE revision=?")
          .get(revision)?.status ?? "awaiting review",
      );
    return {
      files,
      inherited: to.files
        .filter((f) => !changed.has(f.path))
        .map((f) => f.path),
      fromStatus: decision(left),
      toStatus: decision(right),
    };
  }
  async decide(run: Execution, rev: string, decision: Decision) {
    const s = await this.snapshot(run);
    if (s.revision !== rev || (decision === "approved" && !s.eligible))
      throw new ReviewError(
        "The reviewed change is stale or incomplete. Reload the diff.",
      );
    if (decision === "approved" && run.status !== "completed")
      throw new ReviewError(
        "Only a completed current revision can be approved.",
      );
    if (run.revisionId && (await this.open(run, false)).tree !== s.tree)
      throw new ReviewError("Execution output changed after verification.");
    if (decision === "approved" && this.superseded(run))
      throw new ReviewError("Revision superseded by feedback.");
    const db = this.ledger.db;
    const prev = this.history(run.id).records.find((r) => r.revision === rev);
    if (
      prev?.status === decision ||
      (decision === "approved" &&
        prev &&
        (prev.commit_id || ["integrating", "conflict"].includes(prev.status)))
    )
      return this.history(run.id);
    if (this.jobs.has(run.id) || prev?.commit_id)
      throw new ReviewError("Integration already started for this run.");
    db.prepare(
      "INSERT INTO reviews(run_id,revision,status,base,target,tree) VALUES(?,?,'pending',?,?,?) ON CONFLICT DO NOTHING",
    ).run(run.id, rev, s.base, s.target, s.tree);
    this.transition(run.id, rev, decision, "Operator decision");
    return this.history(run.id);
  }
  integrate(run: Execution, rev: string) {
    const db = this.ledger.db;
    const row = db
      .prepare("SELECT * FROM reviews WHERE run_id=? AND revision=?")
      .get(run.id, rev);
    if (!row)
      throw new ReviewError("Approve this exact revision before integration.");
    if (["verified", "integrating"].includes(String(row.status)))
      return this.history(run.id);
    const recheck =
      ["verification_failed", "interrupted"].includes(String(row.status)) &&
      typeof row.commit_id === "string";
    if (!recheck && (run.status !== "completed" || this.superseded(run)))
      throw new ReviewError("Superseded or unsuccessful revision.");
    if (this.jobs.size)
      throw new ReviewError("Another integration is running.");
    if (row.status !== "approved" && !recheck)
      throw new ReviewError("This revision has no active approval.");
    this.transition(
      run.id,
      rev,
      "integrating",
      recheck
        ? "Rechecking retained commit."
        : "Revalidating approved source and target",
    );
    if (recheck)
      db.prepare(
        "UPDATE reviews SET checks='[]' WHERE run_id=? AND revision=?",
      ).run(run.id, rev);
    const work = recheck
      ? this.check(run, rev, String(row.branch), String(row.commit_id))
      : this.perform(run, rev);
    const job = work
      .catch((e) =>
        this.transition(
          run.id,
          rev,
          e instanceof ReviewError && e.message.startsWith("Merge conflict")
            ? "conflict"
            : "failed",
          e instanceof ReviewError
            ? e.message
            : "Local integration failed. Inspect the retained evidence.",
        ),
      )
      .finally(() => {
        this.jobs.delete(run.id);
      });
    this.jobs.set(run.id, job);
    return this.history(run.id);
  }
  private async perform(run: Execution, rev: string) {
    const s: ReviewSnapshot = await this.snapshot(run);
    if (s.revision !== rev || !s.eligible) {
      this.transition(
        run.id,
        rev,
        "stale",
        "Source files or target changed after approval.",
      );
      return;
    }
    const branch = "factory/integration-" + run.id + "-" + rev.slice(0, 12);
    const parent = join(this.repo, ".cache", "integrations");
    await mkdir(parent, { recursive: true });
    if (resolve(await realpath(parent)) !== resolve(parent))
      throw new ReviewError("Integration directory is linked.");
    const cwd = join(parent, branch.split("/")[1]);
    const commit = (tree: string, parents: string[], message: string) =>
      plumbing(this.repo, [
        "-c",
        "user.name=Living Factory",
        "-c",
        "user.email=factory@localhost",
        "commit-tree",
        tree,
        ...parents.flatMap((p) => ["-p", p]),
        "-m",
        message,
      ]).then((v) => v.trim());
    const source = await commit(
      s.tree,
      [run.followUp?.sourceCommit ?? s.base],
      "Reviewed change " + rev,
    );
    const merged = (
      await plumbing(this.repo, [
        "merge-tree",
        "--write-tree",
        s.target,
        source,
      ])
    ).trim();
    if (!/^[a-f0-9]{40,64}$/.test(merged))
      throw new ReviewError("Unexpected merge result.");
    const head = await commit(
      merged,
      [s.target, source],
      "Integrate reviewed run " + run.id,
    );
    const db = this.ledger.db;
    db.prepare(
      "UPDATE reviews SET branch=?,commit_id=? WHERE run_id=? AND revision=?",
    ).run(branch, head, run.id, rev);
    await plumbing(this.repo, ["worktree", "add", "-b", branch, cwd, head]);
    this.transition(
      run.id,
      rev,
      "integrating",
      "Isolated branch created. Running project checks.",
    );
    await this.check(run, rev, branch, head);
  }
  private async check(
    run: Execution,
    rev: string,
    branch: string,
    head: string,
  ) {
    if (
      !/^[a-f0-9]{40,64}$/.test(head) ||
      branch !== "factory/integration-" + run.id + "-" + rev.slice(0, 12) ||
      (
        await plumbing(this.repo, [
          "rev-parse",
          "--verify",
          "refs/heads/" + branch,
        ])
      ).trim() !== head
    )
      throw new ReviewError("The retained integration branch changed.");
    const cwd = join(this.repo, ".cache", "integrations", branch.split("/")[1]);
    if (resolve(await realpath(cwd)) !== resolve(cwd))
      throw new ReviewError("Integration worktree identity changed.");
    const db = this.ledger.db,
      checks: Check[] = [];
    this.transition(
      run.id,
      rev,
      "integrating",
      "Checking commit " + head.slice(0, 12) + " in " + cwd,
    );
    const ok = await this.verify(
      cwd,
      run,
      (check) => {
        checks.push(check);
        this.transition(
          run.id,
          rev,
          "integrating",
          check.name + " · " + check.detail,
        );
        db.prepare(
          "UPDATE reviews SET checks=? WHERE run_id=? AND revision=?",
        ).run(JSON.stringify(checks), run.id, rev);
      },
      head,
    );
    this.transition(
      run.id,
      rev,
      ok ? "verified" : "verification_failed",
      ok
        ? "All integrated checks passed."
        : "Verification failed. Integration branch retained.",
    );
  }
  async close() {
    await Promise.all(this.jobs.values());
  }
}
