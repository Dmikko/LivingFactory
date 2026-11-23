import { describe, it, expect } from "vitest";
import { eventSchema } from "@factory/contracts";
import { Factory, RingStore } from "../apps/api/src/factory.ts";
import { api } from "../apps/api/src/server.ts";

describe("demo factory", () => {
  it("uses the same deterministic transitions for repeated runs", () => {
    function run() {
      const f = new Factory(false);
      for (const title of ["First", "Second", "Third"]) f.create(title);
      for (let i = 0; i < 10; i++) f.tick();
      expect(f.state.tasks.every((t) => t.status === "blocked")).toBe(true);
      expect(
        f.state.events.filter((e) => e.type === "test.failed"),
      ).toHaveLength(1);
      for (const t of f.state.tasks) {
        expect(f.approve(t.id)).toBe(true);
        expect(f.approve(t.id)).toBe(false);
      }
      expect(f.state.tasks.every((t) => t.progress === 100)).toBe(true);
      expect(
        f.state.events.every((e) => eventSchema.safeParse(e).success),
      ).toBe(true);
      expect(new Set(f.state.events.map((e) => e.id)).size).toBe(
        f.state.sequence,
      );
      expect(f.state.events.map((e) => e.sequence)).toEqual(
        Array.from({ length: f.state.sequence }, (_, i) => i + 1),
      );
      return f.state.events.map(({ type, payload, taskId }) => ({
        type,
        payload,
        taskId,
      }));
    }
    expect(run()).toEqual(run());
  });
  it("pauses execution and bounds retained history", () => {
    const f = new Factory(false, new RingStore(4));
    f.pause(true);
    f.create("Demo");
    f.tick();
    expect(f.state.tasks[0].progress).toBe(0);
    f.pause(false);
    for (let i = 0; i < 6; i++) f.tick();
    expect(f.store.after(0)).toHaveLength(4);
    expect(f.store.after(f.state.sequence)).toEqual([]);
    expect(f.store.earliest).toBe(f.state.sequence - 3);
  });
  it("rejects mismatched event payloads", () => {
    const f = new Factory(false);
    f.create("Demo");
    expect(
      eventSchema.safeParse({ ...f.state.events[0], type: "test.failed" })
        .success,
    ).toBe(false);
  });
  it("enforces capacity without dropping open tasks", () => {
    const f = new Factory(false);
    for (let i = 0; i < 80; i++) f.create("Task " + i);
    expect(() => f.create("Overflow")).toThrow("capacity");
    for (let i = 0; i < 4; i++) f.tick();
    f.approve("LF-001");
    f.tick();
    f.create("Next");
    expect(f.state.tasks).toHaveLength(80);
    expect(f.state.tasks.find((t) => t.id === "LF-001")).toBeUndefined();
  });
  it("exposes health, validates commands and rejects duplicate approval", async () => {
    const app = api(new Factory());
    try {
      expect((await app.inject("/api/health")).json()).toEqual({
        ok: true,
        mode: "demo",
      });
      for (const title of ["  ", "a".repeat(97)])
        expect(
          (
            await app.inject({
              method: "POST",
              url: "/api/tasks",
              payload: { title },
            })
          ).statusCode,
        ).toBe(400);
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/simulation",
            payload: { paused: "false" },
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/tasks",
            payload: { title: "  Hello  " },
          })
        ).json().title,
      ).toBe("Hello");
      expect(
        (await app.inject({ method: "POST", url: "/api/tasks/LF-002/approve" }))
          .statusCode,
      ).toBe(200);
      expect(
        (await app.inject({ method: "POST", url: "/api/tasks/LF-002/approve" }))
          .statusCode,
      ).toBe(409);
    } finally {
      await app.close();
    }
  });
});
