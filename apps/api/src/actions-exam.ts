import { createHash } from "node:crypto";
import { z } from "zod";
import { plumbing } from "./revision.ts";

export const examModel = "gpt-6.2-sol";
export const examWallSeconds = 600;
export const examOutputTokens = 8192;
export const examRequestLimit = 12;
const path = z.string().max(150).regex(/^(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:[cm]?js|tsx?|jsx|css|html|md)$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const examJob = z.strictObject({
  issueId: z.string().regex(/^[1-9]\d*$/),
  number: z.int().positive(),
  approvalId: z.string().regex(/^[1-9]\d*$/),
  taskId: z.string().regex(/^LIVE-[a-f0-9-]{36}$/),
  title: z.string().min(1).max(96),
  instructions: z.string().min(1).max(2500),
  paths: z.array(path).min(1).max(12),
  testFile: z.string().regex(/^(?:[\w-]+\/)*[\w-]+\.test\.[cm]?js$/),
  model: z.literal(examModel),
  tokens: z.int().min(1024).max(32000),
}).refine((job) => job.paths.includes(job.testFile) && new Set(job.paths).size === job.paths.length);
export type ExamJob = z.infer<typeof examJob>;

export function examApproval(runId: string, base: string, deadline: number, job: ExamJob) {
  return createHash("sha256").update(JSON.stringify([runId, base, deadline, examJob.parse(job)])).digest("hex");
}

export const examUsage = z.strictObject({
  input: z.int().nonnegative(),
  output: z.int().positive().max(examOutputTokens),
  requests: z.int().positive().max(examRequestLimit),
});
export const examReceipt = z.strictObject({
  runId: z.uuid(),
  githubRunId: z.int().positive(),
  approval: digest,
  base: z.string().regex(/^[a-f0-9]{40}$/),
  revision: z.string().regex(/^[a-f0-9]{40}$/),
  sha256: digest,
  model: z.literal(examModel),
  usage: examUsage,
  testFile: path,
  tests: z.int().positive(),
  passed: z.int().positive(),
}).refine((receipt) => receipt.tests === receipt.passed);

export async function examFiles(repo: string, base: string, head: string, paths: string[]) {
  const raw = await plumbing(repo, ["diff-tree", "--no-commit-id", "--no-renames", "--raw", "-r", "-z", base, head, "--"]);
  const entries = raw.split("\0");
  if (entries.pop() !== "" || !entries.length || entries.length % 2 !== 0)
    throw Error("No valid exam changes.");
  const files: string[] = [];
  for (let i = 0; i < entries.length; i += 2) {
    if (!/^:(?:000000|100644) 100644 [a-f0-9]+ [a-f0-9]+ [AM]$/.test(entries[i]) ||
        !paths.includes(entries[i + 1]))
      throw Error("Exam revision exceeds the approved regular-file scope.");
    files.push(entries[i + 1]);
  }
  return files;
}
