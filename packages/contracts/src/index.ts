import { z } from "zod";

export const islands = [
  {
    id: "planning",
    name: "Planning",
    role: "Research & architecture",
    agent: "Piper",
    color: "#c98949",
  },
  {
    id: "development",
    name: "Development",
    role: "Code & implementation",
    agent: "Bolt",
    color: "#5685b4",
  },
  {
    id: "quality",
    name: "Quality",
    role: "Testing & validation",
    agent: "Iris",
    color: "#9474ae",
  },
  {
    id: "operations",
    name: "Operations",
    role: "Infrastructure & delivery",
    agent: "Relay",
    color: "#598e7b",
  },
] as const;
export const islandId = z.enum([
  "planning",
  "development",
  "quality",
  "operations",
]);
export type IslandId = z.infer<typeof islandId>;
export const agentStatus = z.enum([
  "idle",
  "planning",
  "working",
  "reviewing",
  "blocked",
  "completed",
]);
export type AgentStatus = z.infer<typeof agentStatus>;
const agent = z.object({ agentId: islandId });
const base = z.object({
  version: z.literal(1),
  id: z.uuid(),
  taskId: z.string().min(1),
  runId: z.uuid(),
  timestamp: z.iso.datetime(),
  sequence: z.int().positive(),
});
export const taskInput = z
  .object({ title: z.string().trim().min(1).max(96) })
  .strict();
const variants = {
  "run.activity": agent.extend({ detail: z.string().min(1).max(600) }),
  "task.created": taskInput,
  "task.started": agent,
  "agent.assigned": agent,
  "agent.status_changed": agent.extend({ status: agentStatus }),
  "test.started": agent,
  "test.failed": agent.extend({ reason: z.string().min(1) }),
  "test.passed": agent,
  "approval.required": agent.extend({ reason: z.string().min(1) }),
  "task.completed": agent,
  "task.blocked": agent.extend({ reason: z.string().min(1) }),
} as const;
export type EventType = keyof typeof variants;
type Variant<K extends EventType> = {
  type: K;
  payload: z.infer<(typeof variants)[K]>;
};
export type EventInput = { [K in EventType]: Variant<K> }[EventType];
export type FactoryEvent = z.infer<typeof base> & EventInput;
function variant<K extends EventType>(type: K) {
  return base.extend({ type: z.literal(type), payload: variants[type] });
}
export const eventSchema = z.discriminatedUnion("type", [
  variant("run.activity"),
  variant("task.created"),
  variant("task.started"),
  variant("agent.assigned"),
  variant("agent.status_changed"),
  variant("test.started"),
  variant("test.failed"),
  variant("test.passed"),
  variant("approval.required"),
  variant("task.completed"),
  variant("task.blocked"),
]);
export type RunStatus =
  | "pending"
  | "starting"
  | "running"
  | "verifying"
  | "completed"
  | "cancelled"
  | "failed"
  | "interrupted"
  | "timed_out";
export interface ReviewFile {
  path: string;
  previous?: string;
  status: string;
  patch?: string;
  reason?: string;
}
export interface ReviewSnapshot {
  revision: string;
  base: string;
  target: string;
  tree: string;
  files: ReviewFile[];
  eligible: boolean;
}
export interface ReviewHistory {
  records: {
    revision: string;
    status: string;
    branch: string | null;
    commit_id: string | null;
    checks: { name: string; exit: number | null; detail: string }[];
  }[];
  audit: {
    revision: string;
    status: string;
    occurred: string;
    detail: string;
  }[];
}
const scalar = z.union([
  z.string().max(250),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);
const description = z.string().trim().min(1).max(400);
export const criterionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("human"), description }).strict(),
  z
    .object({
      kind: z.literal("example"),
      description,
      module: z
        .string()
        .max(180)
        .regex(/^(?:[A-Za-z0-9_-]+\/)*[\w-]+\.mjs$/),
      name: z
        .string()
        .max(80)
        .regex(/^[A-Za-z_$][\w$]*$/),
      input: scalar,
      expected: scalar,
    })
    .strict(),
]);
export const feedbackInput = z
  .object({
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    feedback: z.string().trim().min(1).max(1600),
    criteria: z.array(criterionSchema).min(1).max(4),
  })
  .strict();
