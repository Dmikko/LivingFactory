import { expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Exam, specification, type RefinementMode } from "../apps/api/src/exam";
import type { Comment, GitHubExam, Issue, IssueEvent } from "../apps/api/src/github-exam";
import { Ledger } from "../apps/api/src/ledger";
import { LiveFactory } from "../apps/api/src/live";
import { stagingRefinement } from "../apps/api/src/staging-refinement";

const bearer = "test-staging-only-refinement-bearer";
const headers = { authorization: "Bearer " + bearer };
const spec = specification.parse({
  what: "Format the waiting queue count.",
  why: "Make the empty queue readable.",
  constraints: "Use only the two specified paths and no dependencies.",
  acceptance: ["0 renders Queue empty.", "1 renders 1 waiting.", "2 renders 2 waiting."],
  paths: ["examples/queue-board/queue-caption.mjs", "examples/queue-board/queue-caption.test.mjs"],
  testFile: "examples/queue-board/queue-caption.test.mjs",
  questions: [],
});

it("authenticates the private routes and limits them to intake of the staging issue", async () => {
  const exam = { list: vi.fn(async () => [{ number: 7 }]), action: vi.fn() };
  const listener = stagingRefinement(exam, 7, bearer);
  try {
    const url = "/v1/candidates/intake";
    for (const requestHeaders of [{}, { authorization: "Bearer wrong" }, { ...headers, origin: "https://staging.example" }])
      expect((await listener.inject({ url, headers: requestHeaders })).statusCode).toBe(403);
    expect(exam.list).not.toHaveBeenCalled();
    expect((await listener.inject({ url, headers })).json()).toEqual([{ number: 7 }]);
    expect(exam.list).toHaveBeenCalledWith("intake", 7);
    for (const path of ["8/claim", "7/dispatch", "7/qa", "7/result"])
      expect((await listener.inject({ url: "/v1/issues/" + path, method: "POST", headers })).statusCode).toBe(404);
    expect(exam.action).not.toHaveBeenCalled();
  } finally {
    await listener.close();
  }
});

it("exposes only the selected issue's LF-02 through LF-04 routes when explicitly enabled", async () => {
  const exam = { list: vi.fn(async () => [{ number: 7 }]), action: vi.fn(async () => ({ status: "verified" })) };
  const listener = stagingRefinement(exam, 7, bearer, true);
  try {
    expect((await listener.inject({ url: "/v1/candidates/dispatch" })).statusCode).toBe(403);
    expect((await listener.inject({ url: "/v1/candidates/dispatch", headers })).statusCode).toBe(200);
    expect(exam.list).toHaveBeenLastCalledWith("dispatch", 7);
    expect((await listener.inject({ url: "/v1/candidates/results", headers })).statusCode).toBe(200);
    expect(exam.list).toHaveBeenLastCalledWith("results", 7);
    expect((await listener.inject({ url: "/v1/candidates/qa", headers })).statusCode).toBe(200);
    expect(exam.list).toHaveBeenLastCalledWith("qa", 7);
    expect((await listener.inject({ method: "POST", url: "/v1/issues/8/dispatch", headers })).statusCode).toBe(404);
    expect((await listener.inject({ method: "POST", url: "/v1/issues/8/qa", headers })).statusCode).toBe(404);
    expect(exam.action).not.toHaveBeenCalled();
    expect((await listener.inject({ method: "POST", url: "/v1/issues/7/result", headers })).statusCode).toBe(200);
    expect(exam.action).toHaveBeenLastCalledWith(7, "result", {});
    expect((await listener.inject({ method: "POST", url: "/v1/issues/7/qa", headers })).statusCode).toBe(200);
    expect(exam.action).toHaveBeenLastCalledWith(7, "qa", {});
  } finally {
    await listener.close();
  }
});

