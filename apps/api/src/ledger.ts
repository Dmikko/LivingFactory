import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { FactoryEvent, FactoryState } from "@factory/contracts";
import { Factory } from "./factory.ts";

export class Ledger {
  readonly db: DatabaseSync;
  constructor(file: string) {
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
      else if (version !== 2)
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
        "SELECT envelope FROM events WHERE mode=? AND task_id=? AND sequence<? ORDER BY sequence DESC LIMIT 256",
      )
      .all(mode, taskId, before)
      .map((r) => JSON.parse(String(r.envelope)) as FactoryEvent);
  }
  save(state: FactoryState) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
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
        .prepare("INSERT OR REPLACE INTO snapshots VALUES(?,?)")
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
