import pg from "../../../ops/cloud/runtime/postgres.mjs";
import { workerData } from "node:worker_threads";
const { port, url } = workerData;
const client = new pg.Client({
  connectionString: url,
  connectionTimeoutMillis: 4000,
  statement_timeout: 7000,
  application_name: "living-factory-core",
});
let failure;
try {
  await client.connect();
  const r = await client.query(
    "SELECT pg_try_advisory_lock(155,55) AS locked, current_database() AS db, (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS superuser",
  );
  if (
    !r.rows[0].locked ||
    r.rows[0].superuser ||
    !/^living_factory(?:_[a-z0-9]+)?$/.test(r.rows[0].db)
  )
    throw Error("database-policy");
  const version = await client.query("SELECT version FROM factory_schema");
  if (version.rows[0]?.version !== 5) throw Error("schema-version");
} catch (e) {
  failure = e.code ?? "database-policy";
}
client.on("error", () => {
  failure = "connection-lost";
});
port.on("message", async ({ sql, params, flag }) => {
  try {
    if (failure) throw Object.assign(Error(), { code: failure });
    let i = 0;
    const q = sql
      .replace(/\?/g, () => "$" + ++i)
      .replace("BEGIN IMMEDIATE", "BEGIN");
    const r = await client.query(q, params);
    port.postMessage({ ok: true, rows: r.rows ?? [] });
  } catch (e) {
    port.postMessage({ ok: false, code: e.code ?? "query" });
  } finally {
    Atomics.store(flag, 0, 1);
    Atomics.notify(flag, 0);
  }
});
