import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { LocalCodex } from "../apps/api/src/codex.ts";
import { relayReports } from "../ops/cloud/model-diagnostics.mjs";
import { examApproval, examFiles, examJob, examReceipt, examUsage, examWallSeconds } from "../apps/api/src/actions-exam.ts";

const isolation = [
  "--rm", "--pull=never", "--init", "--read-only", "--cap-drop", "ALL",
  "--security-opt", "no-new-privileges", "--pids-limit", "192",
  "--tmpfs", "/tmp:rw,size=192m,mode=1777",
];
const agentImage = "living-factory-agent:5.5";
const run = (binary, args, cwd) => execFileSync(binary, args, {
  cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  maxBuffer: 1024 * 1024, timeout: 90000,
});
const git = (cwd, ...args) =>
  run("git", ["--no-replace-objects", "--literal-pathspecs", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], cwd).trimEnd();
const docker = (...args) => run("docker", args).trim();
const sha = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

function examFailureCategory(error) {
  if (error?.code === "CODEX_PROCESS_EXIT") return "codex-process-exited";
  if (error?.code === "CODEX_PROTOCOL_ERROR") return "codex-protocol-error";
  if (error?.code === "CODEX_RPC_ERROR") return "codex-rpc-error";
  if (error?.code === "CODEX_TURN_FAILED") return "codex-turn-failed";
  if (error?.code === "ETIMEDOUT" || error?.name === "TimeoutError") return "timeout";
  if (error?.code === "ENOENT") return "missing-resource";
  if (error?.code === "EACCES" || error?.code === "EPERM") return "permission-denied";
  if (Number.isInteger(error?.status)) return "command-failed";
  if (error?.name === "ZodError" || error?.name === "AssertionError" ||
      error?.name === "SyntaxError") return "validation-failed";
  return "operation-failed";
}

export function onExamTermination(cleanup) {
  const handlers = Object.entries({ SIGTERM: 143, SIGINT: 130, SIGHUP: 129 }).map(([signal, code]) => {
    const handler = () => {
      try { cleanup(); }
      finally { process.exit(code); }
    };
    process.once(signal, handler);
    return [signal, handler];
  });
  return () => { for (const [signal, handler] of handlers) process.off(signal, handler); };
}

export async function sealExamCandidate(tree, base, paths) {
  const entries = git(tree, "status", "--porcelain=v1", "--untracked-files=all", "--ignored=matching", "-z").split("\0");
  assert.equal(entries.pop(), "");
  const changed = entries.map((entry) => {
    const path = entry.slice(3);
    if (!/^( M|\?\?) /.test(entry) || !paths.includes(path) ||
        !lstatSync(join(tree, path)).isFile() || realpathSync(join(tree, path)) !== join(tree, path))
      throw Error("Candidate changed or created a file outside the approved regular-file scope.");
    return path;
  });
  assert.ok(changed.length > 0, "Candidate produced no approved changes.");
  git(tree, "add", "--", ...changed);
  git(tree, "-c", "user.name=Living Factory", "-c", "user.email=factory@example.invalid",
    "-c", "commit.gpgSign=false", "commit", "--no-verify", "-m", "Exam candidate");
  const revision = git(tree, "rev-parse", "HEAD");
  assert.equal(git(tree, "rev-list", "--parents", "-n", "1", revision), revision + " " + base);
  await examFiles(tree, base, revision, paths);
  return revision;
}

