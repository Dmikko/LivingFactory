import { z } from "zod";

export const examModel = "gpt-6.2-sol";
export const examWallSeconds = 600;
export const examOutputTokens = 8192;
export const hostedExamTotalTokens = 32000;
export const localExamTotalTokens = 500000;
export const localBudgetPolicy = z.strictObject({
  weightedLimit: z.int().positive().max(100000000),
  uncachedInputWeight: z.int().positive().max(1000),
  cachedInputWeight: z.int().positive().max(1000),
  outputWeight: z.int().positive().max(1000),
});
export type LocalBudgetPolicy = z.infer<typeof localBudgetPolicy>;
export type LocalBudgetExceeded = { metric: "totalTokens" | "outputTokens" | "weightedUnits"; limit: number };
export const examRequestLimit = 12;
export const examPath = z.string().max(150).regex(/^(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:[cm]?js|tsx?|jsx|css|html|md)$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const examJob = z.strictObject({
  issueId: z.string().regex(/^[1-9]\d*$/),
  number: z.int().positive(),
  approvalId: z.string().regex(/^[1-9]\d*$/),
  taskId: z.string().regex(/^LIVE-[a-f0-9-]{36}$/),
  title: z.string().min(1).max(96),
  instructions: z.string().min(1).max(2500),
  paths: z.array(examPath).min(1).max(12),
  testFile: z.string().regex(/^(?:[\w-]+\/)*[\w-]+\.test\.[cm]?js$/),
  model: z.literal(examModel),
  tokens: z.int().min(1024).max(hostedExamTotalTokens),
}).refine((job) => job.paths.includes(job.testFile) && new Set(job.paths).size === job.paths.length);
export type ExamJob = z.infer<typeof examJob>;
export const localExamJob = examJob.safeExtend({
  tokens: z.int().min(1024).max(localExamTotalTokens),
  budget: localBudgetPolicy.optional(),
});

export type LocalExamJob = z.infer<typeof localExamJob>;

export const claimRequest = z.strictObject({ kind: z.enum(["probe", "execute"]) });
export const reservation = z.strictObject({
  runId: z.uuid(),
  lease: z.uuid(),
  approval: digest,
});
export const claimedJob = reservation.extend({
  kind: z.enum(["probe", "execute"]),
  base: z.string().regex(/^[a-f0-9]{40}$/),
  specHash: digest,
  job: localExamJob,
  deadline: z.int().positive(),
  expires: z.int().positive(),
}).refine(({ kind, job, expires, deadline }) =>
  expires <= deadline && (kind === "execute" || (!job.budget && job.tokens <= hostedExamTotalTokens))
);
export const claimResponse = claimedJob.nullable();
export const heartbeatResponse = z.union([
  z.strictObject({ stop: z.literal(true) }),
  z.strictObject({ stop: z.literal(false), expires: z.int().positive() }),
]);
// A transport probe cannot carry code, a verifier verdict or an Actions identity.
export const probeResult = reservation.extend({
  outcome: z.enum(["acknowledged", "failed"]),
});
export const resultResponse = z.strictObject({ received: z.literal(true) });
export type Reservation = z.infer<typeof reservation>;
export type ProbeResult = z.infer<typeof probeResult>;
export type ClaimedJob = z.infer<typeof claimedJob>;
export interface LocalProbe {
  specHash: string;
  approval: string;
  deadline: number;
  leaseHash?: string;
  expires?: number;
  receipt?: string;
  outcome?: ProbeResult["outcome"];
}

const observed = z.int().nonnegative();
export const localUsage = z.strictObject({
  totalTokens: observed.optional(),
  inputTokens: observed.optional(),
  outputTokens: observed.optional(),
  cachedInputTokens: observed.optional(),
  toolCalls: observed.optional(),
  toolFailures: observed.optional(),
  transportRetries: observed.optional(),
});
const testReport = z.strictObject({
  file: examPath, tests: observed, passed: observed, exitCode: z.int(),
});
const report = z.strictObject({
  message: z.string().min(1).max(1600),
  usage: localUsage,
  base: z.string().regex(/^[a-f0-9]{40}$/),
  specHash: digest,
});
export const localReport = z.discriminatedUnion("kind", [
  report.extend({
    kind: z.literal("done"),
    verification: testReport,
    revision: digest,
    tree: z.string().regex(/^[a-f0-9]{40}$/),
    files: z.array(z.strictObject({
      path: examPath,
      content: z.base64().max(174764),
    })).min(1).max(12),
  }),
  report.extend({
    kind: z.enum(["question", "stuck"]),
    verification: testReport.optional(),
  }),
  report.extend({
    kind: z.literal("interrupted"),
    abortReason: z.literal("invalid_usage").optional(),
    verification: testReport.optional(),
  }),
]);
export const localResult = reservation.extend({ report: localReport, checksum: digest });
export const runnerResult = z.union([probeResult, localResult]);
export type LocalReport = z.infer<typeof localReport>;
export type LocalResult = z.infer<typeof localResult>;
export interface LocalExecution extends Omit<LocalProbe, "outcome"> {
  outcome?: LocalReport["kind"];
  budget?: LocalBudgetPolicy;
  weightedUnits?: number;
  abortReason?: "budget" | "invalid_usage";
  budgetExceeded?: LocalBudgetExceeded;
  source?: string;
}