function refinementFixture() {
  const issue: Issue = { id: 8, number: 7, state: "open", user: { id: 9, type: "User" }, labels: [{ name: "Ideas" }], title: "Queue count", body: "Show queue captions." };
  const comments: Comment[] = [];
  const github = {
    operator: 9,
    bot: 10,
    issue: async () => issue,
    comments: async () => comments,
    request: vi.fn(async (path: string, method: string, body?: { labels: string[] }) => {
      if (method === "POST") issue.labels.push(...body!.labels.map((name) => ({ name })));
      else issue.labels = issue.labels.filter(({ name }) => name !== decodeURIComponent(path.split("/").at(-1)!));
    }),
    comment: vi.fn(async (_number: number, tag: string, body: string) => {
      comments.push({ id: (comments.at(-1)?.id ?? 0) + 1, body: "<!-- lf:" + tag + " -->\n" + body, user: { id: 10 }, created_at: "", updated_at: "" });
    }),
  };
  const ledger = new Ledger(":memory:");
  const live = new LiveFactory(ledger, ".", undefined, undefined, false);
  const instance = (mode: RefinementMode) =>
    new Exam(ledger, live, github as unknown as GitHubExam, undefined, mode);
  return { issue, comments, github, instance, live, ledger };
}

it("reconciles one manually implemented issue from LF-01 through LF-04 on the canonical base", async () => {
  const { issue, github, instance, live } = refinementFixture();
  const base = "milestone/review-integration";
  const approval = {
    id: 1, event: "labeled", label: { name: "Approved" },
    actor: { id: 10, type: "Bot" }, created_at: "2026-02-01",
  };
  const pull = {
    number: 12, state: "open", merged_at: null,
    head: { ref: "issue-7", repo: { full_name: "owner/factory" } },
    base: { ref: base, repo: { full_name: "owner/factory" } },
  };
  const pages = vi.fn(async () => [{ ...pull, base: { ...pull.base, ref: "milestone/protected-staging" } }]);
  const git = vi.fn();
  const labels = github.request;
  Object.assign(github, {
    repo: "owner/factory", base, events: async () => [approval], pages, git,
    request: async (path: string, method = "GET", body?: { labels: string[] }) => {
      if (path === "/pulls/12" && method === "GET")
        return { ...pull, state: "closed", merged_at: "2026-02-02" };
      return labels(path, method, body);
    },
  });
  const listener = stagingRefinement(instance("manual"), 7, bearer, "manual");
  const post = (operation: string, payload?: object) =>
    listener.inject({ method: "POST", url: "/v1/issues/7/" + operation, headers, payload });
  try {
    expect((await post("claim")).statusCode).toBe(409);
    issue.labels.push({ name: "Manual" });
    const { claimId, stamp } = (await post("claim")).json();
    expect((await post("refined", { claimId, stamp, spec })).json()).toEqual({ state: "Ready for approval" });
    issue.labels.push({ name: "Approved" });
    expect((await post("dispatch")).statusCode).toBe(409);
    approval.actor = issue.user;
    issue.body = "Changed after refinement.";
    expect((await post("dispatch")).statusCode).toBe(409);
    issue.body = "Show queue captions.";
    expect((await post("dispatch")).json()).toEqual({ manual: true });
    expect(issue.labels.map(({ name }) => name)).toEqual(["Manual", "Building"]);
    expect((await post("result")).statusCode).toBe(404);
    expect((await post("qa")).json()).toEqual({ skip: true });
    expect(pages).toHaveBeenLastCalledWith("/pulls?state=all&head=owner%3Aissue-7&base=milestone%2Freview-integration");
    pages.mockResolvedValue([pull]);
    expect((await post("qa")).json()).toEqual({ pr: 12 });
    expect(issue.labels.map(({ name }) => name)).toEqual(["Manual", "Your QA"]);
    pull.state = "closed";
    issue.state = "closed";
    expect((await post("qa")).json()).toEqual({ done: true });
    expect(issue.labels.map(({ name }) => name)).toEqual(["Manual", "Done"]);
    expect((await post("qa")).json()).toEqual({ skip: true });
    expect(live.state.tasks).toHaveLength(0);
    expect(git).not.toHaveBeenCalled();
  } finally {
    await listener.close();
  }
});

