import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdtemp, open, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { baseCommit, changedFiles, worktreeFor } from "./worktree.ts";
import type { Ledger } from "./ledger.ts";
import type {
  Execution,
  ReviewFile,
  ReviewSnapshot,
  RevisionEntry,
} from "@factory/contracts";

export class ReviewError extends Error {}
const sizeLimit = 128 * 1024;
const oid = /^[0-9a-f]{40,64}$/;
export async function plumbing(
  cwd: string,
  args: string[],
  input?: Buffer | string,
  index?: string,
) {
  const child = spawn(
    "git",
    [
      "--no-replace-objects",
      "--literal-pathspecs",
      "-c",
      "core.hooksPath=" + (process.platform === "win32" ? "NUL" : "/dev/null"),
      "-c",
      "core.fsmonitor=false",
      "-c",
      "commit.gpgSign=false",
      ...args,
    ],
    {
      cwd,
      windowsHide: true,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
        ...(index ? { GIT_INDEX_FILE: index } : {}),
      },
      timeout: 30000,
    },
  );
  const chunks: Buffer[] = [];
  let length = 0;
  child.stdout.on("data", (b: Buffer) => {
    length += b.length;
    if (length <= 2 * 1024 * 1024) chunks.push(b);
    else child.kill();
  });
  child.stderr.resume();
  child.stdin.on("error", () => {});
  const done = new Promise<Buffer>((ok, fail) => {
    child.once("error", () => fail(new ReviewError("Git could not start.")));
    child.once("close", (code) =>
      code === 0 && length <= 2 * 1024 * 1024
        ? ok(Buffer.concat(chunks))
        : fail(
            new ReviewError(
              args.includes("merge-tree") && code === 1
                ? "Merge conflict in the integration target."
                : "Git could not complete " + args[0] + ".",
            ),
          ),
    );
  });
  child.stdin.end(input);
  return (await done).toString("utf8");
}
const sensitive =
  /(?:^|\/)(?:\.env(?:\.|$)|\.git(?:\/|$)|\.git(?:attributes|modules)$|\.npmrc$|\.netrc$|\.pypirc$|\.git-credentials$|\.docker\/config\.json$|(?:auth|tokens?)\.json$|\.(?:gnupg|kube|azure)\/|\.aws\/|\.ssh\/|\.codex\/|credentials?(?:\.|\/|$)|secrets?(?:\.|\/|$)|id_(?:rsa|ed25519)|[^/]+\.(?:pem|pfx|p12|key|kdbx)$)/i;
const secretText =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:gh[pousr]_|sk-(?:proj-)?)[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16}|(?:password|api[_-]?key|access[_-]?token)["']?\s*[:=]\s*["'][^"'\r\n]+/i;
function safePath(file: string) {
  return (
    file.length <= 300 &&
    !/[\\:*?"<>|]/.test(file) &&
    [...file].every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127) &&
    file
      .split("/")
      .every(
        (part) =>
          part &&
          part !== "." &&
          part !== ".." &&
          !/[ .]$/.test(part) &&
          !/^\.git$/i.test(part),
      )
  );
}
function omission(bytes: Buffer) {
  if (bytes.length > sizeLimit) return "Large file";
  if (bytes.includes(0) || !Buffer.from(bytes.toString("utf8")).equals(bytes))
    return "Binary file";
  if (secretText.test(bytes.toString("utf8"))) return "Sensitive content";
}
async function localFile(root: string, name: string) {
  let path = root;
  for (const part of name.split("/")) {
    path = join(path, part);
    let stat;
    try {
      stat = await lstat(path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
      throw e;
    }
    if (
      stat.isSymbolicLink() ||
      resolve(await realpath(path)) !== resolve(path)
    )
      throw new ReviewError("Linked paths cannot be reviewed.");
  }
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > sizeLimit)
    return { reason: stat.isFile() ? "Large file" : "Special file" };
  const handle = await open(path, "r");
  try {
    const current = await handle.stat();
    if (
      current.ino !== stat.ino ||
      current.dev !== stat.dev ||
      stat.nlink > 1 ||
      resolve(await realpath(path)) !== resolve(path)
    )
      throw new ReviewError("Linked or replaced files cannot be reviewed.");
    const bytes = Buffer.alloc(sizeLimit + 1);
    let bytesRead = 0;
    while (bytesRead < bytes.length) {
      const part = await handle.read(
        bytes,
        bytesRead,
        bytes.length - bytesRead,
      );
      if (!part.bytesRead) break;
      bytesRead += part.bytesRead;
    }
    if (
      bytesRead !== stat.size ||
      (await handle.stat()).mtimeMs !== stat.mtimeMs
    )
      throw new ReviewError("File changed during review. Reload the diff.");
    return {
      bytes: bytes.subarray(0, bytesRead),
      executable: Boolean(stat.mode & 0o111),
    };
  } finally {
    await handle.close();
  }
}
export function reviewableFile(path: string, bytes: Buffer) {
  return safePath(path) && !sensitive.test(path) && !omission(bytes);
}

