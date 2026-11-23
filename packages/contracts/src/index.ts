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
export interface Task {
  id: string;
  title: string;
  island: IslandId;
  status: AgentStatus | "queued";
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
  mode: "demo";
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
    task: Pick<Task, "id" | "title">,
    sink: EventSink,
    signal: AbortSignal,
  ): Promise<{
    threadId: string;
    turnId: string;
    usage?: { inputTokens: number; outputTokens: number };
  }>;
}
export interface EventStore {
  append(event: FactoryEvent): void;
  after(sequence: number): FactoryEvent[];
  readonly earliest: number;
}
export const statusLabel = {
  idle: "Idle",
  queued: "Queued",
  planning: "Planning",
  working: "Working",
  reviewing: "Reviewing",
  blocked: "Awaiting approval",
  completed: "Completed",
} as const;
