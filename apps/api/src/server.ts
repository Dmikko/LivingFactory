import Fastify from "fastify";
import { z } from "zod";
import { taskInput } from "@factory/contracts";
import { CapacityError, Factory } from "./factory.ts";

export function api(factory = new Factory(), interval = 6500) {
  const app = Fastify({ bodyLimit: 4096 });
  app.addHook("onRequest", async (req, reply) => {
    if (
      req.method === "POST" &&
      req.headers.origin &&
      req.headers.origin !== "http://" + req.headers.host
    ) {
      return reply
        .code(403)
        .send({
          error: "Open the factory in its local workspace to send commands.",
        });
    }
  });
  app.get("/api/health", async () => ({ ok: true, mode: "demo" }));
  app.get("/api/state", async () => factory.state);
  app.post("/api/tasks", async (req, reply) => {
    const input = taskInput.safeParse(req.body);
    if (!input.success)
      return reply
        .code(400)
        .send({ error: "Enter a task title of 1–96 characters." });
    try {
      return reply.code(201).send(factory.create(input.data.title));
    } catch (error) {
      if (error instanceof CapacityError)
        return reply.code(409).send({ error: "The demo task queue is full." });
      throw error;
    }
  });
  app.post("/api/simulation", async (req, reply) => {
    const input = z
      .object({ paused: z.boolean() })
      .strict()
      .safeParse(req.body);
    if (!input.success)
      return reply.code(400).send({ error: "Expected a paused boolean." });
    factory.pause(input.data.paused);
    return { paused: factory.state.paused };
  });
  app.post<{ Params: { id: string } }>(
    "/api/tasks/:id/approve",
    async (req, reply) => {
      if (!factory.approve(req.params.id))
        return reply
          .code(409)
          .send({ error: "This task has no pending approval." });
      return { approved: true };
    },
  );
  const streams = new Set<import("node:http").ServerResponse>();
  app.get("/api/events", (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    const send = (data: string) => {
      if (res.destroyed) return;
      if (res.writableLength > 512 * 1024) {
        res.destroy();
        return;
      }
      res.write(data);
    };
    const [priorRun, priorSequence] = String(
      req.headers["last-event-id"] ?? "",
    ).split("/");
    const cursor = Number(priorSequence);
    let last = factory.state.sequence;
    const events = (from: number) => {
      for (const event of factory.store.after(from))
        send("event: factory-event\ndata: " + JSON.stringify(event) + "\n\n");
    };
    if (
      priorRun === factory.state.runId &&
      Number.isSafeInteger(cursor) &&
      cursor >= factory.store.earliest - 1 &&
      cursor <= last
    )
      events(cursor);
    const snapshot = () => {
      send(
        "id: " +
          factory.state.runId +
          "/" +
          factory.state.sequence +
          "\nevent: snapshot\ndata: " +
          JSON.stringify(factory.state) +
          "\n\n",
      );
    };
    const update = () => {
      events(last);
      last = factory.state.sequence;
      snapshot();
    };
    snapshot();
    factory.listeners.add(update);
    streams.add(res);
    const heartbeat = setInterval(() => send(": heartbeat\n\n"), 15000);
    res.on("close", () => {
      clearInterval(heartbeat);
      factory.listeners.delete(update);
      streams.delete(res);
    });
  });
  const timer = setInterval(() => {
    if (streams.size) factory.tick();
  }, interval);
  timer.unref();
  app.addHook("preClose", async () => {
    clearInterval(timer);
    for (const stream of streams) stream.end();
  });
  return app;
}
