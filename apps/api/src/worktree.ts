import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join, resolve } from "node:path";
import { mkdir } from "node:fs/promises";

const exec = promisify(execFile);
async function git(cwd: string, args: string[], signal?: AbortSignal) {
  return (
    await exec(
      "git",
      [
        "-c",
        "core.hooksPath=" +
          (process.platform === "win32" ? "NUL" : "/dev/null"),
        "-c",
        "core.fsmonitor=false",
        ...args,
      ],
      {
        cwd,
        windowsHide: true,
        timeout: 20000,
        maxBuffer: 1024 * 1024,
        signal,
      },
    )
  ).stdout;
}
export async function baseCommit(repo: string) {
  const base = (
    await git(repo, ["rev-parse", "--verify", "HEAD^{commit}"])
  ).trim();
  if (!/^[a-f0-9]{40,64}$/.test(base))
    throw new Error("A committed Git checkout is required.");
  return base;
}
export function worktreeFor(repo: string, runId: string) {
  return {
    branch: "factory/run-" + runId,
    worktree: resolve(repo, ".cache", "worktrees", runId),
  };
}
export async function checkout(
  repo: string,
  id: string,
  base: string,
  signal: AbortSignal,
) {
  const { branch, worktree } = worktreeFor(repo, id);
  await mkdir(join(repo, ".cache", "worktrees"), { recursive: true });
  await git(repo, ["worktree", "add", "-b", branch, worktree, base], signal);
}
export async function changedFiles(worktree: string, base: string) {
  if (
    resolve((await git(worktree, ["rev-parse", "--show-toplevel"])).trim()) !==
    resolve(worktree)
  )
    throw new Error("Unexpected worktree root.");
  const args = [
    "--no-ext-diff",
    "--no-textconv",
    "--no-renames",
    "--name-only",
    "-z",
    base,
    "--",
  ];
  const existing = await git(worktree, ["diff", ...args]);
  const added = await git(worktree, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
  ]);
  return [...new Set((existing + added).split("\0").filter(Boolean))].sort();
}
