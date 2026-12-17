import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { localResult, type CodexAppServerAdapter } from "@factory/contracts";
import { Ledger } from "../apps/api/src/ledger.ts";
import { LiveFactory } from "../apps/api/src/live.ts";
import { Exam } from "../apps/api/src/exam.ts";
import type { GitHubExam, Issue, Comment } from "../apps/api/src/github-exam.ts";
import { api } from "../apps/api/src/server.ts";
import { pollOnce, runnerTransport } from "../apps/api/src/local-runner.ts";
import { signedResult } from "../apps/api/src/local-result.ts";
import { stagingRefinement } from "../apps/api/src/staging-refinement.ts";
import { verifyIntegration } from "../apps/api/src/verification.ts";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, windowsHide: true, encoding: "utf8" }).trim();
const key = () => randomBytes(32).toString("hex");
const testFile = "examples/queue-board/local.test.mjs";
const source = "examples/queue-board/local.mjs";
const owner = { id: 9, type: "User" };

// Explicit opt-in. A verifier running the candidate's tests never starts nested Docker.
it.runIf(process.env.LF_DOCKER_FIXTURE === "1")("verifies and reconciles the exact offline revision through Done", async () => {
  const root = mkdtempSync(join(tmpdir(), "lf-e2e-"));
  const repo = join(root, "core"), laptop = join(root, "laptop"), remote = join(root, "mock-github.git");
  git(root, "clone", "--no-hardlinks", "--quiet", process.cwd(), repo);
  git(repo, "remote", "remove", "origin");
  git(repo, "switch", "-C", "trunk");
  git(root, "clone", "--no-hardlinks", "--quiet", repo, laptop);
  git(laptop, "remote", "remove", "origin");
  const base = git(repo, "rev-parse", "HEAD");
  git(root, "clone", "--bare", "--no-hardlinks", "--quiet", repo, remote);
  const issue: Issue = { id: 101, number: 1, title: "Queue fixture", body: "Count entries",
    user: owner, state: "open", labels: [{ name: "Ideas" }] };
  const comments: Comment[] = [];
  let head = "", prs = 0, pushes = 0, servePullDetail = false;
  type FixturePr = {
    number: number; state: "open" | "closed"; user: { id: number; type: string };
    head: { ref: string; sha: string; repo: { full_name: string } };
    base: { ref: string; repo: { full_name: string } };
    merged_at?: string; merged_by?: { id: number; type: string };
  };
  let pr: FixturePr | undefined;
  const gh = {
    repo: "owner/test", operator: 9, bot: 10, base: "trunk", remote,
    issue: async () => issue,
    comments: async () => comments,
    events: async () => [{ id: 72, event: "labeled", actor: owner,
      created_at: "2026-02-01", label: { name: "Approved" } }],
    comment: async (_n: number, tag: string, body: string) => {
      comments.push({ id: comments.length + 1, body: "<!-- lf:" + tag + " -->\n" + body,
        user: { id: 10 }, created_at: "2026-01-01", updated_at: "2026-01-01" });
    },
    pages: async (path: string) => {
      if (path === "/pulls?state=all&head=owner%3Aissue-1&base=trunk") return pr ? [pr] : [];
      if (path === "/pulls/2/reviews") return [];
      throw Error("Unexpected paginated request " + path);
    },
    git: async (cwd: string, args: string[]) => {
      expect(args[args[0] === "fetch" ? 2 : 1]).toBe(remote);
      const output = git(cwd, ...args);
      if (args[0] === "push") {
        pushes++;
        head = git(remote, "rev-parse", "refs/heads/issue-1");
      }
      return output;
    },
    request: async (path: string, method = "GET", data?: { labels?: string[]; body?: string }) => {
      if (path === "/pulls/2" && method === "GET") {
        if (!servePullDetail) throw Error("Mock GET /pulls/2 is missing");
        return pr;
      }
      if (path.endsWith("/labels")) issue.labels.push(...data!.labels!.map(name => ({ name })));
      else if (method === "DELETE")
        issue.labels = issue.labels.filter(l => l.name !== decodeURIComponent(path.split("/").at(-1)!));
      else if (path === "/pulls" && method === "POST") {
        expect(data!.body).not.toContain("Actions run");
        expect(data!.body).toContain("Independent verification at " + head);
        prs++;
        pr = { number: 2, state: "open", user: { id: 10, type: "Bot" },
          head: { ref: "issue-1", sha: head, repo: { full_name: "owner/test" } },
          base: { ref: "trunk", repo: { full_name: "owner/test" } } };
        return pr;
      } else throw Error("Unexpected request");
    },
  };
  const ledger = new Ledger(":memory:"), live = new LiveFactory(ledger, repo, undefined, undefined, false);
  const token = key(), internal = key();
  const app = api(ledger.demo(), 6500, { live, ledger }, key(), token, true);
  const exam = new Exam(ledger, live, gh as unknown as GitHubExam, async (cwd, run, record, commit, ref) =>
    verifyIntegration(cwd, run, check => { console.log(check); record(check); }, commit, ref));
  const lf = stagingRefinement(exam, 1, internal, true);
  const action = async (op: string, status = 200) => {
    const response = await lf.inject({ method: "POST", url: "/v1/issues/1/" + op,
      headers: { authorization: "Bearer " + internal }, payload: {} });
    expect(response.statusCode, response.body).toBe(status);
    return response.json();
  };
  try {
    const post = runnerTransport(await app.listen({ host: "127.0.0.1", port: 0 }), token);
    const { stamp, claimId } = await exam.action(1, "claim");
    await exam.action(1, "refined", { stamp, claimId, spec: {
      what: "Count entries", why: "Show queue length", constraints: "Only fixture files",
      acceptance: ["Returns two for two items"], paths: [source, testFile], testFile, questions: [],
    } });
    issue.labels = [{ name: "Approved" }];
    await action("dispatch");
    const run = live.state.tasks[0].execution!.runs[0];
    const agent: CodexAppServerAdapter = {
      mode: "live",
      async run(task, cwd, _sink, _signal, update) {
        expect(task.execution!.instructions).toContain("Count entries");
        expect(cwd).toBe(join(laptop, ".cache", "worktrees", run.id));
        expect(git(cwd, "rev-parse", "HEAD")).toBe(base);
        writeFileSync(join(cwd, source), "export const count = items => items.length;\n");
        writeFileSync(join(cwd, testFile), "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { count } from './local.mjs';\ntest('count', () => assert.equal(count([1, 2]), 2));\n");
        const output = execFileSync(process.execPath, ["--test", "--test-reporter=tap", testFile],
          { cwd, windowsHide: true, encoding: "utf8" });
        expect(output).toMatch(/# pass 1/);
        update({ totalTokens: 322122, inputTokens: 318557, cachedInputTokens: 289445, outputTokens: 3565,
          examResult: { kind: "done", message: "Count implemented" },
          verification: { file: testFile, tests: 1, passed: 1, exitCode: 0 } });
      },
    };
    let deliveries = 0;
    const id = await pollOnce(async (op, body) => {
      if (op !== "result") return post(op, body);
      const { checksum, report, ...proof } = localResult.parse(body);
      if (report.kind !== "done") throw Error(report.message);
      if (++deliveries === 1) {
        for (const bad of [
          { ...proof, checksum, report: { ...report, message: "modified" } },
          signedResult(proof, { ...report, base: "0".repeat(40) }),
          signedResult(proof, { ...report, specHash: "0".repeat(64) }),
          signedResult(proof, { ...report, files: [{ path: "other.ts", content: "YQ==" }] }),
          signedResult(proof, { ...report, files: [{ path: source, content: "YQ==" }] }),
        ]) await expect(post(op, bad)).rejects.toThrow();
        expect(run.revisionId).toBeUndefined();
        await post(op, body);
        throw Error("Response lost after durable receipt");
      }
      return post(op, body);
    }, laptop, "execute", agent, 1500);
    expect(id).toBe(run.id);
    expect(deliveries).toBe(2);
    expect(run.remote).toBeUndefined();
    expect(run.status).toBe("completed");
    expect(run.local?.source).toBeTruthy();
    expect(git(repo, "rev-parse", run.local!.source! + "^")).toBe(base);
    expect(git(repo, "show", run.local!.source! + ":" + source)).toContain("items.length");
    expect(ledger.db.prepare("SELECT COUNT(*) AS n FROM revisions").get()?.n).toBe(1);
    await action("qa");
    expect(head).toBe("");
    const rejected = await verifyIntegration(repo,
      { ...run, verification: { ...run.verification!, tests: 2, passed: 2 } },
      () => {}, run.local!.source!, "refs/factory/revisions/" + run.revisionId);
    expect(rejected).toBe(false);
    expect(await action("result")).toEqual({ pending: true });
    await exam.close();
    expect(await action("result")).toEqual({ status: "verified" });
    expect(await action("qa")).toEqual({ pr: 2 });
    expect(head).toBe(run.local!.source);
    expect(git(remote, "rev-parse", "refs/heads/issue-1")).toBe(head);
    expect(prs).toBe(1);
    expect(pushes).toBe(1);
    expect(issue.labels.map(l => l.name)).toEqual(["Your QA"]);
    expect(await action("qa")).toEqual({ skip: true });

    if (!pr) throw Error("Mock PR was not created");
    pr.state = "closed";
    pr.merged_at = "2026-02-02T00:00:00Z";
    pr.merged_by = owner;
    await expect(exam.action(1, "qa")).rejects.toThrow("Mock GET /pulls/2 is missing");
    expect(await action("qa", 409)).toEqual({
      error: "Refinement deferred. Check issue state, input and service configuration.",
    });

    servePullDetail = true;
    pr.merged_by = { id: 99, type: "User" };
    await expect(exam.action(1, "qa")).rejects.toThrow("The operator must merge");
    pr.merged_by = owner;
    pr.head.sha = base;
    await expect(exam.action(1, "qa")).rejects.toThrow("does not match the verified issue branch");
    expect(issue.labels.map(l => l.name)).toEqual(["Your QA"]);
    pr.head.sha = head;
    git(remote, "update-ref", "refs/heads/trunk", head, base);
    expect(await action("qa")).toEqual({ done: true });
    expect(issue.labels.map(l => l.name)).toEqual(["Done"]);
    expect(await action("qa")).toEqual({ skip: true });
    expect(prs).toBe(1);
    expect(pushes).toBe(1);
    console.log("Verified local candidate through Done", head, run.revisionId);
  } finally {
    await exam.close();
    await lf.close();
    await app.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}, 900000);

it("stops a running adapter on cancellation, connection loss, expiry and budget", async () => {
  const root = mkdtempSync(join(tmpdir(), "lf-interrupt-"));
  git(root, "init", "-q");
  git(root, "-c", "user.name=Test", "-c", "user.email=test@localhost", "-c",
    "commit.gpgSign=false", "commit", "-qm", "base", "--allow-empty");
  const base = git(root, "rev-parse", "HEAD");
  const ledger = new Ledger(":memory:"), live = new LiveFactory(ledger, root, undefined, undefined, false);
  const token = key();
  const app = api(ledger.demo(), 6500, { live, ledger }, key(), token, true);
  try {
    const post = runnerTransport(await app.listen({ host: "127.0.0.1", port: 0 }), token);
    for (const mode of ["question", "stuck", "error", "scope", "budget", "invalid", "cancel", "disconnect", "expire"]) {
      const task = await live.create({ title: "Test", instructions: "Only queue", testFile: "queue.test.mjs" },
        { id: "LIVE-" + randomUUID(), base,
          exam: { issueId: "101", number: 1, approvalId: "72", paths: ["queue.test.mjs"] } });
      const run = task.execution!.runs[0];
      live.approve(task.id, run.id, undefined, "a".repeat(64));
      let entered = false, stopped = false;
      const agent: CodexAppServerAdapter = {
        mode: "live",
        async run(_task, cwd, _sink, signal, update) {
          entered = true;
          update({ totalTokens: 42, inputTokens: 40, outputTokens: 2, cachedInputTokens: 0 });
          if (mode === "question" || mode === "stuck") {
            update({ examResult: { kind: mode, message: "Need feedback" } });
            throw Error("Agent stopped");
          }
          if (mode === "error") throw Error("Do not return raw errors");
          if (mode === "scope") {
            writeFileSync(join(cwd, "forbidden.ts"), "export const x = 1;");
            update({ examResult: { kind: "done", message: "False success" },
              verification: { file: "queue.test.mjs", tests: 1, passed: 1, exitCode: 0 } });
            return;
          }
          if (mode === "budget") update({ totalTokens: run.tokenLimit! + 1,
            inputTokens: run.tokenLimit! - 1, outputTokens: 2, cachedInputTokens: 0 });
          if (mode === "invalid") update({ totalTokens: 43, inputTokens: 40, outputTokens: 3, cachedInputTokens: 41 });
          if (mode === "cancel") live.cancel(task.id);
          if (!signal.aborted)
            await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
          stopped = signal.aborted;
        },
      };
      await pollOnce(async (op, body) => {
        if (op === "heartbeat" && entered) {
          if (mode === "disconnect") throw Error("Connection lost");
          if (mode === "expire") run.local!.expires = Date.now() - 1;
        }
        return post(op, body);
      }, root, "execute", agent, 150);
      expect(entered).toBe(true);
      expect(run.revisionId).toBeUndefined();
      if (mode === "question" || mode === "stuck") {
        expect(run.examResult?.kind).toBe(mode);
        expect(run.totalTokens).toBe(42);
      } else if (mode === "scope" || mode === "error") {
        expect(run.examResult?.kind).toBe("stuck");
        expect(run.error).not.toContain("raw errors");
      } else {
        expect(stopped).toBe(true);
        if (mode === "disconnect") {
          expect(run.local?.receipt).toBeUndefined();
          run.local!.expires = Date.now() - 1;
          expect(live.occupied).toBe(false);
        }
        expect(run.status).toBe(["budget", "invalid"].includes(mode) ? "interrupted" : mode === "cancel" ? "cancelled" : "timed_out");
        if (mode === "invalid") {
          expect(run.local?.abortReason).toBe("invalid_usage");
          expect(run.totalTokens).toBe(42);
        }
      }
    }
  } finally {
    await app.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}, 120000);
