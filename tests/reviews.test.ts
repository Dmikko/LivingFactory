import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp, readFile, writeFile, rm, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Execution } from "@factory/contracts";
import { Ledger } from "../apps/api/src/ledger.ts";
import { Reviews } from "../apps/api/src/reviews.ts";
import { plumbing } from "../apps/api/src/revision.ts";
import { baseCommit, checkout, worktreeFor } from "../apps/api/src/worktree.ts";
let repo: string,
  ledger: Ledger,
  run: Execution,
  service: Reviews,
  pass: boolean;
async function commit() {
  await plumbing(repo, ["add", "--", "note.txt"]);
  await plumbing(repo, [
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@localhost",
    "commit",
    "-qm",
    "target",
  ]);
}
beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), "factory-review-test-"));
  await plumbing(repo, ["init", "-q", "-b", "main"]);
  await writeFile(join(repo, "note.txt"), "Original\n");
  await commit();
  const id = randomUUID(),
    base = await baseCommit(repo);
  run = {
    id,
    base,
    status: "completed",
    requested: new Date().toISOString(),
    files: [],
    ...worktreeFor(repo, id),
  };
  await checkout(repo, id, base, new AbortController().signal);
  await writeFile(join(run.worktree!, "note.txt"), "Proposed\n");
  await writeFile(join(run.worktree!, "new.mjs"), "export const value = 1;\n");
  ledger = new Ledger(join(repo, "history.sqlite"));
  pass = true;
  service = new Reviews(ledger, repo, async (cwd, _, record) => {
    expect(await readFile(join(cwd, "new.mjs"), "utf8")).toContain("value");
    record({
      name: "fixture test",
      exit: pass ? 0 : 1,
      detail: pass ? "Passed" : "Failed",
    });
    return pass;
  });
});
afterEach(async () => {
  await service.close();
  if (ledger.db.isOpen) ledger.db.close();
  await rm(repo, { recursive: true, force: true });
});
it("binds decisions to the tree, integrates once and restores the audit after restart", async () => {
  const s = await service.snapshot(run);
  expect(s.files.map((f) => f.status).sort()).toEqual(["A", "M"]);
  for (const action of ["rejected", "changes_requested"] as const) {
    await service.decide(run, s.revision, action);
    expect(() => service.integrate(run, s.revision)).toThrow();
  }
  await Promise.all([
    service.decide(run, s.revision, "approved"),
    service.decide(run, s.revision, "approved"),
  ]);
  service.integrate(run, s.revision);
  service.integrate(run, s.revision);
  await service.close();
  const history = service.history(run.id);
  expect(history.records[0].status).toBe("verified");
  expect(history.audit.filter((a) => a.status === "approved")).toHaveLength(1);
  expect(await baseCommit(repo)).toBe(s.target);
  expect(await readFile(join(run.worktree!, "note.txt"), "utf8")).toBe(
    "Proposed\n",
  );
  ledger.db.close();
  ledger = new Ledger(join(repo, "history.sqlite"));
  service = new Reviews(ledger, repo);
  expect(service.integrate(run, s.revision)).toEqual(history);
  await writeFile(join(repo, "note.txt"), "Later target");
  await commit();
  expect(await service.open(run, false)).toEqual(s);
  expect((await service.open(run, true)).revision).not.toBe(s.revision);
}, 30000);
it("invalidates approval after an untracked edit", async () => {
  const s = await service.snapshot(run);
  await service.decide(run, s.revision, "approved");
  await writeFile(join(run.worktree!, "new.mjs"), "changed");
  service.integrate(run, s.revision);
  await service.close();
  expect(service.history(run.id).records[0]).toMatchObject({
    status: "stale",
    branch: null,
  });
}, 20000);
it("detects conflicts against the approved target", async () => {
  await writeFile(join(repo, "note.txt"), "Conflicting target\n");
  await commit();
  const s = await service.snapshot(run);
  await service.decide(run, s.revision, "approved");
  service.integrate(run, s.revision);
  await service.close();
  expect(service.history(run.id).records[0]).toMatchObject({
    status: "conflict",
    branch: null,
  });
  expect(await baseCommit(repo)).toBe(s.target);
}, 20000);
it("retains the commit and failed check for inspection", async () => {
  pass = false;
  const s = await service.snapshot(run);
  await service.decide(run, s.revision, "approved");
  service.integrate(run, s.revision);
  await service.close();
  expect(service.history(run.id).records[0]).toMatchObject({
    status: "verification_failed",
    commit_id: expect.any(String),
    checks: [{ name: "fixture test", exit: 1, detail: "Failed" }],
  });
  const original = service.history(run.id).records[0].commit_id;
  pass = true;
  service.integrate(run, s.revision);
  await service.close();
  expect(service.history(run.id).records[0]).toMatchObject({
    status: "verified",
    commit_id: original,
  });
}, 20000);
it("renders renames and safely withholds sensitive, binary and oversized files", async () => {
  await writeFile(join(run.worktree!, "note.txt"), "Original\n");
  await rename(
    join(run.worktree!, "note.txt"),
    join(run.worktree!, "moved.txt"),
  );
  for (const [name, content] of [
    [".env.private", "private fixture"],
    ["settings.json", JSON.stringify({ password: "private fixture" })],
    ["binary.dat", "A\0B"],
    ["large.txt", "x".repeat(150000)],
  ] as const)
    await writeFile(join(run.worktree!, name), content);
  const s = await service.snapshot(run);
  expect(s.files.find((f) => f.path === "moved.txt")).toMatchObject({
    status: "R",
    previous: "note.txt",
  });
  expect(s.files.filter((f) => f.reason)).toHaveLength(4);
  expect(s.eligible).toBe(false);
  expect(JSON.stringify(s)).not.toContain("private fixture");
  await expect(service.decide(run, s.revision, "approved")).rejects.toThrow();
  await rm(join(run.worktree!, "moved.txt"));
  expect(
    (await service.snapshot(run)).files.find((f) => f.path === "note.txt")
      ?.status,
  ).toBe("D");
}, 20000);