async function generate(job, envelope, state, providerKey, setPhase, startupOnly, image = agentImage) {
  setPhase("relay-credential");
  assert.ok(providerKey, "The protected exam environment credential is missing.");
  const root = mkdtempSync(join(tmpdir(), "factory-exam-"));
  const tree = join(root, "tree");
  const credential = join(root, "relay-key");
  const suffix = envelope.runId.replaceAll("-", "");
  const network = "lf-exam-net-" + suffix;
  const relayNetwork = startupOnly ? network + "-offline" : "bridge";
  const relay = "lf-exam-relay-" + suffix;
  const agent = "lf-exam-agent-" + suffix;
  const user = process.getuid() + ":" + process.getgid();
  let added = false, cleaned = false, relayStarted = false;
  const collectRelay = () => {
    if (!relayStarted) return [];
    try {
      return relayReports(execFileSync("docker", ["logs", relay], {
        encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 1200, maxBuffer: 64 * 1024,
      }));
    } catch { return []; }
  };
  const reportFailure = () => {
    for (const { source, phase, code, httpStatus, providerCode } of collectRelay()) {
      if (code !== "ok") console.error(JSON.stringify({ source, phase, code, httpStatus, providerCode }));
    }
  };
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    const resources = [["rm", "-f", relay], ["rm", "-f", agent], ["network", "rm", network]];
    if (startupOnly) resources.push(["network", "rm", relayNetwork]);
    for (const args of resources) {
      try { execFileSync("docker", args, { stdio: "ignore", timeout: 1200 }); }
      catch { /* The individual container deadlines remain in force. */ }
    }
    try { if (added) git(".", "worktree", "remove", "--force", tree); }
    finally { rmSync(root, { recursive: true, force: true }); }
  };
  const removeTerminationHandlers = onExamTermination(() => {
    reportFailure();
    cleanup();
  });
  try {
    setPhase("worktree");
    assert.equal(git(".", "rev-parse", "HEAD"), envelope.base);
    git(".", "worktree", "add", "--detach", tree, envelope.base);
    added = true;
    setPhase("relay-credential");
    writeFileSync(credential, providerKey, { mode: 0o400, flag: "wx" });
    setPhase("docker-network");
    docker("network", "create", "--internal", network);
    if (startupOnly) docker("network", "create", "--internal", relayNetwork);
    setPhase("relay-start");
    docker("run", ...isolation, "-d", "--name", relay, "--user", user, "--network", relayNetwork,
      "--memory", "256m", "--cpus", "0.5",
      "--mount", "type=bind,source=" + credential + ",target=/run/secrets/openai_key,readonly",
      "-e", "FACTORY_EXAM_TOKENS=" + job.tokens,
      "-e", "FACTORY_EXAM_DEADLINE=" + envelope.deadline, "--entrypoint", "node",
      image, "/opt/factory/ops/cloud/model-egress.mjs");
    relayStarted = true;
    setPhase("relay-attach");
    docker("network", "connect", "--alias", "model-egress", network, relay);
    setPhase("agent-start");
    docker("run", ...isolation, "-d", "--name", agent, "--user", user, "--network", network,
      "--memory", "1200m", "--cpus", "1", "--workdir", tree,
      "--tmpfs", "/home/node/.codex:rw,size=96m,mode=0700,uid=" + process.getuid() + ",gid=" + process.getgid(),
      "--mount", "type=bind,source=" + tree + ",target=" + tree,
      "--mount", "type=bind,source=" + join(tree, ".git") + ",target=" + join(tree, ".git") + ",readonly",
      "-e", "HOME=/tmp", "-e", "CODEX_HOME=/home/node/.codex", "-e", "LF_MODEL_TRANSPORT=local-only",
      "-e", "FACTORY_EXAM_DEADLINE=" + envelope.deadline,
      "--entrypoint", "node", image, "-e",
      "setTimeout(() => process.exit(0), Math.max(0, Number(process.env.FACTORY_EXAM_DEADLINE) - Date.now()))");
    setPhase("relay-readiness");
    docker("exec", agent, "node", "-e", `
      for (let i=0;i<20;i++) {
        try {
          if ((await fetch("http://model-egress:8084/", {signal:AbortSignal.timeout(500)})).status===403) process.exit(0);
        } catch {}
        await new Promise(resolve=>setTimeout(resolve,200));
      }
      process.exit(1);
    `);
    process.env.FACTORY_EXAM_CONTAINER = agent;
    const codex = new LocalCodex({
      model: job.model,
      binary: fileURLToPath(new URL("../ops/cloud/run-actions-codex.sh", import.meta.url)),
      onPhase: setPhase,
    });
    const task = {
      id: job.taskId,
      title: job.title,
      exam: { issueId: job.issueId, number: job.number, approvalId: job.approvalId },
      execution: {
        instructions: job.instructions,
        testFile: job.testFile,
        runs: [{ id: envelope.runId, base: envelope.base }],
      },
    };
    const controller = new globalThis.AbortController();
    const deadline = globalThis.AbortSignal.timeout(Math.max(1, envelope.deadline - Date.now()));
    if (startupOnly) {
      await codex.probeHostedStartup(task, tree, deadline);
      console.log("Hosted App Server startup and isolated relay verified without a model turn.");
      return;
    }
    await codex.run(task, tree, { emit() {} }, globalThis.AbortSignal.any([controller.signal, deadline]), (update) => {
      if (typeof update.totalTokens === "number" && update.totalTokens > job.tokens) controller.abort("budget");
    });
    setPhase("relay-usage");
    docker("rm", "-f", agent);
    const summary = collectRelay().at(-1);
    assert.ok(summary && !summary.blocked && (summary.code === "ok" || summary.code === "response-incomplete"),
      "Hosted provider usage was unavailable or invalid.");
    const usage = examUsage.parse({ input: summary.input, output: summary.output, requests: summary.requests });
    assert.ok(usage.input + usage.output <= job.tokens, "Hosted token budget exceeded.");
    docker("rm", "-f", relay);
    relayStarted = false;
    setPhase("candidate-seal");
    const revision = await sealExamCandidate(tree, envelope.base, job.paths);
    git(tree, "bundle", "create", join(state, "source.bundle"), "HEAD");
    chmodSync(join(state, "source.bundle"), 0o644);
    git(tree, "bundle", "create", join(state, "revision.bundle"), envelope.base + "..HEAD");
    writeFileSync(join(state, "candidate.json"), JSON.stringify({ ...envelope, revision, usage }), { flag: "wx", mode: 0o600 });
  } catch (error) {
    reportFailure();
    throw error;
  } finally {
    try { cleanup(); }
    finally { removeTerminationHandlers(); }
  }
}

