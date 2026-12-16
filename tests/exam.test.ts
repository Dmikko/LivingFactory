import { expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Exam, approvedByOwner, flagFiles } from "../apps/api/src/exam";
import {
  GitHubExam,
  type Issue,
  type Comment,
} from "../apps/api/src/github-exam";
import { Ledger } from "../apps/api/src/ledger";
import { LiveFactory } from "../apps/api/src/live";
import type { ReviewSnapshot } from "@factory/contracts";

it("requires the latest approval event to belong to the human owner", () => {
  const issue: Issue = {
    id: 13,
    number: 9,
    labels: [{ name: "Approved" }],
    state: "open",
    title: "Queue",
    body: "",
    user: { id: 9, type: "User" },
  };
  const e = {
    event: "labeled",
    actor: { id: 9, type: "User" },
    id: 7,
    created_at: "2026-01-01",
    label: { name: "Approved" },
  };
  expect(approvedByOwner(issue, [e], 9).id).toBe(7);
  for (const bad of [
    { ...e, event: "unlabeled" },
    { ...e, actor: { id: 9, type: "Bot" } },
    { ...e, actor: { id: 8, type: "User" } },
  ])
    expect(() => approvedByOwner(issue, [e, bad], 9)).toThrow();
});
it("denies merge, deployment and pushes outside the issue namespace before authentication", async () => {
  const gh = new GitHubExam({
    repo: "owner/test",
    operator: 9,
    repoId: 1,
    bot: 10,
    installation: "1",
    appId: "1",
    pem: "invalid-test-key",
    base: "trunk",
  });
  await expect(gh.request("/pulls/1/merge", "PUT", {})).rejects.toThrow(
    "Unsupported",
  );
  await expect(gh.request("/deployments", "POST", {})).rejects.toThrow(
    "Unsupported",
  );
  await expect(
    gh.git(".", ["push", gh.remote, "HEAD:refs/heads/trunk"]),
  ).rejects.toThrow("Unsupported");
  expect(
    flagFiles([
      { path: "tests/old.test.mjs", status: "M" },
    ] as ReviewSnapshot["files"]),
  ).toBe(true);
  expect(
    flagFiles([
      { path: ".github/workflows/a.yml", status: "A" },
    ] as ReviewSnapshot["files"]),
  ).toBe(true);
  expect(
    flagFiles([
      { path: "new.test.mjs", status: "A" },
    ] as ReviewSnapshot["files"]),
  ).toBe(false);
});
it.each([false, true])("applies human approval and publication gates (transport probe: %s)", async (probe) => {
  const repo = mkdtempSync(join(tmpdir(), "lf-exam-test-"));
  const git = (args: string[], cwd = repo) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      windowsHide: true,
    }).trim();
  git(["init", "-qb", "trunk"]);
  git([
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@localhost",
    "-c",
    "commit.gpgSign=false",
    "commit",
    "--allow-empty",
    "-qm",
    "fixture",
  ]);
  const ledger = new Ledger(":memory:");
  let starts = 0,
    verified = 0;
  const live = new LiveFactory(ledger, repo, {
    mode: "live",
    async run(task, cwd, _sink, _signal, update) {
      starts++;
      writeFileSync(
        join(cwd, "queue.test.mjs"),
        "import {test} from 'node:test'; test('queue fixture',()=>{});\n",
      );
      update({
        status: "running",
        examResult: { kind: "done", message: "Added a queue test" },
        verification: {
          file: "queue.test.mjs",
          passed: 1,
          tests: 1,
          exitCode: 0,
        },
      });
    },
  });
  live.probesEnabled = probe;
  const issue: Issue = {
    id: 101,
    number: 1,
    labels: [{ name: "Ideas" }],
    state: "open",
    title: "Queue",
    body: "Test the queue",
    user: { id: 9, type: "User" },
  };
  const comments: Comment[] = [],
    reviews: object[] = [];
  let published = "",
    pr = false,
    merged = false,
    approval = 1;
  const gh = {
    repo: "owner/test",
    base: "trunk",
    operator: 9,
    bot: 10,
    remote: repo,
    issue: async () => issue,
    comments: async () => comments,
    events: async () => [
      {
        id: approval,
        event: "labeled",
        actor: issue.user,
        created_at: "2026-02-01",
        label: { name: "Approved" },
      },
    ],
    comment: async (_n: number, tag: string, body: string) => {
      comments.push({
        id: comments.length + 1,
        body: "<!-- lf:" + tag + " -->\n" + body,
        user: { id: 10 },
        created_at: "2026-01-01",
        updated_at: "2026-01-01",
      });
    },
    git: async (_cwd: string, args: string[]) => {
      if (args[0] === "fetch") return git(args);
      expect(args[2]).toMatch(/:refs\/heads\/issue-1$/);
      published = args[2].split(":")[0];
      return "";
    },
    pages: async (path: string) =>
      path.includes("/reviews")
        ? reviews
        : pr
          ? [
              {
                number: 2,
                state: "open",
                merged_at: merged ? "2026-03-01" : null,
                head: {
                  ref: "issue-1",
                  sha: published,
                  repo: { full_name: "owner/test" },
                },
                base: { ref: "trunk" },
              },
            ]
          : [],
    request: async (
      path: string,
      method: string,
      body?: { labels?: string[]; body?: string },
    ) => {
      if (path.endsWith("/labels"))
        issue.labels.push(...body!.labels!.map((name) => ({ name })));
      else if (method === "DELETE")
        issue.labels = issue.labels.filter(
          (l) => l.name !== decodeURIComponent(path.split("/").at(-1)!),
        );
      else if (path === "/pulls" && method === "POST") {
        expect(body!.body).toContain("Independent verification");
        pr = true;
        return { number: 2 };
      } else throw Error("Unexpected GitHub mutation " + path);
    },
  };
  const exam = new Exam(
    ledger,
    live,
    gh as unknown as GitHubExam,
    async (cwd, run, record, head, ref) => {
      expect(git(["rev-parse", ref!], cwd)).toBe(head);
      const check = mkdtempSync(join(tmpdir(), "lf-independent-"));
      writeFileSync(
        join(check, "queue.test.mjs"),
        git(["show", head + ":queue.test.mjs"]),
      );
      execFileSync(process.execPath, ["--test", run.verification!.file], {
        cwd: check,
      });
      record({ name: "Independent node test", exit: 0, detail: "passed" });
      verified++;
      return true;
    },
  );
  try {
    const claim = await exam.action(1, "claim");
    expect((await exam.action(1, "claim")).skip).toBe(true);
    const spec = {
      what: "Test the queue",
      why: "Check the queue",
      constraints: "Only the test",
      acceptance: ["One passing test"],
      paths: ["queue.test.mjs"],
      testFile: "queue.test.mjs",
      questions: [],
    };
    await expect(
      exam.action(1, "refined", {
        stamp: claim.stamp,
        claimId: "expired",
        spec,
      }),
    ).rejects.toThrow();
    await exam.action(1, "refined", {
      stamp: claim.stamp,
      claimId: claim.claimId,
      spec,
    });
    expect((await exam.action(1, "claim")).skip).toBe(true);
    await expect(exam.action(1, "dispatch")).rejects.toThrow();
    issue.labels = [{ name: "Approved" }];
    await exam.action(1, "dispatch");
    await expect(exam.action(1, "dispatch")).rejects.toThrow();
    if (probe) {
      const job = live.claimProbe()!;
      expect(job.job.approvalId).toBe(String(approval));
      expect(job.job.paths).toEqual(spec.paths);
      expect(job.base).toBe(git(["rev-parse", "HEAD"]));
      live.receiveProbe({ runId: job.runId, lease: job.lease, approval: job.approval,
        outcome: "acknowledged" });
      await exam.action(1, "result");
      await exam.action(1, "qa");
      expect(issue.labels.map(l => l.name)).toEqual(["Stuck"]);
      expect([starts, verified, published, pr]).toEqual([0, 0, "", false]);
      return;
    }
    await expect
      .poll(() => live.state.tasks[0].execution!.runs[0].status, {
        timeout: 10000,
      })
      .toBe("completed");
    await exam.action(1, "result");
    await exam.close();
    expect(verified).toBe(1);
    await exam.action(1, "qa");
    await exam.action(1, "qa");
    expect(starts).toBe(1);
    expect(issue.labels.map((l) => l.name)).toEqual(["Your QA"]);
    expect(published).toMatch(/^[a-f0-9]{40}$/);
    reviews.push({
      id: 5,
      commit_id: published,
      state: "CHANGES_REQUESTED",
      user: { id: 9 },
      submitted_at: "2026-01-04",
      body: "Include an assertion",
    });
    expect((await exam.action(1, "qa")).changesRequested).toBe(true);
    expect(issue.labels.map((l) => l.name)).toEqual(["Ready for approval"]);
    approval++;
    issue.labels = [{ name: "Your QA" }];
    merged = true;
    expect((await exam.action(1, "qa")).done).toBe(true);
  } finally {
    await exam.close();
    await live.close();
    ledger.db.close();
  }
}, 25000);