export type Criterion = z.infer<typeof criterionSchema>;
export type Feedback = z.infer<typeof feedbackInput>;
export interface RevisionEntry {
  revision: string;
  runId: string;
  parent: string | null;
  commit: string;
  created: string;
}
export interface RemoteRun {
  exam?: {
    issueId: string;
    number: number;
    approvalId: string;
    taskId: string;
    title: string;
    instructions: string;
    paths: string[];
    testFile: string;
    model: "gpt-6.2-sol";
    tokens: number;
  };
  approval: string;
  workflowId: number;
  workflowSha: string;
  deadline: number;
  dispatchRequested?: boolean;
  githubId?: number;
  stopped?: "cancelled" | "timed_out";
  revision?: string;
  runnerSeconds?: number;
  examReceiptSha256?: string;
}
export * from "./runner.ts";

export interface Execution {
  local?: import("./runner.ts").LocalExecution;
  probe?: import("./runner.ts").LocalProbe;
  remote?: RemoteRun;
  examResult?: { kind: "done" | "question" | "stuck"; message: string };
  revisionId?: string;
  followUp?: Feedback & {
    parentRunId: string;
    sourceCommit: string;
    depth: number;
  };
  criterionResults?: ("passed" | "failed" | "human")[];
  profile?: "local" | "small" | "architecture";
  budgetPolicy?: "warn" | "cancel";
  softPercent?: number;
  warned?: boolean;
  model?: string;
  effort?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  toolCalls?: number;
  toolFailures?: number;
  transportRetries?: number;
  id: string;
  tokenLimit?: number;
  status: RunStatus;
  requested: string;
  decided?: string;
  decision?: "approved" | "cancelled";
  ended?: string;
  base: string;
  branch?: string;
  worktree?: string;
  threadId?: string;
  turnId?: string;
  files: string[];
  error?: string;
  totalTokens?: number;
  verification?: {
    file: string;
    exitCode: number;
    tests: number;
    passed: number;
  };
}
export const liveInput = taskInput
  .extend({
    tokenLimit: z.number().int().min(1).max(128000).optional(),
    profile: z.enum(["local", "small", "architecture"]).optional(),
    budgetPolicy: z.enum(["warn", "cancel"]).optional(),
    softPercent: z.number().int().min(1).max(100).optional(),
    instructions: z.string().trim().min(1).max(2500),
    testFile: z
      .string()
      .max(180)
      .regex(/^(?:[A-Za-z0-9_-]+\/)*[\w-]+\.test\.[cm]?js$/)
      .optional(),
  })
  .strict();
export * from "./goals.ts";
export interface Task {
  exam?: { issueId: string; number: number; approvalId: string; paths?: string[] };
  goal?: { id: string; revision: string; key: string };
  execution?: {
    retryLimit?: number;
    instructions: string;
    testFile?: string;
    runs: Execution[];
  };
  id: string;
  title: string;
  island: IslandId;
  status: AgentStatus | "queued" | "failed" | "cancelled";
  progress: number;
  retried: boolean;
  created: string;
}
export interface Agent {
  id: IslandId;
  status: AgentStatus;
  taskId: string | null;
}
export interface FactoryState {
  mode: "demo" | "live";
  runnerStatus?: "unavailable" | "ready" | "running" | "blocked";
  paused: boolean;
  runId: string;
  sequence: number;
  tasks: Task[];
  agents: Agent[];
  events: FactoryEvent[];
}
export interface EventSink {
  emit(taskId: string, input: EventInput): void;
}
export interface DemoAgentAdapter {
  readonly mode: "demo";
  step(sink: EventSink, state: FactoryState): void;
}
export interface CodexAppServerAdapter {
  readonly mode: "live";
  run(
    task: Task,
    worktree: string,
    sink: EventSink,
    signal: AbortSignal,
    update: (
      fields: Partial<
        Pick<
          Execution,
          | "examResult"
          | "threadId"
          | "turnId"
          | "totalTokens"
          | "verification"
          | "criterionResults"
          | "status"
          | "model"
          | "effort"
          | "inputTokens"
          | "outputTokens"
          | "cachedInputTokens"
          | "toolCalls"
          | "toolFailures"
          | "transportRetries"
        >
      >,
    ) => void,
  ): Promise<void>;
}
export interface EventStore {
  append(event: FactoryEvent): void;
  after(sequence: number): FactoryEvent[];
  readonly earliest: number;
}
export const statusLabel = {
  failed: "Failed",
  cancelled: "Cancelled",
  idle: "Idle",
  queued: "Queued",
  planning: "Planning",
  working: "Working",
  reviewing: "Reviewing",
  blocked: "Awaiting approval",
  completed: "Completed",
} as const;