async function verify(job, envelope, state, receiptDir, setPhase) {
  setPhase("candidate-envelope");
  const candidate = JSON.parse(readFileSync(join(state, "candidate.json"), "utf8"));
  for (const [key, value] of Object.entries(envelope)) assert.equal(candidate[key], value);
  assert.match(candidate.revision, /^[a-f0-9]{40}$/);
  const bundle = join(state, "source.bundle");
  setPhase("independent-verification");
  const result = run("docker", [
    "run", ...isolation, "--network", "none", "--user", "1000:1000",
    "--memory", "4g", "--cpus", "2", "--tmpfs", "/work:rw,exec,size=2g,mode=1777",
    "--mount", "type=bind,source=" + bundle + ",target=/source.bundle,readonly",
    "--entrypoint", "sh", "living-factory-verifier:m3", "-ec",
    'node /opt/factory/prepare-verification.mjs "$1" && cd /work/tree && node /opt/factory/verify-actions-exam.mjs "$2"',
    "verify", candidate.revision, job.testFile,
  ]);
  const checks = JSON.parse(result.trim());
  setPhase("verified-receipt");
  const artifact = join(state, "revision.bundle");
  const receipt = examReceipt.parse({
    runId: envelope.runId, approval: envelope.approval, githubRunId: envelope.githubRunId,
    base: envelope.base, revision: candidate.revision, sha256: sha(artifact),
    model: job.model, usage: candidate.usage, testFile: job.testFile, tests: checks.tests, passed: checks.passed,
  });
  mkdirSync(receiptDir, { mode: 0o700 });
  copyFileSync(artifact, join(receiptDir, "revision.bundle"));
  writeFileSync(join(receiptDir, "receipt.json"), JSON.stringify(receipt), { flag: "wx", mode: 0o600 });
}

async function main(setPhase) {
  const key = process.env.FACTORY_MODEL_KEY;
  delete process.env.FACTORY_MODEL_KEY;
  const job = examJob.parse(JSON.parse(process.env.FACTORY_EXAM));
  const envelope = {
    runId: process.env.FACTORY_RUN,
    approval: process.env.FACTORY_APPROVAL,
    base: process.env.FACTORY_BASE,
    deadline: Number(process.env.FACTORY_EXPIRY) * 1000,
    githubRunId: Number(process.env.GITHUB_RUN_ID),
  };
  assert.match(envelope.runId, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  assert.match(envelope.base, /^[a-f0-9]{40}$/);
  assert.equal(examApproval(envelope.runId, envelope.base, envelope.deadline, job), envelope.approval);
  assert.ok(Number.isSafeInteger(envelope.githubRunId) && envelope.githubRunId > 0);
  assert.ok(envelope.deadline > Date.now() && envelope.deadline <= Date.now() + examWallSeconds * 1000);
  const [mode, state, receiptDir] = process.argv.slice(2);
  if (mode === "generate" || mode === "startup-smoke") {
    setPhase("runner-state-directory");
    mkdirSync(state, { mode: 0o700 });
    const startupOnly = mode === "startup-smoke";
    await generate(job, envelope, state, startupOnly ? "offline-dummy-credential" : key,
      setPhase, startupOnly, startupOnly ? receiptDir : undefined);
  } else if (mode === "verify") await verify(job, envelope, state, receiptDir, setPhase);
  else throw Error("Unsupported exam workflow step.");
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  let phase = "approved-envelope";
  try { await main(value => { phase = value; }); }
  catch (error) {
    const category = examFailureCategory(error);
    const codexDiagnostic = category === "codex-rpc-error" || category === "codex-turn-failed";
    const code = codexDiagnostic ? error.diagnosticCode : undefined;
    const status = codexDiagnostic ? error.httpStatus : undefined;
    console.error(`Hosted exam failed (phase=${phase}, category=${category}` +
      (code !== undefined ? `, code=${code}` : "") +
      (status !== undefined ? `, httpStatus=${status}` : "") + ").");
    process.exitCode = 1;
  }
}
