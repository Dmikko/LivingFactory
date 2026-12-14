// Linux Docker regression. Uses the hosted runner's startup path without a model turn.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { examApproval, examModel } from "../apps/api/src/actions-exam.ts";

assert.equal(process.platform, "linux");
const root = mkdtempSync(join(tmpdir(), "factory-exam-startup-probe-"));
try {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git("init", "--quiet");
  git("-c", "user.name=Factory Probe", "-c", "user.email=probe@example.invalid",
    "-c", "commit.gpgSign=false", "commit", "--quiet", "--allow-empty", "-m", "Startup fixture");
  const base = git("rev-parse", "HEAD");
  const run = randomUUID();
  const expiry = Math.floor(Date.now() / 1000) + 60;
  const testFile = "examples/queue-board/queue.test.mjs";
  const job = {
    issueId: "1", number: 2, approvalId: "1", taskId: "LIVE-" + randomUUID(),
    title: "Offline hosted startup probe", instructions: "Initialize without starting a model turn.",
    paths: ["examples/queue-board/queue.mjs", testFile], testFile, model: examModel, tokens: 32000,
  };
  const env = {
    ...process.env, FACTORY_RUN: run, FACTORY_BASE: base, FACTORY_EXPIRY: String(expiry),
    FACTORY_EXAM: JSON.stringify(job), FACTORY_APPROVAL: examApproval(run, base, expiry * 1000, job),
    GITHUB_RUN_ID: "1",
  };
  delete env.FACTORY_MODEL_KEY;
  const script = fileURLToPath(new URL("./run-actions-exam.mjs", import.meta.url));
  execFileSync(process.execPath, [script, "startup-smoke", join(root, "state"), ...process.argv.slice(2, 3)],
    { cwd: root, env, stdio: "inherit", timeout: 65000 });
  assert.equal(git("worktree", "list", "--porcelain").split("\n").filter(line => line.startsWith("worktree ")).length, 1);
  const prefix = run.replaceAll("-", "");
  const resources = (kind, args) => execFileSync("docker", [kind, ...args,
    "--filter", "name=" + prefix, "--format", "{{.ID}}"], { encoding: "utf8" }).trim();
  assert.equal(resources("ps", ["-a"]), "");
  assert.equal(resources("network", ["ls"]), "");
} finally {
  rmSync(root, { recursive: true, force: true });
}
