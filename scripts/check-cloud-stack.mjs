// Exercise the packaged gateway/core and a real PostgreSQL server without publishing a port.
import { execFileSync } from "node:child_process";
import { randomUUID, randomBytes } from "node:crypto";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  unlinkSync,
  rmdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const id = "lf-smoke-" + randomUUID(),
  db = id + "-pg",
  core = id + "-core",
  gateway = id + "-gateway";
const temp = mkdtempSync(join(tmpdir(), "lf-cloud-smoke-")),
  created = [];
const key = () => randomBytes(24).toString("hex");
const secrets = {
  core_token: key(),
  exam_token: key(),
  oauth_secret: key(),
  github_app_key: "inactive-fixture",
  database_url: "postgresql://factory@db/living_factory_smoke",
};
const secretNames = {
  core_token: "FACTORY_CORE_TOKEN",
  exam_token: "FACTORY_EXAM_TOKEN",
  oauth_secret: "GITHUB_CLIENT_SECRET",
  github_app_key: "GITHUB_PRIVATE_KEY",
  database_url: "FACTORY_DATABASE_URL",
};
const docker = (args, input) =>
  execFileSync("docker", args, {
    input,
    encoding: "utf8",
    windowsHide: true,
    timeout: 45000,
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
function mounts(names) {
  return names.flatMap((n) => [
    "--mount",
    "type=bind,src=" + join(temp, n) + ",dst=/run/secrets/" + n + ",readonly",
    "-e",
    secretNames[n] + "_FILE=/run/secrets/" + n,
  ]);
}
function start(name, alias, args) {
  docker([
    "run",
    "-d",
    "--name",
    name,
    "--network",
    id,
    "--network-alias",
    alias,
    ...args,
  ]);
  created.push(name);
}
const sleep = (ms) => new Promise((r) => globalThis.setTimeout(r, ms));
async function until(check) {
  let last;
  for (let i = 0; i < 35; i++) {
    try {
      return check();
    } catch (e) {
      last = e;
      await sleep(400);
    }
  }
  throw Error("Readiness check failed", { cause: last });
}
const restricted = [
  "--read-only",
  "--cap-drop",
  "ALL",
  "--security-opt",
  "no-new-privileges",
  "--pids-limit",
  "128",
  "--memory",
  "384m",
  "--cpus",
  "0.5",
  "--tmpfs",
  "/tmp",
];
const inspect = (code) =>
  docker(["exec", gateway, "node", "--input-type=module", "-e", code]);
const testApi = `import http from "node:http";import assert from "node:assert/strict";async function call(path){return new Promise((resolve,reject)=>http.get({host:"127.0.0.1",port:8080,path,headers:{Host:"api.example.test"}},r=>{r.resume();resolve(r.statusCode);}).on("error",reject));};assert.equal(await call("/readyz"),200);assert.equal(await call("/api/live/state"),401);assert.equal((await fetch("http://core:8081/api/state")).status,401);assert.equal((await fetch("http://core:8082/v1/candidates/intake")).status,403);`;
let network = false;
try {
  for (const [n, value] of Object.entries(secrets))
    writeFileSync(join(temp, n), value, { mode: 0o644 });
  docker(["network", "create", "--internal", id]);
  network = true;
  // Trust is scoped to this new, closed test network with ephemeral role data.
  start(db, "db", [
    "--memory",
    "512m",
    "-e",
    "POSTGRES_HOST_AUTH_METHOD=trust",
    "postgres:16",
  ]);
  const sql = (database, query, user = "postgres") =>
    docker(
      [
        "exec",
        "-i",
        db,
        "psql",
        "-X",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        user,
        "-d",
        database,
      ],
      query,
    );
  await until(() =>
    docker(["exec", db, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]),
  );
  sql(
    "postgres",
    "CREATE ROLE factory LOGIN;\nCREATE DATABASE living_factory_smoke OWNER factory;",
  );
  sql(
    "living_factory_smoke",
    readFileSync("ops/cloud/postgres.sql"),
    "factory",
  );
  start(core, "core", [
    ...restricted,
    ...mounts(["database_url", "core_token", "exam_token", "github_app_key"]),
    "-e",
    "FACTORY_REPO=/tmp/fixture",
    "-e",
    "FACTORY_CODEX_BIN=/opt/factory/ops/cloud/run-codex.sh",
    "-e",
    "GITHUB_REPOSITORY=fixture/factory",
    "-e",
    "GITHUB_REPO_ID=1",
    "-e",
    "EXAM_OPERATOR_ID=1",
    "-e",
    "GITHUB_BOT_ID=2",
    "-e",
    "GITHUB_APP_ID=1",
    "-e",
    "GITHUB_INSTALLATION_ID=1",
    "-e",
    "EXAM_BASE_BRANCH=trunk",
    "living-factory-core:staging-5.5",
  ]);
  start(gateway, "gateway", [
    ...restricted,
    ...mounts(["core_token", "oauth_secret"]),
    "-e",
    "FACTORY_CORE_URL=http://core:8081",
    "-e",
    "FACTORY_WEB_ORIGIN=https://example.test",
    "-e",
    "FACTORY_API_ORIGIN=https://api.example.test",
    "-e",
    "GITHUB_OPERATOR_IDS=1",
    "-e",
    "GITHUB_CLIENT_ID=fixture",
    "living-factory-gateway:staging-5.5",
  ]);
  await until(() => inspect(testApi));
  const auth =
    'import fs from "node:fs";const headers={authorization:"Bearer "+fs.readFileSync("/run/secrets/core_token","utf8"),"content-type":"application/json",origin:"http://localhost"};';
  const task = JSON.parse(
    inspect(
      auth +
        'const r=await fetch("http://core:8081/api/tasks",{method:"POST",headers,body:JSON.stringify({title:"Stack recovery fixture"})});if(r.status!==201)throw Error(String(r.status));console.log(await r.text());',
    ),
  );
  assert.ok(task.id);
  docker(["restart", core]);
  await until(() => inspect(testApi));
  const ids = JSON.parse(
    inspect(
      auth +
        'const r=await fetch("http://core:8081/api/state",{headers});console.log(JSON.stringify((await r.json()).tasks.map(t=>t.id)));',
    ),
  );
  assert.ok(ids.includes(task.id));
  console.log(
    "Packaged core and gateway passed readiness and authentication checks. The same Demo task survived core restart in PostgreSQL.",
  );
} finally {
  for (const name of created.reverse()) docker(["rm", "-fv", name]);
  if (network) docker(["network", "rm", id]);
  for (const n of Object.keys(secrets)) unlinkSync(join(temp, n));
  rmdirSync(temp);
}
