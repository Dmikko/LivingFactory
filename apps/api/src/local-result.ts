import { createHash, createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  examOutputTokens, localExamJob, localReport, type LocalExamJob, type LocalBudgetPolicy, type Execution, type LocalReport, type LocalExecution,
  type LocalResult, type Reservation,
} from "@factory/contracts";
import { examFiles } from "./actions-exam.ts";
import { plumbing, renderTree, reviewableFile } from "./revision.ts";

export function digest(data: unknown) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

// Integrity in transit, not proof of verification. Only Core can grant that.
export function signedResult(proof: Reservation, input: LocalReport): LocalResult {
  const report = localReport.parse(input);
  const checksum = createHmac("sha256", proof.lease)
    .update(JSON.stringify([proof.runId, proof.approval, report])).digest("hex");
  return { ...proof, report, checksum };
}

export function localExamApproval(runId: string, base: string, deadline: number, job: LocalExamJob) {
  return digest([runId, base, deadline, localExamJob.parse(job)]);
}

export const tokenCounters = ["totalTokens", "inputTokens", "cachedInputTokens", "outputTokens"] as const;

export function localWeightedUnits(usage: LocalReport["usage"], policy: LocalBudgetPolicy) {
  const { totalTokens, inputTokens, cachedInputTokens, outputTokens } = usage;
  if (totalTokens === undefined || inputTokens === undefined || cachedInputTokens === undefined ||
      outputTokens === undefined || tokenCounters.some(key => !Number.isSafeInteger(usage[key]) || usage[key]! < 0) ||
      cachedInputTokens > inputTokens || totalTokens !== inputTokens + outputTokens)
    return;
  const score = (inputTokens - cachedInputTokens) * policy.uncachedInputWeight +
    cachedInputTokens * policy.cachedInputWeight + outputTokens * policy.outputWeight;
  if (Number.isSafeInteger(score)) return score;
}

export function exceededBudget(
  usage: LocalReport["usage"], tokens: number, budget?: LocalBudgetPolicy,
): LocalExecution["budgetExceeded"] {
  if ((usage.totalTokens ?? 0) > tokens) return { metric: "totalTokens", limit: tokens };
  if ((usage.outputTokens ?? 0) > examOutputTokens)
    return { metric: "outputTokens", limit: examOutputTokens };
  if (budget && (localWeightedUnits(usage, budget) ?? 0) > budget.weightedLimit)
    return { metric: "weightedUnits", limit: budget.weightedLimit };
}

// Rebuild using a private Git index. Never unpack runner paths into Core's checkout.
export async function reconstruct(
  repo: string, run: Execution, paths: string[],
  report: Extract<LocalReport, { kind: "done" }>,
) {
  const dir = await mkdtemp(join(tmpdir(), "lf-import-"));
  const index = join(dir, "index");
  try {
    await plumbing(repo, ["read-tree", run.base], undefined, index);
    const names = new Set<string>();
    let total = 0;
    for (const { path, content } of report.files) {
      const bytes = Buffer.from(content, "base64");
      total += bytes.length;
      if (!paths.includes(path) || names.has(path.toLowerCase()) ||
          !reviewableFile(path, bytes) || total > 512 * 1024 ||
          bytes.toString("base64") !== content)
        throw Error("Invalid candidate file.");
      names.add(path.toLowerCase());
      const old = await plumbing(repo, ["ls-tree", "-z", run.base, "--", path]);
      if (old) {
        if (!old.startsWith("100644 blob ")) throw Error("Restricted object.");
        const original = await plumbing(repo, ["cat-file", "blob", run.base + ":" + path]);
        if (original.includes("\ufffd") || !reviewableFile(path, Buffer.from(original)))
          throw Error("Restricted source.");
      }
      const blob = (await plumbing(repo, ["hash-object", "-w", "--stdin"], bytes)).trim();
      await plumbing(repo, ["update-index", "-z", "--index-info"],
        "100644 " + blob + "\t" + path + "\0", index);
    }
    const tree = (await plumbing(repo, ["write-tree"], undefined, index)).trim();
    if (tree !== report.tree) throw Error("Tree mismatch.");
    const files = await examFiles(repo, run.base, tree, paths);
    const s = await renderTree(repo, run.id, run.base, run.base, tree);
    if (!s.eligible || s.revision !== report.revision ||
        digest(files.sort()) !== digest(report.files.map(f => f.path).sort()))
      throw Error("Revision mismatch.");
    return s;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
