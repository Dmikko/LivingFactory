import { expect, it, vi } from "vitest";
import { Exam, specification } from "../apps/api/src/exam";
import type { Comment, GitHubExam, Issue } from "../apps/api/src/github-exam";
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

it("validates the fixture without GitHub writes and submits one real specification across repeated polls", async () => {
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
      comments.push({ id: 1, body: "<!-- lf:" + tag + " -->\n" + body, user: { id: 10 }, created_at: "", updated_at: "" });
    }),
  };
  const ledger = new Ledger(":memory:");
  const live = new LiveFactory(ledger, ".", undefined, undefined, false);
  const instance = (mode: "fixture" | "once") =>
    new Exam(ledger, live, github as unknown as GitHubExam, undefined, mode);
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
