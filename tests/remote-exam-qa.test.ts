import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { examApproval, examJob, examModel } from "../apps/api/src/actions-exam";
import { Exam, specification } from "../apps/api/src/exam";
import { GitHubExam, type Issue, type IssueEvent } from "../apps/api/src/github-exam";
import { Ledger } from "../apps/api/src/ledger";
import { LiveFactory } from "../apps/api/src/live";
import { renderTree, retainRevision } from "../apps/api/src/revision";
import { stagingRefinement } from "../apps/api/src/staging-refinement";

const source = "examples/queue-board/queue.mjs";
const testFile = "examples/queue-board/queue.test.mjs";
const spec = specification.parse({
  what: "Cap the queue count at 99+ tasks waiting from 100 onward.",
  why: "Keep large queue captions concise.",
  constraints: "Reuse queueText, preserving validation, localization and styling.",
  acceptance: ["99 stays 99 tasks waiting.", "100 renders 99+ tasks waiting.", "Invalid counts still throw RangeError."],
  paths: [source, testFile], testFile, questions: [],
});
const roots: string[] = [];
const ledgers: Ledger[] = [];
afterEach(() => {
  for (const ledger of ledgers.splice(0)) {
    if (ledger.db.isOpen) ledger.db.close();
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function fixture(outsideScope = false) {
  const root = mkdtempSync(join(tmpdir(), "factory-remote-qa-"));
  roots.push(root);
  const repo = join(root, "core"), remote = join(root, "mock-github.git");
  mkdirSync(repo);
  mkdirSync(remote);
  const git = (cwd: string, ...args: string[]) => execFileSync("git", [
    "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false",
    "-c", "core.hooksPath=" + (process.platform === "win32" ? "NUL" : "/dev/null"),
    ...args,
  ], { cwd, encoding: "utf8", windowsHide: true }).trim();
  git(repo, "init", "-qb", "exam");
  git(remote, "init", "--bare", "-q");
  mkdirSync(join(repo, "examples/queue-board"), { recursive: true });
  const original = readFileSync(source, "utf8");
  writeFileSync(join(repo, source), original);
  writeFileSync(join(repo, testFile), readFileSync(testFile));
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "approved base");
  const base = git(repo, "rev-parse", "HEAD");
  git(repo, "push", "--quiet", remote, "HEAD:refs/heads/exam");
  writeFileSync(join(repo, source), original.replace(
    '  if (count === 0)', '  if (count >= 100) return "99+ tasks waiting";\n  if (count === 0)',
  ));
  writeFileSync(join(repo, testFile), readFileSync(testFile, "utf8") +
    '\ntest("caps at 100", () => assert.equal(queueText(100), "99+ tasks waiting"));\n');
  if (outsideScope) writeFileSync(join(repo, "unapproved.mjs"), "export const unexpected = true;\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "verified queue candidate");
  const head = git(repo, "rev-parse", "HEAD");
  execFileSync(process.execPath, ["--test", testFile], { cwd: repo, windowsHide: true });
  const issue: Issue = { id: 700, number: 7, title: "Cap queue captions", body: "Cap at 100", state: "open",
    user: { id: 9, type: "User" }, labels: [{ name: "Building" }] };
  const approval: IssueEvent = { id: 123, event: "labeled", label: { name: "Approved" },
    actor: issue.user, created_at: "2026-01-01" };
  const openLedger = () => {
    const ledger = new Ledger(join(root, "qa.sqlite"));
    ledgers.push(ledger);
    return ledger;
  };
  const ledger = openLedger();
  const live = new LiveFactory(ledger, repo, undefined, undefined, false);
  const task = await live.create({ title: issue.title, instructions: spec.what, testFile }, {
    id: "LIVE-" + randomUUID(), base,
    exam: { issueId: String(issue.id), number: issue.number, approvalId: String(approval.id), paths: spec.paths },
  });
  const run = task.execution!.runs[0];
  const job = examJob.parse({ ...task.exam, taskId: task.id, title: task.title,
    instructions: spec.what, testFile, model: examModel, tokens: 32000 });
  const deadline = 100000;
  const tree = git(repo, "rev-parse", head + "^{tree}");
  const snapshot = await renderTree(repo, run.id, base, base, tree);
  expect(await retainRevision(ledger, repo, task.id, run, snapshot, head)).toBe(head);
  Object.assign(run, {
    decision: "approved", status: "completed", revisionId: snapshot.revision,
    files: snapshot.files.map(({ path }) => path),
    verification: { file: testFile, exitCode: 0, tests: 2, passed: 2 },
    examResult: { kind: "done", message: "Hosted verifier passed." },
  });
  run.remote = { exam: job, dispatchRequested: true, githubId: 456, workflowId: 3,
    workflowSha: "a".repeat(40), examReceiptSha256: "b".repeat(64), revision: head,
    runnerSeconds: 100, deadline, approval: examApproval(run.id, base, deadline, job) };
  const attempt = { taskId: task.id, runId: run.id, remote: true, status: "running",
    approval: String(approval.id), base, checks: [], spec };
  ledger.db.prepare("INSERT INTO exam_cases(issue_id,projection) VALUES(?,?)")
    .run(String(issue.id), JSON.stringify({ id: String(issue.id), number: issue.number, attempts: [attempt] }));
  ledger.save(live.state);
  const name = "fixture/queue-board";
  const pr = {
    number: 17, state: "open", merged_at: null as string | null, merged_by: null as Issue["user"] | null,
    user: { id: 10, type: "Bot" }, head: { sha: head, ref: "issue-7", repo: { full_name: name } },
    base: { ref: "exam", repo: { full_name: name } },
  };
  let exists = false, visible = true, loseReply = false;
  const reviews: object[] = [];
  const github = {
    operator: 9, bot: 10, base: "exam", repo: name, remote,
    issue: async () => issue,
    events: async () => [approval],
    pages: vi.fn(async (path: string) => path.endsWith("/reviews") ? reviews :
      exists && visible ? [{ ...pr, merged_at: null, merged_by: null }] : []),
    comment: vi.fn(),
    git: vi.fn(async (_cwd: string, args: string[]) => {
      const result = git(repo, ...args);
      if (exists && args[0] === "push") pr.head.sha = git(remote, "rev-parse", "refs/heads/issue-7");
      return result;
    }),
    request: vi.fn(async (path: string, method?: string, body?: { labels?: string[]; head?: string; base?: string }) => {
      if (path === "/pulls" && method === "POST") {
        expect(body?.head).toBe("issue-7");
        expect(body?.base).toBe("exam");
        exists = true;
        if (loseReply) { visible = false; throw Error("Lost PR creation response."); }
        return pr;
      }
      if (path === "/pulls/17" && (!method || method === "PATCH")) return pr;
      if (path.endsWith("/labels")) {
        for (const name of body!.labels!)
          if (!issue.labels.some(label => label.name === name)) issue.labels.push({ name });
      } else if (method === "DELETE")
        issue.labels = issue.labels.filter(({ name }) => name !== decodeURIComponent(path.split("/").at(-1)!));
      else throw Error("Unexpected GitHub request " + path);
    }),
  };
  const instance = (factory = live) => new Exam(ledger, factory, github as unknown as GitHubExam);
  let currentLedger = ledger;
  const restart = () => {
    currentLedger.db.close();
    currentLedger = openLedger();
    return new Exam(currentLedger, new LiveFactory(currentLedger, repo, undefined, undefined, false), github as unknown as GitHubExam);
  };
  const revisedCandidate = async () => {
    const updated = new LiveFactory(currentLedger, repo, undefined, undefined, false);
    const revised = await updated.create({ title: issue.title, instructions: spec.what, testFile }, {
      id: "LIVE-" + randomUUID(), base: head,
      exam: { ...task.exam!, approvalId: "124" },
    });
    const next = revised.execution!.runs[0];
    writeFileSync(join(repo, testFile), readFileSync(join(repo, testFile), "utf8") +
      '\ntest("caps 101 too", () => assert.equal(queueText(101), "99+ tasks waiting"));\n');
    git(repo, "add", testFile);
    git(repo, "commit", "-qm", "address review");
    const revision = git(repo, "rev-parse", "HEAD");
    const nextSnapshot = await renderTree(repo, next.id, head, head, git(repo, "rev-parse", revision + "^{tree}"));
    await retainRevision(currentLedger, repo, revised.id, next, nextSnapshot, revision);
    const nextJob = { ...job, taskId: revised.id, approvalId: "124" };
    Object.assign(next, {
      decision: "approved", status: "completed", revisionId: nextSnapshot.revision,
      files: [testFile], verification: run.verification, examResult: run.examResult,
      remote: { ...run.remote, exam: nextJob, revision, githubId: 457,
        approval: examApproval(next.id, head, deadline, nextJob) },
    });
    currentLedger.save(updated.state);
    const row = currentLedger.db.prepare("SELECT projection FROM exam_cases WHERE issue_id=?").get("700");
    const saved = JSON.parse(String(row?.projection));
    saved.attempts.push({ ...attempt, approval: "124", taskId: revised.id, runId: next.id, base: head });
    currentLedger.db.prepare("UPDATE exam_cases SET projection=? WHERE issue_id=?").run(JSON.stringify(saved), "700");
    approval.id = 124;
    issue.labels = [{ name: "Building" }];
    return revision;
  };
  return { issue, approval, run, head, pr, github, reviews, instance, restart,
    revisedCandidate,
    branchHead: () => git(remote, "rev-parse", "refs/heads/issue-7"),
    replaceBase: () => {
      const orphan = git(repo, "commit-tree", tree, "-m", "Unrelated exam base");
      git(repo, "push", "--quiet", "--force", remote, orphan + ":refs/heads/exam");
    },
    loseReply: () => { loseReply = true; },
    reveal: () => { visible = true; },
    prPosts: () => github.request.mock.calls.filter(([path, method]) => path === "/pulls" && method === "POST").length,
  };
}

it("publishes the retained Actions commit once and reconciles a lost PR response after restart", async () => {
  const f = await fixture();
  const bearer = "local-remote-exam-qa-bearer-fixture";
  const http = stagingRefinement(f.instance(), 7, bearer, true);
  const headers = { authorization: "Bearer " + bearer };
  try {
    expect((await http.inject({ method: "POST", url: "/v1/issues/7/result", headers })).json().status).toBe("verified");
    f.loseReply();
    expect((await http.inject({ method: "POST", url: "/v1/issues/7/qa", headers })).statusCode).toBe(409);
  } finally { await http.close(); }
  const restarted = f.restart();
  expect(await restarted.action(7, "qa")).toEqual({ pending: true });
  f.reveal();
  expect(await restarted.action(7, "qa")).toEqual({ pr: 17 });
  expect(f.issue.labels.map(({ name }) => name)).toContain("Your QA");
  expect(f.branchHead()).toBe(f.head);
  expect(f.prPosts()).toBe(1);
  expect(f.github.git.mock.calls.filter(([, args]) => args[0] === "push")).toHaveLength(1);
  f.reviews.push({ id: 20, user: { id: 8, type: "User" }, commit_id: f.head,
    state: "CHANGES_REQUESTED", body: "Third-party review", submitted_at: "2026-01-02" });
  expect(await restarted.action(7, "qa")).toEqual({ skip: true });
  f.reviews.push({ id: 21, user: { id: 9, type: "User" }, commit_id: f.head,
    state: "CHANGES_REQUESTED", body: "Add an edge case.", submitted_at: "2026-01-02" });
  expect(await restarted.action(7, "qa")).toEqual({ changesRequested: true });
  expect(f.issue.labels.map(({ name }) => name)).toContain("Ready for approval");
  expect(f.github.comment).toHaveBeenCalledTimes(1);
  const revision = await f.revisedCandidate();
  const next = f.restart();
  await next.action(7, "result");
  expect(await next.action(7, "qa")).toEqual({ pr: 17 });
  expect(f.branchHead()).toBe(revision);
  expect(f.prPosts()).toBe(1);
});

it("reconciles an existing flagged PR with the publication token before Your QA", async () => {
  const f = await fixture();
  const labels = new Set<string>();
  const issueLabels = "/issues/7/labels";
  const prLabels = "/issues/17/labels";
  const auth = new GitHubExam({
    repo: f.github.repo, repoId: 99, operator: f.github.operator, bot: f.github.bot,
    base: f.github.base, appId: "11", installation: "12", stagingDispatch: true,
    pem: generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    }).privateKey,
  });
  const request = f.github.request.getMockImplementation()!;
  f.github.request.mockImplementation(async (...args) => {
    const [path] = args;
    if (path === prLabels || path.startsWith(issueLabels)) {
      await auth.request(...args);
      return;
    }
    return request(...args);
  });
  let prLabelAvailable = false;
  const prLabelTokens: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, options: RequestInit) => {
    const path = new URL(url).pathname;
    const method = options.method!;
    const body = options.body ? JSON.parse(String(options.body)) : undefined;
    if (path === "/app/installations/12/access_tokens") {
      expect(body.repository_ids).toEqual([99]);
      const publishing = body.permissions.pull_requests !== undefined;
      expect(body.permissions).toEqual(publishing
        ? { contents: "write", pull_requests: "write" }
        : { issues: "write", contents: "read" });
      return Response.json({
        token: publishing ? "publication" : "issue",
        expires_at: new Date(Date.now() + 600000).toISOString(),
      });
    }
    const token = new Headers(options.headers).get("authorization")!;
    const route = path.replace("/repos/" + f.github.repo, "");
    if (route === prLabels && method === "POST") {
      prLabelTokens.push(token);
      if (token !== "Bearer publication" || !prLabelAvailable)
        return Response.json({ message: "Resource not accessible by integration" }, { status: 403 });
      for (const label of body.labels) labels.add(label);
      return Response.json([...labels]);
    }
    if (!route.startsWith(issueLabels)) throw Error("Unexpected GitHub request " + path);
    expect(token).toBe("Bearer issue");
    await request(route, method, body);
    return new Response(null, { status: 204 });
  }));
  try {
    await f.instance().action(7, "result");
    await expect(f.instance().action(7, "qa")).rejects.toThrow("GitHub POST failed: 403");
    expect(f.issue.labels.map(({ name }) => name)).toEqual(["Building", "Flagged"]);
    expect([...labels]).toEqual([]);
    expect(f.prPosts()).toBe(1);

    prLabelAvailable = true;
    expect(await f.restart().action(7, "qa")).toEqual({ pr: 17 });
    expect(prLabelTokens).toEqual(["Bearer publication", "Bearer publication"]);
    expect([...labels]).toEqual(["Flagged"]);
    expect(f.issue.labels.map(({ name }) => name)).toEqual(["Flagged", "Your QA"]);
    expect(f.branchHead()).toBe(f.head);
    expect(f.pr.head.sha).toBe(f.head);
    expect(f.prPosts()).toBe(1);
    expect(f.github.git.mock.calls.filter(([, args]) => args[0] === "push")).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("marks Done only after the owner merges the exact verified PR head", async () => {
  const f = await fixture();
  await f.instance().action(7, "result");
  await f.instance().action(7, "qa");
  f.pr.merged_at = "2026-01-03";
  f.pr.state = "closed";
  f.pr.merged_by = { id: 8, type: "User" };
  await expect(f.restart().action(7, "qa")).rejects.toThrow("operator must merge");
  f.pr.merged_by = f.issue.user;
  f.pr.head.sha = "c".repeat(40);
  await expect(f.restart().action(7, "qa")).rejects.toThrow("verified issue branch");
  f.pr.head.sha = f.head;
  expect(await f.restart().action(7, "qa")).toEqual({ done: true });
  expect(f.issue.labels.map(({ name }) => name)).toContain("Done");
  expect(f.prPosts()).toBe(1);
});

it("reconciles an owner merge when Core restarted before it recorded the PR number", async () => {
  const f = await fixture();
  await f.instance().action(7, "result");
  f.loseReply();
  await expect(f.instance().action(7, "qa")).rejects.toThrow("Lost PR creation response");
  f.pr.merged_at = "2026-01-03";
  f.pr.state = "closed";
  f.pr.merged_by = f.issue.user;
  f.reveal();
  expect(await f.restart().action(7, "qa")).toEqual({ done: true });
  expect(f.prPosts()).toBe(1);
});

it("refuses failed runs, missing receipts, wrong approvals and files outside the approved scope", async () => {
  const f = await fixture();
  const original = f.run.remote!.examReceiptSha256;
  f.run.remote!.examReceiptSha256 = undefined;
  await expect(f.instance().action(7, "result")).rejects.toThrow("Actions receipt");
  f.run.remote!.examReceiptSha256 = original;
  const base = f.run.base;
  f.run.base = "d".repeat(40);
  await expect(f.instance().action(7, "result")).rejects.toThrow("Actions receipt");
  f.run.base = base;
  await f.instance().action(7, "result");
  f.run.status = "failed";
  expect(await f.instance().action(7, "qa")).toEqual({ skip: true });
  f.run.status = "completed";
  f.approval.actor = { id: 8, type: "User" };
  await expect(f.instance().action(7, "qa")).rejects.toThrow("human issue approval");
  expect(f.github.git).not.toHaveBeenCalled();
  expect(f.prPosts()).toBe(0);
  const out = await fixture(true);
  await expect(out.instance().action(7, "result")).rejects.toThrow("approved regular-file scope");
  expect(out.github.git).not.toHaveBeenCalled();
});

it("blocks publication when the configured exam branch no longer contains the approved base", async () => {
  const f = await fixture();
  await f.instance().action(7, "result");
  f.replaceBase();
  await expect(f.restart().action(7, "qa")).rejects.toThrow("no longer contains the approved base");
  expect(f.github.git.mock.calls.filter(([, args]) => args[0] === "push")).toHaveLength(0);
  expect(f.prPosts()).toBe(0);
});