it("validates the fixture without GitHub writes and submits one real specification across repeated polls", async () => {
  const { issue, github, instance } = refinementFixture();
  const listener = stagingRefinement(instance("fixture"), 7, bearer);
  try {
    const post = (operation: "claim" | "refined", payload?: object) =>
      listener.inject({ url: "/v1/issues/7/" + operation, method: "POST", headers, payload });
    issue.user.type = "Bot";
    expect((await post("claim")).statusCode).toBe(409);
    issue.user.type = "User";
    const { claimId, stamp } = (await post("claim")).json();
    expect(claimId).toBeTruthy();
    expect((await post("claim")).json()).toEqual({ skip: true });
    expect((await post("refined", { claimId, stamp, spec: { ...spec, testFile: "bad.test.mjs" } })).statusCode).toBe(400);
    expect((await post("refined", { claimId, stamp, spec })).json()).toEqual({ validated: true, mode: "fixture" });
    expect(github.request).not.toHaveBeenCalled();
    expect(github.comment).not.toHaveBeenCalled();
    expect(issue.labels).toEqual([{ name: "Ideas" }]);
  } finally {
    await listener.close();
  }
  const real = instance("once");
  const claim = await real.action(7, "claim");
  expect(claim.claimId).toBeTruthy();
  expect(await instance("once").action(7, "claim")).toEqual({ skip: true });
  await expect(real.action(7, "refined", {
    stamp: claim.stamp,
    claimId: claim.claimId,
    spec: { ...spec, testFile: "outside.test.mjs" },
  })).rejects.toThrow();
  expect(github.request).not.toHaveBeenCalled();
  expect(github.comment).not.toHaveBeenCalled();
  expect(issue.labels).toEqual([{ name: "Ideas" }]);
  expect(await real.action(7, "refined", { stamp: claim.stamp, claimId: claim.claimId, spec }))
    .toEqual({ state: "Ready for approval" });
  expect(await instance("once").action(7, "claim")).toEqual({ skip: true });
  issue.body = "Changed owner input after the one authorized attempt.";
  expect(await instance("once").action(7, "claim")).toEqual({ skip: true });
  expect(github.comment).toHaveBeenCalledTimes(1);
  expect(issue.labels).toEqual([{ name: "Ready for approval" }]);
});

async function recoveryFixture(previous = spec, questions = [
  "First question?", "Second question?", "Third question?", "Fourth question?",
]) {
  const fixture = refinementFixture();
  const { issue, instance } = fixture;
  const preview = instance("fixture");
  const previewClaim = await preview.action(issue.number, "claim");
  await preview.action(issue.number, "refined", { ...previewClaim, spec });
  const claim = await instance("once").action(issue.number, "claim");
  const original = { ...previous, questions };
  const outputHash = createHash("sha256").update(JSON.stringify(original)).digest("hex");
  const manifest = {
    issueId: issue.id,
    issueNumber: issue.number,
    executionId: "43300",
    claimId: claim.claimId,
    stamp: claim.stamp,
    outputHash,
    spec: original,
  };
  return { ...fixture, claim, manifest };
}

it("recovers an expired one-shot result once and preserves every saved field", async () => {
  const { issue, github, comments, instance, claim, manifest } = await recoveryFixture();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 240001);
  try {
    const exam = instance("once");
    expect(await exam.action(issue.number, "claim")).toEqual({ skip: true });
    await expect(exam.action(issue.number, "refined", { ...claim, spec })).rejects.toThrow("input changed");
    const receipt = await exam.recoverRefinement(issue.number, manifest);
    expect(receipt).toEqual({ executionId: "43300", commentId: 1, outputHash: manifest.outputHash });
    expect(await instance("once").recoverRefinement(issue.number, manifest)).toEqual(receipt);
    expect(await instance("once").action(issue.number, "claim")).toEqual({ skip: true });
    expect(github.comment).toHaveBeenCalledTimes(1);
    expect(JSON.parse(comments[0].body.split("\n").slice(1).join("\n"))).toEqual(manifest.spec);
    expect(issue.labels).toEqual([{ name: "Ready for approval" }]);
  } finally {
    clock.mockRestore();
  }
});

