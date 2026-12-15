import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { FactoryEvent, FactoryState } from "@factory/contracts";
import { Factory } from "./factory.ts";

import type { Store } from "./postgres.ts";
export class Ledger {
  readonly db: Store;
  constructor(file: string | Store) {
    if (typeof file !== "string") {
      this.db = file;
      return;
    }
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    try {
      this.db.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE;");
      const version = this.db
        .prepare("PRAGMA user_version")
        .get()?.user_version;
      if (version === 0)
        this.db.exec(
          readFileSync(
            new URL("../migrations/001-factory.sql", import.meta.url),
            "utf8",
          ),
        );
      if (version === 0 || version === 1)
        this.db.exec(
          readFileSync(
            new URL("../migrations/002-review.sql", import.meta.url),
            "utf8",
          ),
        );
      if (version === 0 || version === 1 || version === 2)
        this.db.exec(
          readFileSync(
            new URL("../migrations/003-revisions.sql", import.meta.url),
            "utf8",
          ),
        );
      if (Number(version) >= 0 && Number(version) <= 3)
        this.db.exec(
          readFileSync(
            new URL("../migrations/004-goals.sql", import.meta.url),
            "utf8",
          ),
        );
      if (Number(version) >= 0 && Number(version) <= 4)
        this.db.exec(
          readFileSync(
            new URL("../migrations/005-exam.sql", import.meta.url),
            "utf8",
          ),
        );
      else if (version !== 5)
        throw new Error("Unsupported factory database version");
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  load(mode: FactoryState["mode"]): FactoryState | undefined {
    const row = this.db
      .prepare("SELECT projection FROM snapshots WHERE mode=?")
      .get(mode);
    return row ? JSON.parse(String(row.projection)) : undefined;
  }
  history(
    mode: FactoryState["mode"],
    taskId: string,
    before = Number.MAX_SAFE_INTEGER,
  ) {
    return this.db
      .prepare(
        "SELECT envelope FROM events WHERE mode=? AND task_id=? AND sequence<CAST(? AS BIGINT) ORDER BY sequence DESC LIMIT 256",
      )
      .all(mode, taskId, before)
      .map((r) => JSON.parse(String(r.envelope)) as FactoryEvent);
  }
  save(state: FactoryState, feedbackRevision?: string) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (feedbackRevision) {
        const row = this.db
          .prepare("SELECT run_id,snapshot FROM revisions WHERE revision=?")
          .get(feedbackRevision);
        if (!row) throw Error("Parent revision is missing.");
        const s = JSON.parse(
          String(row.snapshot),
        ) as import("@factory/contracts").ReviewSnapshot;
        this.db
          .prepare(
            "INSERT INTO reviews(run_id,revision,status,base,target,tree) VALUES(?,?,'changes_requested',?,?,?) ON CONFLICT DO NOTHING",
          )
          .run(String(row.run_id), s.revision, s.base, s.target, s.tree);
        this.db
          .prepare(
            "UPDATE reviews SET status='changes_requested' WHERE run_id=? AND revision=? AND commit_id IS NULL",
          )
          .run(String(row.run_id), s.revision);
        this.db
          .prepare(
            "INSERT INTO review_audit(run_id,revision,status,occurred,detail) VALUES(?,?, 'changes_requested',?,?)",
          )
          .run(
            String(row.run_id),
            s.revision,
            new Date().toISOString(),
            "Feedback recorded and follow-up start approval requested.",
          );
      }
      const last = Number(
        this.db
          .prepare("SELECT MAX(sequence) AS seq FROM events WHERE mode=?")
          .get(state.mode)?.seq ?? 0,
      );
      const insert = this.db.prepare("INSERT INTO events VALUES(?,?,?,?,?)");
      for (const e of state.events)
        if (e.sequence > last)
          insert.run(
            state.mode,
            e.sequence,
            e.taskId,
            e.runId,
            JSON.stringify(e),
          );
      this.db
        .prepare(
          "INSERT INTO snapshots(mode,projection) VALUES(?,?) ON CONFLICT(mode) DO UPDATE SET projection=excluded.projection",
        )
        .run(state.mode, JSON.stringify(state));
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  demo() {
    const existing = this.load("demo");
    const f = new Factory(!existing);
    if (existing) f.restore(existing);
    else this.save(f.state);
    f.listeners.add(() => this.save(f.state));
    return f;
  }
}
