import { z } from "zod";

export const examModel = "gpt-6.2-sol";
export const examWallSeconds = 600;
export const examOutputTokens = 8192;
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
  tokens: z.int().min(1024).max(32000),
}).refine((job) => job.paths.includes(job.testFile) && new Set(job.paths).size === job.paths.length);
export type ExamJob = z.infer<typeof examJob>;

export const claimRequest = z.strictObject({ kind: z.literal("probe") });
export const reservation = z.strictObject({
  runId: z.uuid(),
  lease: z.uuid(),
  approval: digest,
});
export const claimedJob = reservation.extend({
  kind: z.literal("probe"),
  base: z.string().regex(/^[a-f0-9]{40}$/),
  specHash: digest,
  job: examJob,
  deadline: z.int().positive(),
  expires: z.int().positive(),
}).refine((value) => value.expires <= value.deadline);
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