it("rejects a changed issue, mismatched output and an existing spec before making any write", async () => {
  const { issue, comments, github, instance, manifest } = await recoveryFixture();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 240001);
  try {
    const exam = instance("once");
    await expect(exam.recoverRefinement(issue.number, { ...manifest, issueId: 999 })).rejects.toThrow("identity");
    await expect(exam.recoverRefinement(issue.number, { ...manifest, spec })).rejects.toThrow("differs");
    issue.body = "Changed input.";
    await expect(exam.recoverRefinement(issue.number, manifest)).rejects.toThrow("input");
    issue.body = "Show queue captions.";
    issue.labels = [{ name: "Approved" }];
    await expect(exam.recoverRefinement(issue.number, manifest)).rejects.toThrow("Ideas");
    issue.labels = [{ name: "Ideas" }];
    comments.push({ id: 33, body: "<!-- lf:spec-" + manifest.stamp + " -->\nOld spec", user: { id: 10 }, created_at: "", updated_at: "" });
    await expect(exam.recoverRefinement(issue.number, manifest)).rejects.toThrow("no comments");
    expect(github.comment).not.toHaveBeenCalled();
    expect(github.request).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

it("reconciles an interrupted comment POST only after the original marker is visible", async () => {
  const { issue, github, instance, manifest } = await recoveryFixture();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 240001);
  try {
    const publish = github.comment.getMockImplementation()!;
    github.comment.mockRejectedValueOnce(Error("Connection lost after POST"));
    await expect(instance("once").recoverRefinement(issue.number, manifest)).rejects.toThrow("Connection lost");
    await expect(instance("once").recoverRefinement(issue.number, manifest)).rejects.toThrow("uncertain");
    expect(github.comment).toHaveBeenCalledTimes(1);
    expect(github.request).not.toHaveBeenCalled();
    await publish(issue.number, "spec-" + manifest.stamp, JSON.stringify(manifest.spec, null, 2));
    await expect(instance("once").recoverRefinement(issue.number, manifest)).resolves.toMatchObject({ commentId: 1 });
    expect(github.comment).toHaveBeenCalledTimes(1);
    expect(issue.labels).toEqual([{ name: "Ready for approval" }]);
  } finally {
    clock.mockRestore();
  }
});

const clarifications = [
  "Preserve existing input validation and RangeError.",
  "No localization.",
  "No styling changes.",
  "Reuse queueText().",
];
const feedback = "/refine\n" + clarifications.join("\n");

async function feedbackFixture() {
  const original = {
    what: "Display 99+ tasks waiting for queue counts of 100 or more.",
    why: "Keep large queue captions concise.",
    constraints: "Limit the change to queue count formatting and its existing test.",
    acceptance: ["Counts 0–99 retain the current output.", "Counts of 100 or more display 99+ tasks waiting."],
    paths: ["examples/queue-board/queue.mjs", "examples/queue-board/queue.test.mjs"],
    testFile: "examples/queue-board/queue.test.mjs",
    questions: [],
  };
  const fixture = await recoveryFixture(original, [
    "How should invalid counts be handled?",
    "Should the caption be localized?",
    "Are styling changes required?",
    "Which formatter should be used?",
  ]);
  const { issue, instance, manifest } = fixture;
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 240001);
  try {
    await instance("once").recoverRefinement(issue.number, manifest);
  } finally {
    clock.mockRestore();
  }
  return fixture;
}

