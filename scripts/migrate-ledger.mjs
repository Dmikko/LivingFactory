import { DatabaseSync } from "node:sqlite";
import pg from "../ops/cloud/runtime/postgres.mjs";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const tables = {
  snapshots: "mode",
  events: "mode,sequence",
  reviews: "rowid",
  review_audit: "id",
  revisions: "rowid",
  goals: "rowid",
  exam_cases: "issue_id",
};
const digest = (rows) =>
  createHash("sha256").update(JSON.stringify(rows)).digest("hex");
export async function migrateLedger(source, url) {
  const db = new DatabaseSync(source, { readOnly: true }),
    client = new pg.Client({
      connectionString: url,
      connectionTimeoutMillis: 5000,
    });
  let connected = false;
  try {
    db.exec("BEGIN");
    if (
      db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok" ||
      db.prepare("PRAGMA foreign_key_check").all().length
    )
      throw Error("SQLite integrity failure.");
    const version = db.prepare("PRAGMA user_version").get().user_version;
    if (version !== 4 && version !== 5)
      throw Error("Expected a milestone 5 or 5.5 database.");
    await client.connect();
    connected = true;
    await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
    const lock = await client.query(
      "SELECT current_database() AS db, pg_try_advisory_xact_lock(155,55) AS available,(SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS admin",
    );
    if (
      !/^living_factory(?:_[a-z0-9]+)?$/.test(lock.rows[0].db) ||
      !lock.rows[0].available ||
      lock.rows[0].admin
    )
      throw Error("Dedicated, idle non-superuser database required.");
    if (
      (await client.query("SELECT version FROM factory_schema")).rows[0]
        ?.version !== 5
    )
      throw Error("Install schema 5 first.");
    const evidence = {};
    for (const [table, order] of Object.entries(tables)) {
      if ((await client.query("SELECT 1 FROM " + table + " LIMIT 1")).rowCount)
        throw Error("Target must be empty: " + table);
      if (table === "exam_cases" && version === 4) continue;
      const cols = db
        .prepare("PRAGMA table_info(" + table + ")")
        .all()
        .map((c) => c.name);
      if (order === "rowid") cols.unshift("rowid");
      const names = cols.map((c) => '"' + c + '"').join(",");
      const rows = db
        .prepare("SELECT " + names + " FROM " + table + " ORDER BY " + order)
        .all()
        .map((r) => cols.map((c) => r[c]));
      for (const row of rows)
        await client.query(
          "INSERT INTO " +
            table +
            "(" +
            names +
            ") VALUES(" +
            cols.map((_, i) => "$" + (i + 1)).join(",") +
            ")",
          row,
        );
      const readback = (
        await client.query({
          text: "SELECT " + names + " FROM " + table + " ORDER BY " + order,
          rowMode: "array",
        })
      ).rows.map((row) =>
        row.map((v, i) => (cols[i] === "rowid" ? Number(v) : v)),
      );
      const hash = digest(rows);
      if (digest(readback) !== hash)
        throw Error("Integrity mismatch: " + table);
      evidence[table] = { rows: rows.length, sha256: hash };
      const seq =
        order === "rowid" ? "rowid" : table === "review_audit" ? "id" : null;
      if (seq && rows.length)
        await client.query(
          "SELECT setval(pg_get_serial_sequence($1,$2),(SELECT max(" +
            seq +
            ") FROM " +
            table +
            "))",
          [table, seq],
        );
    }
    await client.query("COMMIT");
    return evidence;
  } catch (e) {
    if (connected) await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.close();
    await client.end().catch(() => {});
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const url =
      process.env.FACTORY_DATABASE_URL ??
      readFileSync(process.env.FACTORY_DATABASE_URL_FILE, "utf8").trim();
    console.log(
      JSON.stringify(await migrateLedger(process.argv[2], url), null, 2),
    );
  } catch (e) {
    console.error("Migration stopped:", e.code ?? e.message);
    process.exitCode = 1;
  }
}
