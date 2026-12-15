import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Ledger } from "../apps/api/src/ledger.ts";
import { PostgresStore } from "../apps/api/src/postgres.ts";
import { migrateLedger } from "./migrate-ledger.mjs";

// All PostgreSQL writes go to a fresh disposable container owned by this process.
const name = "lf-pg-test-" + randomUUID(),
  password = randomBytes(24).toString("hex");
const docker = (args, input) =>
  execFileSync("docker", args, {
    input,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    timeout: 60000,
    env: { ...process.env, POSTGRES_PASSWORD: password },
  });
let running = false;
try {
  docker([
    "run",
    "--rm",
    "-d",
    "--name",
    name,
    "--memory",
    "512m",
    "--cpus",
    "1",
    "-e",
    "POSTGRES_PASSWORD",
    "-p",
    "127.0.0.1::5432",
    "postgres:16",
  ]);
  running = true;
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) {
    try {
      docker(["exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]);
      ready = true;
    } catch {
      await new Promise((r) => globalThis.setTimeout(r, 500));
    }
  }
  assert.ok(ready);
  const psql = (db, sql, user = "postgres") =>
    docker(
      [
        "exec",
        "-i",
        name,
        "psql",
        "-X",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        user,
        "-d",
        db,
      ],
      sql,
    );
  psql(
    "postgres",
    "CREATE ROLE factory LOGIN PASSWORD '" +
      password +
      "';\nCREATE DATABASE living_factory_test OWNER factory;\nCREATE DATABASE living_factory_restore OWNER factory;",
  );
  psql(
    "living_factory_test",
    readFileSync("ops/cloud/postgres.sql"),
    "factory",
  );
  const port = docker(["port", name, "5432/tcp"])
    .toString()
    .trim()
    .split(":")
    .at(-1);
  const url =
    "postgresql://factory:" +
    password +
    "@127.0.0.1:" +
    port +
    "/living_factory_test";
  const source =
    process.argv[2] ??
    join(mkdtempSync(join(tmpdir(), "lf-migration-")), "fixture.sqlite");
  if (!process.argv[2]) {
    const sqlite = new Ledger(source);
    const demo = sqlite.demo();
    demo.create("Recovery fixture");
    sqlite.db
      .prepare("INSERT INTO goals(id,projection) VALUES(?,?)")
      .run("fixture", "{}");
    sqlite.db
      .prepare("INSERT INTO exam_cases VALUES(?,?)")
      .run("101", '{"number":1}');
    sqlite.db
      .prepare(
        "INSERT INTO review_audit(run_id,revision,status,occurred,detail) VALUES(?,?,?,?,?)",
      )
      .run("run", "r", "approved", "2026-11-25", "fixture");
    sqlite.db
      .prepare(
        "INSERT INTO reviews(run_id,revision,status,base,target,tree) VALUES(?,?,?,?,?,?)",
      )
      .run("run", "r", "approved", "base", "target", "tree");
    const rev = sqlite.db.prepare(
      "INSERT INTO revisions(revision,task_id,run_id,parent,source_commit,snapshot,created) VALUES(?,?,?,?,?,?,?)",
    );
    rev.run("r", "t", "run", null, "first", "{}", "2026-11-25");
    rev.run("r2", "t", "run2", "r", "second", "{}", "2026-11-26");
    sqlite.db.close();
  }
  const receipt = await migrateLedger(source, url);
  await assert.rejects(migrateLedger(source, url), /empty/);
  const first = new Ledger(new PostgresStore(url));
  const original = first.load("demo");
  assert.ok(original);
  assert.throws(() => new PostgresStore(url));
  assert.ok(first.history("demo", original.tasks.at(-1).id).length);
  first.db.close();
  const archive = docker([
    "exec",
    name,
    "pg_dump",
    "-Fc",
    "-U",
    "factory",
    "living_factory_test",
  ]);
  docker(
    [
      "exec",
      "-i",
      name,
      "pg_restore",
      "--exit-on-error",
      "--single-transaction",
      "-U",
      "factory",
      "-d",
      "living_factory_restore",
    ],
    archive,
  );
  // Compare deterministic row data from every restored table independently.
  for (const table of Object.keys(receipt)) {
    const sql =
      "COPY (SELECT row_to_json(t)::text FROM " +
      table +
      ' t ORDER BY row_to_json(t)::text COLLATE "C") TO STDOUT';
    assert.deepEqual(
      psql("living_factory_test", sql, "factory"),
      psql("living_factory_restore", sql, "factory"),
    );
  }
  const restored = new Ledger(
    new PostgresStore(url.replace(/_test$/, "_restore")),
  );
  assert.deepEqual(restored.load("demo"), original);
  restored.demo().create("After restore");
  restored.db.close();
  console.log(
    JSON.stringify({
      source: process.argv[2] ? "read-only user snapshot" : "test fixture",
      tables: receipt,
      archiveBytes: archive.length,
      restore: "identical rows",
      writerLock: "enforced",
    }),
  );
} finally {
  if (running) docker(["stop", name]);
}