it("passes the owner’s answers and prior specification through intake and publishes one validated feedback revision", async () => {
  const { issue, comments, github, instance, manifest } = await feedbackFixture();
  const original = comments[0].body;
  github.request.mockClear();
  const listener = stagingRefinement(instance("feedback"), issue.number, bearer);
  try {
    const post = (operation: "claim" | "refined", payload?: object) =>
      listener.inject({ url: "/v1/issues/7/" + operation, method: "POST", headers, payload });
    expect((await post("claim")).json()).toEqual({ skip: true });
    comments.push({ id: 2, body: feedback, user: { id: 40, type: "User" }, created_at: "2026-01-01", updated_at: "2026-01-01" });
    expect((await post("claim")).json()).toEqual({ skip: true });
    const owner = { id: 3, body: clarifications.join("\n"), user: { id: 9, type: "User" }, created_at: "2026-01-01", updated_at: "2026-01-01" };
    comments.push(owner);
    expect((await post("claim")).json()).toEqual({ skip: true });
    owner.body = feedback;
    const claim = (await post("claim")).json();
    expect(claim.context.previous).toEqual(manifest.spec);
    expect(claim.context.answers.at(-1).text).toBe(feedback);
    expect((await post("claim")).json()).toEqual({ skip: true });
    const revised = {
      ...manifest.spec,
      constraints: clarifications.join(" "),
      acceptance: [
        ...manifest.spec.acceptance,
        "Invalid queue counts still throw RangeError.",
      ],
      questions: [],
    };
    const submission = { stamp: claim.stamp, claimId: claim.claimId, spec: revised };
    expect((await post("refined", { ...submission, spec: { ...revised, testFile: "outside.test.mjs" } })).statusCode).toBe(400);
    expect((await post("refined", submission)).json()).toEqual({ state: "Ready for approval" });
    expect((await post("refined", submission)).json()).toEqual({ state: "Ready for approval" });
    expect((await post("claim")).json()).toEqual({ skip: true });
    expect(comments[0].body).toBe(original);
    expect(JSON.parse(comments.at(-1)!.body.split("\n").slice(1).join("\n"))).toEqual(revised);
    expect(github.comment).toHaveBeenCalledTimes(2);
    expect(github.request).not.toHaveBeenCalled();
    expect(issue.labels).toEqual([{ name: "Ready for approval" }]);
  } finally {
    await listener.close();
  }
});

it("blocks stale owner input and never reclaims an edited or expired reply", async () => {
  const { issue, comments, github, instance } = await feedbackFixture();
  const reply = { id: 2, body: feedback, user: { id: 9, type: "User" }, created_at: "2026-01-01", updated_at: "2026-01-01" };
  comments.push(reply);
  expect(await instance("once").action(issue.number, "claim")).toEqual({ skip: true });
  issue.labels.push({ name: "Approved" });
  expect(await instance("feedback").action(issue.number, "claim")).toEqual({ skip: true });
  issue.labels.pop();
  const claim = await instance("feedback").action(issue.number, "claim");
  reply.body += "\nAdditional requirement.";
  await expect(instance("feedback").action(issue.number, "refined", { ...claim, spec })).rejects.toThrow("claim changed");
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 240001);
  try {
    expect(await instance("feedback").action(issue.number, "claim")).toEqual({ skip: true });
    comments.push({ ...reply, id: 3 });
    expect((await instance("feedback").action(issue.number, "claim")).claimId).not.toBe(claim.claimId);
    expect(github.comment).toHaveBeenCalledTimes(1);
  } finally {
    clock.mockRestore();
  }
});

it("reconciles an unacknowledged feedback publication from the bot comment without a duplicate", async () => {
  const { issue, comments, github, instance } = await feedbackFixture();
  comments.push({ id: 2, body: feedback, user: { id: 9, type: "User" }, created_at: "2026-01-01", updated_at: "2026-01-01" });
  const claim = await instance("feedback").action(issue.number, "claim");
  const submit = { stamp: claim.stamp, claimId: claim.claimId, spec };
  const publish = github.comment.getMockImplementation()!;
  github.comment.mockImplementationOnce(async (...args) => {
    await publish(...args);
    throw Error("Lost publication response");
  });
  await expect(instance("feedback").action(issue.number, "refined", submit)).rejects.toThrow("Lost publication response");
  expect(await instance("feedback").action(issue.number, "claim")).toEqual({ skip: true });
  expect(await instance("feedback").action(issue.number, "refined", submit)).toEqual({ state: "Ready for approval" });
  expect(github.comment).toHaveBeenCalledTimes(2);
  expect(comments).toHaveLength(3);
});

