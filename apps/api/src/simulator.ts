import type {
  DemoAgentAdapter,
  AgentStatus,
  EventSink,
  FactoryState,
  IslandId,
  Task,
} from "@factory/contracts";

const BUSY: Record<IslandId, AgentStatus> = {
  planning: "planning",
  development: "working",
  quality: "reviewing",
  operations: "blocked",
};
export class DemoAdapter implements DemoAgentAdapter {
  mode = "demo" as const;
  step(sink: EventSink, state: FactoryState) {
    const available = (id: IslandId) =>
      state.agents.some(
        (a) => a.id === id && (a.status === "idle" || a.status === "completed"),
      );
    const transfer = (t: Task, id: IslandId) => {
      if (t.status !== "queued")
        sink.emit(t.id, {
          type: "agent.status_changed",
          payload: { agentId: t.island, status: "idle" },
        });
      sink.emit(t.id, { type: "agent.assigned", payload: { agentId: id } });
      sink.emit(t.id, {
        type: "agent.status_changed",
        payload: { agentId: id, status: BUSY[id] },
      });
    };
    // Downstream first. Each station accepts at most one piece of work per tick.
    const qa = state.tasks.find((t) => t.status === "reviewing");
    if (qa) {
      if (Number(qa.id.slice(3)) % 3 === 0 && !qa.retried) {
        sink.emit(qa.id, {
          type: "test.failed",
          payload: {
            agentId: "quality",
            reason: "Fixture mismatch in the demo suite",
          },
        });
        sink.emit(qa.id, {
          type: "test.started",
          payload: { agentId: "quality" },
        });
      } else {
        sink.emit(qa.id, {
          type: "test.passed",
          payload: { agentId: "quality" },
        });
        transfer(qa, "operations");
        const payload = {
          agentId: "operations" as const,
          reason: "Approve the simulated release handoff",
        };
        sink.emit(qa.id, { type: "approval.required", payload });
        sink.emit(qa.id, { type: "task.blocked", payload });
      }
    }
    const dev = state.tasks.find((t) => t.status === "working");
    if (dev && available("quality")) {
      transfer(dev, "quality");
      sink.emit(dev.id, {
        type: "test.started",
        payload: { agentId: "quality" },
      });
    }
    const plan = state.tasks.find((t) => t.status === "planning");
    if (plan && available("development")) transfer(plan, "development");
    const next = state.tasks.find((t) => t.status === "queued");
    if (next && available("planning")) {
      sink.emit(next.id, {
        type: "task.started",
        payload: { agentId: "planning" },
      });
      transfer(next, "planning");
    }
  }
}