export async function snapshot(repo: string, run: Execution, targetBase?: string) {
  if (!/^[a-f0-9-]{36}$/.test(run.id) || !oid.test(run.base))
    throw new ReviewError("Invalid execution identity.");
  const { worktree, branch } = worktreeFor(repo, run.id);
  const root = resolve(await realpath(worktree));
  if (
    root !== worktree ||
    run.worktree !== worktree ||
    run.branch !== branch ||
    (await plumbing(root, ["symbolic-ref", "--short", "HEAD"])).trim() !==
      branch ||
    resolve(
      root,
      (await plumbing(root, ["rev-parse", "--git-common-dir"])).trim(),
    ) !==
      resolve(
        repo,
        (await plumbing(repo, ["rev-parse", "--git-common-dir"])).trim(),
      )
  )
    throw new ReviewError("Execution worktree identity changed.");
  const target = targetBase ?? await baseCommit(repo);
  const start = run.followUp?.sourceCommit ?? run.base;
  const paths = await changedFiles(root, start);
  if (paths.length > 96)
    throw new ReviewError("Review exceeds the 96-file limit.");
  const temp = await mkdtemp(join(tmpdir(), "factory-review-")),
    index = join(temp, "index");
  const files: ReviewFile[] = [];
  let blocked = false,
    total = 0;
  try {
    await plumbing(root, ["read-tree", start], undefined, index);
    const deadline = Date.now() + 60000;
    for (const path of paths) {
      if (Date.now() > deadline)
        throw new ReviewError("Review time limit reached.");
      let reason =
        !safePath(path) || sensitive.test(path) ? "Restricted path" : undefined;
      const old = reason
        ? ""
        : await plumbing(root, ["ls-tree", "-z", start, "--", path]);
      const [mode, , blob] = old.split("\t")[0].split(" ");
      if (old && !["100644", "100755"].includes(mode)) reason = "Special file";
      if (old && !reason) {
        const length = Number(await plumbing(root, ["cat-file", "-s", blob]));
        if (length > sizeLimit) reason = "Large file";
        else {
          const previous = await plumbing(root, ["cat-file", "blob", blob]);
          reason = previous.includes("\ufffd")
            ? "Binary file"
            : omission(Buffer.from(previous));
        }
      }
      const local = reason ? undefined : await localFile(root, path);
      reason ??=
        local?.reason ?? (local?.bytes ? omission(local.bytes) : undefined);
      total += local?.bytes?.length ?? 0;
      if (total > 512 * 1024) reason = "Review size limit";
      if (reason) {
        files.push({
          path: safePath(path) ? path : "(restricted path)",
          status: "omitted",
          reason,
        });
        blocked = true;
        continue;
      }
      let entry = "0 " + "0".repeat(run.base.length);
      if (local?.bytes) {
        const object = (
          await plumbing(root, ["hash-object", "-w", "--stdin"], local.bytes)
        ).trim();
        const staged = await plumbing(root, [
          "ls-files",
          "--stage",
          "--",
          path,
        ]);
        const fileMode =
          process.platform === "win32"
            ? staged.startsWith("100755 ")
              ? "100755"
              : "100644"
            : local.executable
              ? "100755"
              : "100644";
        entry = fileMode + " " + object;
      }
      await plumbing(
        root,
        ["update-index", "-z", "--index-info"],
        entry + "\t" + path + "\0",
        index,
      );
    }
    const tree = (
      await plumbing(root, ["write-tree"], undefined, index)
    ).trim();
    return await renderTree(root, run.id, run.base, target, tree, {
      files,
      blocked,
    });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export async function retainRevision(
  ledger: Ledger,
  repo: string,
  taskId: string,
  run: Execution,
  s: ReviewSnapshot,
  sourceCommit?: string,
  stillReserved?: () => void,
) {
  if (!s.eligible)
    throw new ReviewError("A complete reviewable snapshot is required.");
  const existing = ledger.db
    .prepare(
      "SELECT source_commit FROM revisions WHERE task_id=? AND run_id=? AND revision=?",
    )
    .get(taskId, run.id, s.revision);
  if (existing) {
    if (sourceCommit && sourceCommit !== existing.source_commit)
      throw new ReviewError("The verified source commit differs from the retained revision.");
    return String(existing.source_commit);
  }
  const parent = run.followUp?.sourceCommit ?? run.base;
  if (sourceCommit && (
    !/^[a-f0-9]{40,64}$/.test(sourceCommit) ||
    (await plumbing(repo, ["rev-parse", sourceCommit + "^{tree}"])).trim() !== s.tree ||
    (await plumbing(repo, ["rev-list", "--parents", "-n", "1", sourceCommit])).trim() !== sourceCommit + " " + parent
  ))
    throw new ReviewError("The verified source commit does not match the retained revision.");
  let commit = sourceCommit ?? (
    await plumbing(repo, [
      "-c",
      "user.name=Living Factory",
      "-c",
      "user.email=factory@localhost",
      "commit-tree",
      s.tree,
      "-p",
      parent,
      "-m",
      "Retain revision " + s.revision,
    ])
  ).trim();
  const ref = "refs/factory/revisions/" + s.revision;
  try {
    await plumbing(repo, [
      "update-ref",
      ref,
      commit,
      "0".repeat(commit.length),
    ]);
  } catch {
    commit = (
      await plumbing(repo, ["rev-parse", "--verify", ref + "^{commit}"])
    ).trim();
    if (
      (sourceCommit && commit !== sourceCommit) ||
      (await plumbing(repo, ["rev-parse", commit + "^{tree}"])).trim() !== s.tree
    )
      throw new ReviewError("Revision reference mismatch.");
  }
  stillReserved?.();
  ledger.db
    .prepare(
      "INSERT INTO revisions(revision,task_id,run_id,parent,source_commit,snapshot,created) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
    )
    .run(
      s.revision,
      taskId,
      run.id,
      run.followUp?.revision ?? null,
      commit,
      JSON.stringify(s),
      run.ended ?? new Date().toISOString(),
    );
  return commit;
}
export function revisionList(ledger: Ledger, taskId: string) {
  return ledger.db
    .prepare(
      'SELECT revision,run_id AS "runId",parent,source_commit AS "commit",created FROM revisions WHERE task_id=? ORDER BY rowid',
    )
    .all(taskId) as unknown as RevisionEntry[];
}
export async function renderTree(
  root: string,
  id: string,
  base: string,
  target: string,
  tree: string,
  options: {
    files?: ReviewFile[];
    blocked?: boolean;
    ignoreLineEndings?: boolean;
  } = {},
) {
  const files = options.files ?? [];
  let blocked = options.blocked ?? false;
  const flags = [
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--find-renames",
  ];
  const names = (
    await plumbing(root, [...flags, "--name-status", "-z", base, tree, "--"])
  ).split("\0");
  let diffBytes = 0;
  for (let i = 0; i < names.length && names[i];) {
    const status = names[i++],
      first = names[i++],
      path = status.startsWith("R") ? names[i++] : first;
    const patch = await plumbing(root, [
      ...flags,
      ...(options.ignoreLineEndings ? ["--ignore-cr-at-eol"] : []),
      base,
      tree,
      "--",
      first,
      ...(first === path ? [] : [path]),
    ]);
    diffBytes += Buffer.byteLength(patch);
    const reason =
      Buffer.byteLength(patch) > sizeLimit ||
      diffBytes > 512 * 1024 ||
      patch.split("\n").length > 1500
        ? "Large diff"
        : undefined;
    blocked ||= Boolean(reason);
    files.push({
      path,
      previous: first === path ? undefined : first,
      status: status[0],
      patch: reason ? undefined : patch,
      reason,
    });
  }
  const revision = createHash("sha256")
    .update(JSON.stringify([id, base, target, tree]))
    .digest("hex");
  return {
    revision,
    base: base,
    target,
    tree,
    files,
    eligible: !blocked && files.length > 0,
  };
}