it("reuses the current refinement and keeps complete owner answers for the last local attempt", async () => {
  const { issue, comments, github, instance, manifest, ledger } = await feedbackFixture();
  const repo = mkdtempSync(join(tmpdir(), "lf-feedback-dispatch-"));
  const live = new LiveFactory(ledger, repo, undefined, undefined, false);
  live.localEnabled = true;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  try {
    git("init");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--allow-empty", "-m", "Base");
    const previousRefinement = { id: 2, body: feedback, user: { id: 9, type: "User" }, created_at: "2026-01-02", updated_at: "2026-01-02" };
    comments.push(previousRefinement);
    const refinement = instance("feedback");
    const claim = await refinement.action(issue.number, "claim");
    await refinement.action(issue.number, "refined", { ...claim, spec: { ...manifest.spec, questions: [] } });

    const ownerAnswer = "Use the existing test cases and preserve this complete clarification. ".repeat(9).trim();
    comments.push({ ...previousRefinement, id: 4, body: ownerAnswer, created_at: "2026-01-03", updated_at: "2026-01-03" });
    const readCase = () => JSON.parse(String(ledger.db.prepare("SELECT projection FROM exam_cases WHERE issue_id=?").get("8")!.projection));
    const retained = readCase();
    retained.attempts = [
      { approval: "51", taskId: "first", status: "question", feedbackAfter: "2026-01-02" },
      { approval: "52", taskId: "second", status: "stuck", feedbackAfter: "2026-01-04" },
    ];
    const saveCase = (record: unknown) =>
      ledger.db.prepare("UPDATE exam_cases SET projection=? WHERE issue_id=?").run(JSON.stringify(record), "8");
    saveCase(retained);
    issue.labels = [{ name: "Approved" }];
    const event: IssueEvent = { id: 53, event: "labeled", label: { name: "Approved" }, actor: issue.user, created_at: "2026-01-06" };
    const gh = {
      ...github, base: "trunk", remote: "fixture",
      events: async () => [event],
      git: vi.fn(async () => git("fetch", "--no-tags", ".", "HEAD")),
    };
    const exam = new Exam(ledger, live, gh as unknown as GitHubExam, undefined, "feedback");
    await expect(exam.action(issue.number, "dispatch")).rejects.toThrow("New operator feedback required.");
    expect(readCase().attempts).toEqual(retained.attempts);
    const retryReply = "Retry with the previously clarified requirements.";
    comments.push({ ...previousRefinement, id: 5, body: retryReply, created_at: "2026-01-05", updated_at: "2026-01-05" });
    comments.push({ ...previousRefinement, id: 6, body: "After approval", created_at: "2026-01-07", updated_at: "2026-01-07" });
    await expect(exam.action(issue.number, "dispatch")).resolves.toMatchObject({ runId: expect.any(String) });
    const job = live.claimProbe("execute")!.job;
    expect(job.tokens).toBe(500000);
    expect(job.budget?.weightedLimit).toBe(1800000);
    expect(job.instructions).toContain(ownerAnswer + "\n" + retryReply);
    expect(job.instructions).not.toContain("/refine");
    expect(job.instructions).not.toContain("After approval");
    const saved = readCase();
    expect(saved.attempts).toHaveLength(3);
    expect(saved.attempts.slice(0, 2)).toEqual(retained.attempts);
    expect(saved.refinement).toEqual(retained.refinement);

    live.cancel(job.taskId);
    saved.attempts[2].status = "stuck";
    saveCase(saved);
    issue.labels = [{ name: "Approved" }];
    event.id++;
    await expect(exam.action(issue.number, "dispatch")).rejects.toThrow("Exam retry limit reached.");
    expect(gh.git).toHaveBeenCalledTimes(1);
  } finally {
    await live.close();
    ledger.db.close();
    rmSync(repo, { recursive: true, force: true });
  }
});
