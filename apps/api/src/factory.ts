import { randomUUID } from "node:crypto";
import { eventSchema, islands, taskInput } from "@factory/contracts";
import type {
  EventInput,
  EventStore,
  FactoryEvent,
  FactoryState,
  Task,
} from "@factory/contracts";
import { DemoAdapter } from "./simulator.ts";
export class CapacityError extends Error {}

export class RingStore implements EventStore {
  private events: FactoryEvent[] = [];
  constructor(privateLimit = 256) {
    this.limit = privateLimit;
  }
  private readonly limit: number;
  get earliest() {
    return this.events[0]?.sequence ?? 1;
  }
  append(event: FactoryEvent) {
    this.events.push(event);
    if (this.events.length > this.limit) this.events.shift();
  }
  after(sequence: number) {
    return this.events.filter((e) => e.sequence > sequence);
  }
}
export class Factory {
  readonly state: FactoryState = {
    mode: "demo",
    paused: false,
    runId: randomUUID(),
    sequence: 0,
    tasks: [],
    agents: islands.map((i) => ({ id: i.id, status: "idle", taskId: null })),
    events: [],
  };
  readonly store: EventStore;
  private counter = 0;
  private adapter = new DemoAdapter();
  listeners = new Set<() => void>();
  constructor(seed = true, store: EventStore = new RingStore()) {
    this.store = store;
    if (seed) {
      this.create("Prepare release checklist");
      for (let i = 0; i < 4; i++) this.tick();
      this.approve("LF-001");
      this.create("Publish component library");
      this.tick();
      this.create("Verify event contracts");
      this.tick();
      this.create("Build task inspector");
      this.tick();
      this.create("Map workspace requirements");
      this.tick();
    }
  }
  emit(taskId: string, input: EventInput) {
    const event = eventSchema.parse({
      ...input,
      id: randomUUID(),
      version: 1,
      taskId,
      runId: this.state.runId,
      timestamp: new Date().toISOString(),
      sequence: this.state.sequence + 1,
    }) as FactoryEvent;
    this.state.sequence = event.sequence;
    this.store.append(event);
    if (event.type === "task.created") {
      this.state.tasks.push({
        id: taskId,
        title: event.payload.title,
        island: "planning",
        status: "queued",
        progress: 0,
        retried: false,
        created: event.timestamp,
      });
      return;
    }
    const t = this.state.tasks.find((t) => t.id === taskId)!;
    const a = this.state.agents.find((a) => a.id === event.payload.agentId)!;
    if (event.type === "agent.assigned") {
      t.island = a.id;
      a.taskId = t.id;
    }
    if (event.type === "agent.status_changed") {
      const status = event.payload.status;
      a.status = status;
      if (status === "idle") a.taskId = null;
      else {
        t.status = status;
        t.progress = {
          planning: 18,
          working: 48,
          reviewing: 72,
          blocked: 90,
          completed: 100,
        }[status];
      }
    }
    if (event.type === "test.failed") t.retried = true;
    if (event.type === "task.completed") {
      t.status = "completed";
      t.progress = 100;
    }
  }
  private notify() {
    this.state.events = this.store.after(0);
    for (const listener of this.listeners) listener();
  }
  restore(snapshot: FactoryState) {
    Object.assign(this.state, snapshot);
    for (const event of snapshot.events) this.store.append(event);
    this.counter = Math.max(
      0,
      ...snapshot.tasks.map((task) => Number(task.id.slice(3))),
    );
  }
  create(title: string): Task {
    const input = taskInput.parse({ title });
    if (this.state.tasks.length >= 80) {
      const old = this.state.tasks.findIndex(
        (t) =>
          t.status === "completed" &&
          !this.state.agents.some((a) => a.taskId === t.id),
      );
      if (old < 0) throw new CapacityError("Task capacity reached");
      this.state.tasks.splice(old, 1);
    }
    const id = "LF-" + String(++this.counter).padStart(3, "0");
    this.emit(id, { type: "task.created", payload: input });
    this.notify();
    return this.state.tasks.at(-1)!;
  }
  approve(id: string) {
    if (!this.state.tasks.some((t) => t.id === id && t.status === "blocked"))
      return false;
    if (this.state.agents.find((a) => a.id === "operations")?.taskId === id)
      this.emit(id, {
        type: "agent.status_changed",
        payload: { agentId: "operations", status: "completed" },
      });
    this.emit(id, {
      type: "task.completed",
      payload: { agentId: "operations" },
    });
    this.notify();
    return true;
  }
  pause(value: boolean) {
    this.state.paused = value;
    this.notify();
  }
  tick() {
    if (this.state.paused) return;
    const before = this.state.sequence;
    this.adapter.step(this, this.state);
    if (before !== this.state.sequence) this.notify();
  }
}
