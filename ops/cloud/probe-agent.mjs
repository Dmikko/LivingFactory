// Run inside the restricted agent image. This starts Codex and a local command without a model turn.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
const child = spawn(
  "/bin/sh",
  [
    "/opt/factory/ops/cloud/agent-entrypoint.sh",
    "app-server",
    "--listen",
    "stdio://",
  ],
  { stdio: ["pipe", "pipe", "inherit"] },
);
const pending = new Map();
let id = 0;
const send = (v) => child.stdin.write(JSON.stringify(v) + "\n");
createInterface({ input: child.stdout }).on("line", (line) => {
  const v = JSON.parse(line);
  pending.get(v.id)?.(v);
  pending.delete(v.id);
});
const call = (method, params) =>
  new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, (v) =>
      v.error ? reject(Error(v.error.message)) : resolve(v.result),
    );
    send({ id: i, method, params });
  });
const timer = globalThis.setTimeout(() => {
  console.error("App Server probe timed out.");
  child.kill();
  process.exitCode = 1;
}, 20000);
try {
  await call("initialize", {
    clientInfo: { name: "factory_probe", version: "1" },
    capabilities: { experimentalApi: false },
  });
  send({ method: "initialized" });
  const account = await call("account/read", { refreshToken: false });
  assert.equal(account.requiresOpenaiAuth, false);
  const thread = await call("thread/start", {
    cwd: "/work",
    sandbox: "workspace-write",
    approvalPolicy: "never",
    ephemeral: true,
  });
  assert.equal(thread.cwd, "/work");
  assert.equal(thread.approvalPolicy, "never");
  assert.equal(thread.sandbox.type, "workspaceWrite");
  const check = await call("command/exec", {
    cwd: "/work",
    command: [
      process.execPath,
      "-e",
      "const fs=require('node:fs');const p='/work/probe';fs.writeFileSync(p,'ok');if(process.getuid()!==1000||fs.existsSync('/var/run/docker.sock')||fs.existsSync('/run/secrets')||fs.existsSync('/home/node/.ssh')||process.env.OPENAI_API_KEY||fs.readFileSync('/proc/self/status','utf8').match(/CapEff:\\s*(\\w+)/)[1]!=='0000000000000000')process.exit(3);console.log(fs.readFileSync(p,'utf8'))",
    ],
    sandboxPolicy: { type: "externalSandbox", networkAccess: "restricted" },
    timeoutMs: 8000,
  });
  if (check.exitCode !== 0) console.error(check.stderr?.slice(0, 800));
  assert.equal(check.exitCode, 0);
  assert.match(check.stdout, /ok/);
  console.log(
    "Codex App Server ran a sandboxed command as uid 1000 with zero effective capabilities.",
  );
} finally {
  globalThis.clearTimeout(timer);
  child.kill();
}
