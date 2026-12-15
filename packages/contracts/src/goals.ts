import { z } from "zod";
import type { Execution, ReviewHistory } from "./index.ts";
const label = z.string().trim().min(1).max(96);
const prose = z.string().trim().min(1).max(600);
export const goalPath = z
  .string()
  .min(1)
  .max(160)
  .regex(/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/)
  .refine(
    (p) =>
      !/(?:^|\/)(?:node_modules|dist|ops|\.git|\.cache|\.codex|\.agents)(?:\/|$)|(?:^|\/)(?:package(?:-lock)?\.json|AGENTS\.md)$|\.(?:pem|key|pfx|env)$/i.test(
        p,
      ),
    "Restricted goal path",
  );
export const goalInput = z
  .object({
    objective: prose,
    constraints: prose,
    acceptance: prose,
    paths: z.array(goalPath).min(1).max(16),
    tokens: z.number().int().min(1000).max(512000),
    runTokens: z.number().int().min(1000).max(128000),
    maxRuns: z.number().int().min(1).max(10),
    minutes: z.number().int().min(1).max(90),
    internal: z.boolean(),
  })
  .strict();
const key = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const node = z
  .object({
    key,
    title: label,
    deliverable: prose,
    verification: prose,
    testFile: goalPath,
    paths: z.array(goalPath).min(1).max(12),
    dependencies: z.array(key).max(5),
    complexity: z.enum(["small", "complex"]),
  })
  .strict();
export const planShape = z
  .object({
    risk: z.enum(["ordinary", "escalate"]),
    riskReason: prose,
    tasks: z.array(node).min(1).max(6),
  })
  .strict();
export type GoalInput = z.infer<typeof goalInput>;
export type GoalPlan = z.infer<typeof planShape>;
export type PlanNode = GoalPlan["tasks"][number];
export function validatePlan(raw: unknown, input: GoalInput): GoalPlan {
  const plan = planShape.parse(raw),
    tasks = plan.tasks;
  if (tasks.length > input.maxRuns)
    throw Error("Task count exceeds the run budget.");
  const keys = new Set(tasks.map((t) => t.key));
  if (keys.size !== tasks.length) throw Error("Task keys must be unique.");
  for (const t of tasks) {
    if (
      !t.paths.includes(t.testFile) ||
      !/^([\w-]+\/)*[\w-]+\.test\.[cm]?js$/.test(t.testFile) ||
      t.paths.some((p) => !input.paths.includes(p))
    )
      throw Error(
        "Every task needs an in-scope Node test and exact authorized files.",
      );
    if (
      new Set(t.dependencies).size !== t.dependencies.length ||
      t.dependencies.some((k) => !keys.has(k))
    )
      throw Error("Unknown or duplicate dependency.");
  }
  const done = new Set<string>();
  while (done.size < tasks.length) {
    const next = tasks.find(
      (t) => !done.has(t.key) && t.dependencies.every((k) => done.has(k)),
    );
    if (!next) throw Error("Cyclic task dependencies.");
    done.add(next.key);
  }
  return {
    ...plan,
    tasks: [...done].map((k) => tasks.find((t) => t.key === k)!),
  };
}
export type Usage = Pick<
  Execution,
  | "inputTokens"
  | "cachedInputTokens"
  | "outputTokens"
  | "toolCalls"
  | "totalTokens"
  | "transportRetries"
  | "threadId"
  | "turnId"
  | "model"
>;
export type GoalStep = {
  promotionApproval?: string;
  key: string;
  taskId: string;
  status:
    | "queued"
    | "running"
    | "verifying"
    | "verified"
    | "complete"
    | "backoff"
    | "blocked";
  base?: string;
  revision?: string;
  candidate?: string;
  retryAt?: number;
  diagnostics: string[];
  checks: ReviewHistory["records"][number]["checks"];
};
export type Goal = {
  id: string;
  created: string;
  base: string;
  head: string;
  branch: string;
  input: GoalInput;
  status:
    | "planning"
    | "review"
    | "rejected"
    | "running"
    | "paused"
    | "blocked"
    | "cancelled"
    | "completed";
  plans: {
    revision: string;
    plan: GoalPlan;
    feedback: string;
    profiles: { small: "local" | "small"; complex: "architecture" | "local" };
  }[];
  planning: { started: string; ended?: string; usage: Usage }[];
  approved?: string;
  deadline?: number;
  reviewed?: { commit: string; at: string };
  steps: GoalStep[];
  error?: string;
  log: { at: string; detail: string }[];
};
