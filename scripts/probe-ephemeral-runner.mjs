// Exercise the trusted host, App Server and offline verifier without a model turn.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "factory-runner-probe-"));
const tree = join(root, "tree");
const bundle = join(root, "proof.bundle");
const marker = "runner-proof/probe";
const run = (bin, args, cwd = process.cwd()) =>
  execFileSync(bin, args, { cwd, encoding: "utf8", windowsHide: true }).trim();
const git = (args, cwd) => run("git", ["-c", "core.hooksPath=/dev/null", ...args], cwd);
const isolation = [
  "run", "--rm", "--pull=never", "--init", "--network", "none",
  "--user", "1000:1000", "--read-only", "--cap-drop", "ALL",
  "--security-opt", "no-new-privileges", "--tmpfs", "/tmp:rw,size=96m,mode=1777",
];
let added = false;
try {
  const base = git(["rev-parse", "HEAD"]);
  git(["worktree", "add", "--detach", tree, base]);
  added = true;
  const workspace = join(tree, "runner-proof");
  mkdirSync(workspace);
  chmodSync(workspace, 0o777); // Only this new directory is shared with UID 1000.
  console.log(run("docker", [
    ...isolation, "--memory", "1200m", "--cpus", "1", "--pids-limit", "192",
    "--mount", "type=bind,source=" + workspace + ",target=/work",
    "--tmpfs", "/home/node/.codex:rw,size=96m,uid=1000,gid=1000",
    "-w", "/work", "-e", "LF_MODEL_TRANSPORT=local-only", "--entrypoint", "node",
    "living-factory-agent:5.5", "/opt/factory/ops/cloud/probe-agent.mjs",
  ]));
  assert.equal(git(["status", "--porcelain", "-uall"], tree), "?? " + marker);
  assert.equal(readFileSync(join(tree, marker), "utf8"), "ok");
  git(["add", "--", marker], tree);
  git(["-c", "user.name=Factory Probe", "-c", "user.email=probe@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "-m", "Record offline App Server probe"], tree);
  const revision = git(["rev-parse", "HEAD"], tree);
  git(["bundle", "create", bundle, "HEAD"], tree);
  chmodSync(bundle, 0o644);
  console.log(run("docker", [
    ...isolation, "--memory", "4g", "--cpus", "2", "--pids-limit", "256",
    "--tmpfs", "/work:rw,size=2g,uid=1000,gid=1000",
    "--mount", "type=bind,source=" + bundle + ",target=/source.bundle,readonly",
    "--entrypoint", "sh", "living-factory-verifier:m3", "-ec",
    'node /opt/factory/prepare-verification.mjs "$1" && cd /work/tree && ' +
      'test "$(git rev-parse HEAD)" = "$1" && test "$(cat runner-proof/probe)" = ok && ' +
      "node --test examples/queue-board/queue.test.mjs", "verify", revision,
  ]));
  console.log(JSON.stringify({ base, verifiedRevision: revision, marker }));
} finally {
  if (added) git(["worktree", "remove", "--force", tree]);
  rmSync(root, { recursive: true, force: true });
}
