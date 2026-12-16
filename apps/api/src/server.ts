import {
  claimRequest, claimResponse, reservation, heartbeatResponse, runnerResult, resultResponse,
} from "@factory/contracts";
import { sameSecret } from "./gateway.ts";
import { serviceLogger } from "./cloud-config.ts";
import { Goals } from "./goals.ts";
import { goalInput } from "@factory/contracts";
import Fastify from "fastify";
import { Reviews } from "./reviews.ts";
import { retainRevision, revisionList } from "./revision.ts";
import { ReviewError } from "./revision.ts";
import { z } from "zod";
import { feedbackInput, liveInput, taskInput } from "@factory/contracts";
import { CapacityError, Factory } from "./factory.ts";

import { Conflict, LiveFactory, runnerUnavailable } from "./live.ts";
import type { Ledger } from "./ledger.ts";
export function api(
  factory = new Factory(),
  interval = 6500,
  durable?: { live: LiveFactory; ledger: Ledger },
  privateToken?: string,
  runnerToken?: string,
  execution = false,
) {
  const app = Fastify({
    bodyLimit: 4096,
    logger: privateToken ? serviceLogger : false,
  });
  if (runnerToken !== undefined) {
    if (!durable || !/^[A-Za-z0-9_-]{32,128}$/.test(runnerToken) ||
        sameSecret(runnerToken, privateToken ?? ""))
      throw Error("A separate runner credential and durable Core are required.");
    const { live } = durable;
    live.probesEnabled = !execution;
    live.localEnabled = execution;
    app.post("/api/runner/claim", async (req, reply) => {
      if (!claimRequest.safeParse(req.body).success) return reply.code(400).send();
      try {
        return claimResponse.parse(live.claimProbe(claimRequest.parse(req.body).kind));
      } catch (error) {
        if (error instanceof Conflict) return reply.code(409).send();
        throw error;
      }
    });
    app.post("/api/runner/heartbeat", async (req, reply) => {
      const input = reservation.safeParse(req.body);
      if (!input.success) return reply.code(400).send();
      return heartbeatResponse.parse(live.heartbeat(input.data));
    });
    app.post("/api/runner/result", { bodyLimit: 768 * 1024 }, async (req, reply) => {
      const input = runnerResult.safeParse(req.body);
      if (!input.success) return reply.code(400).send();
      try {
        if ("report" in input.data) await live.receiveLocal(input.data);
        else live.receiveProbe(input.data);
        return resultResponse.parse({ received: true });
      } catch {
        return reply.code(409).send({ error: "Local result rejected." });
      }
    });
  }
  app.addHook("onRequest", async (req, reply) => {
    if (req.routeOptions.url?.startsWith("/api/runner/")) {
      reply.header("Cache-Control", "no-store");
      if (!runnerToken || req.url !== req.routeOptions.url || req.method !== "POST" || req.headers.origin !== undefined ||
          !sameSecret(req.headers.authorization ?? "", "Bearer " + runnerToken))
        return reply.code(401).send();
      return;
    }
    if (privateToken) {
      if (
        !sameSecret(req.headers.authorization ?? "", "Bearer " + privateToken)
      )
        return reply.code(401).send();
    } else if (
      !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(req.headers.host ?? "")
    )
      return reply.code(403).send({ error: "Local access only." });
    if (
      req.url.startsWith("/api/live/") &&
      req.method === "POST" &&
      (!req.headers.origin ||
        !req.headers["content-type"]?.startsWith("application/json"))
    )
      return reply
        .code(403)
        .send({ error: "Open the local Hub to send Live commands." });
    if (
      req.method === "POST" &&
      req.headers.origin &&
      req.headers.origin !==
        (privateToken ? "http://localhost" : "http://" + req.headers.host)
    ) {
      return reply.code(403).send({
        error: "Open the factory in its local workspace to send commands.",
      });
    }
  });
  app.get("/api/health", async () => ({ ok: true, mode: "demo" }));
  app.get("/api/ready", async () => {
    durable?.ledger.db.prepare("SELECT 1 AS ok").get();
    return { ready: true };
  });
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
  const subscribe = (path: string, source: Factory | LiveFactory) =>
    app.get(path, (req, reply) => {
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
      let last = source.state.sequence;
      const events = (from: number) => {
        for (const event of source.store.after(from))
          send("event: factory-event\ndata: " + JSON.stringify(event) + "\n\n");
      };
      if (
        priorRun === source.state.runId &&
        Number.isSafeInteger(cursor) &&
        cursor >= source.store.earliest - 1 &&
        cursor <= last
      )
        events(cursor);
      const snapshot = () => {
        send(
          "id: " +
            source.state.runId +
            "/" +
            source.state.sequence +
            "\nevent: snapshot\ndata: " +
            JSON.stringify(source.state) +
            "\n\n",
        );
      };
      const update = () => {
        events(last);
        last = source.state.sequence;
        snapshot();
      };
      snapshot();
      source.listeners.add(update);
      streams.add(res);
      const heartbeat = setInterval(() => send(": heartbeat\n\n"), 15000);
      res.on("close", () => {
        clearInterval(heartbeat);
        source.listeners.delete(update);
        streams.delete(res);
      });
    });
  subscribe("/api/events", factory);
  let reviews: Reviews | undefined;
  let goals: Goals | undefined;
  if (durable) {
    const { live, ledger } = durable;
    const review = new Reviews(ledger, live.repo);
    reviews = review;
    const scheduler = new Goals(ledger, live);
    goals = scheduler;
    scheduler.start();
    const managed = (id: string) => {
      const task = live.state.tasks.find((t) => t.id === id);
      if (task?.exam)
        throw new Conflict("GitHub approval controls this exam task.");
      if (task?.goal)
        throw new Conflict(
          "This task is authorized through its goal. Use the goal controls.",
        );
    };
    app.get("/api/live/goals", async () => scheduler.list());
    app.post("/api/live/goals", { bodyLimit: 8192 }, async (req, reply) => {
      const input = goalInput.safeParse(req.body);
      if (!input.success)
        return reply.code(400).send({
          error:
            "Enter the objective, scope, exact allowed paths, acceptance criteria and valid budgets.",
        });
      return reply.code(201).send(await scheduler.create(input.data));
    });
    app.get<{ Params: { id: string } }>(
      "/api/live/goals/:id/diff",
      async (req) => scheduler.diff(req.params.id),
    );
    app.post<{ Params: { id: string; action: string } }>(
      "/api/live/goals/:id/:action",
      async (req, reply) => {
        const input = z
          .object({
            revision: z.string().max(64),
            feedback: z.string().max(600).optional(),
          })
          .strict()
          .safeParse(req.body);
        if (!input.success)
          return reply
            .code(400)
            .send({ error: "Select the exact plan revision." });
        return scheduler.command(
          req.params.id,
          req.params.action,
          input.data.revision,
          input.data.feedback,
        );
      },
    );

    const endpoint = "/api/live/tasks/:id/runs/:runId/review";
    const lookup = (params: { id: string; runId: string }) => {
      const run = live.state.tasks
        .find((t) => t.id === params.id)
        ?.execution?.runs.find((r) => r.id === params.runId);
      if (
        !run ||
        (run.status !== "completed" &&
          !(run.status === "failed" && run.revisionId))
      )
        throw new ReviewError("Completed Live run required.");
      return run;
    };
    app.setErrorHandler((e, _, reply) => {
      if (e instanceof ReviewError || e instanceof Conflict)
        return reply.code(409).send({ error: e.message });
      return reply
        .code(
          typeof e === "object" &&
            e &&
            "statusCode" in e &&
            typeof e.statusCode === "number"
            ? e.statusCode
            : 500,
        )
        .send({ error: "Request could not be completed." });
    });
    type Params = { id: string; runId: string };
    app.get<{ Params: Params; Querystring: { current?: string } }>(
      endpoint,
      async (req) => {
        const run = lookup(req.params),
          s = await review.open(run, req.query.current === "1");
        if (
          live.executionAvailable &&
          s.eligible &&
          (!run.revisionId || s.tree === (await review.open(run, false)).tree)
        )
          await retainRevision(ledger, live.repo, req.params.id, run, s);
        return s;
      },
    );
    app.get<{ Params: Params }>(endpoint + "/history", async (req) =>
      review.history(lookup(req.params).id),
    );
    app.post<{ Params: Params }>(
      endpoint + "/feedback",
      { bodyLimit: 32768 },
      async (req, reply) => {
        managed(req.params.id);
        const input = feedbackInput.safeParse(req.body);
        if (!input.success)
          return reply
            .code(400)
            .send({ error: "Enter feedback and valid acceptance criteria." });
        const run = lookup(req.params);
        const retained = ledger.db
          .prepare(
            "SELECT snapshot FROM revisions WHERE revision=? AND task_id=? AND run_id=?",
          )
          .get(input.data.revision, req.params.id, run.id);
        const s = retained
          ? (JSON.parse(
              String(retained.snapshot),
            ) as import("@factory/contracts").ReviewSnapshot)
          : await review.open(run, false);
        if (s.revision !== input.data.revision || !s.eligible)
          throw new ReviewError(
            "The feedback revision is stale or incomplete.",
          );
        const commit = await retainRevision(
          ledger,
          live.repo,
          req.params.id,
          run,
          s,
        );
        review.canRequest(run);
        return live.followUp(req.params.id, run, input.data, commit);
      },
    );
    app.get<{ Params: { id: string } }>(
      "/api/live/tasks/:id/revisions",
      (req) => Promise.resolve(revisionList(ledger, req.params.id)),
    );
    app.get<{
      Params: { id: string };
      Querystring: { from: string; to: string };
    }>("/api/live/tasks/:id/revisions/compare", async (req, reply) => {
      const query = z
        .object({
          from: z.string().regex(/^[a-f0-9]{64}$/),
          to: z.string().regex(/^[a-f0-9]{64}$/),
        })
        .strict()
        .safeParse(req.query);
      if (!query.success)
        return reply.code(400).send({ error: "Select two revision IDs." });
      return review.compare(req.params.id, query.data.from, query.data.to);
    });
    app.post<{ Params: Params }>(endpoint, async (req, reply) => {
      managed(req.params.id);
      const body = z
        .object({
          revision: z.string().regex(/^[0-9a-f]{64}$/),
          action: z.enum([
            "approved",
            "rejected",
            "changes_requested",
            "integrate",
          ]),
        })
        .strict()
        .safeParse(req.body);
      if (!body.success)
        return reply
          .code(400)
          .send({ error: "Choose a decision and a reviewed revision." });
      const run = lookup(req.params),
        { action, revision } = body.data;
      if (action === "integrate" && !live.executionAvailable)
        throw new Conflict(runnerUnavailable);
      if (action === "changes_requested")
        return reply.code(400).send({
          error:
            "Submit feedback and acceptance criteria through the feedback editor.",
        });
      return action === "integrate"
        ? review.integrate(run, revision)
        : review.decide(run, revision, action);
    });
    subscribe("/api/live/events", live);
    app.get("/api/live/state", async () => live.state);
    for (const mode of ["live", "demo"] as const) {
      app.get<{ Params: { id: string }; Querystring: { before?: string } }>(
        "/api/" + mode + "/tasks/:id/history",
        async (req, reply) => {
          const before = Number(req.query.before ?? Number.MAX_SAFE_INTEGER);
          if (!Number.isSafeInteger(before) || before < 1)
            return reply.code(400).send({ error: "Invalid history cursor." });
          return ledger.history(mode, req.params.id, before);
        },
      );
    }
    app.post("/api/live/tasks", async (req, reply) => {
      const input = liveInput.safeParse(req.body);
      if (!input.success)
        return reply.code(400).send({
          error:
            "Enter instructions and a repository-relative Node test filename, or leave verification empty.",
        });
      return reply.code(201).send(await live.create(input.data));
    });
    app.post<{ Params: { id: string; action: string } }>(
      "/api/live/tasks/:id/:action",
      async (req, reply) => {
        const { id, action } = req.params;
        try {
          const task = live.state.tasks.find((t) => t.id === id);
          if (action !== "cancel" || (task?.exam && !task.execution?.runs.at(-1)?.remote?.exam && !task.execution?.runs.at(-1)?.probe && !task.execution?.runs.at(-1)?.local))
            managed(id);
          if (action === "approve") {
            const data = z.object({ runId: z.uuid() }).safeParse(req.body);
            if (!data.success)
              return reply
                .code(400)
                .send({ error: "The exact run ID is required." });
            live.approve(id, data.data.runId);
          } else if (action === "cancel") live.cancel(id);
          else if (action === "retry") {
            const body = z
              .object({
                tokenLimit: z.number().int().min(1).max(128000).optional(),
              })
              .strict()
              .safeParse(req.body);
            if (!body.success)
              return reply
                .code(400)
                .send({ error: "Choose a token threshold of 1�128,000." });
            live.retry(id, body.data.tokenLimit);
          } else return reply.code(404).send();
          return reply.code(202).send({ accepted: true });
        } catch (e) {
          if (e instanceof Conflict)
            return reply.code(409).send({ error: e.message });
          throw e;
        }
      },
    );
  }
  const timer = setInterval(() => {
    if (factory.listeners.size > (durable ? 1 : 0)) factory.tick();
  }, interval);
  timer.unref();
  app.addHook("preClose", async () => {
    clearInterval(timer);
    for (const stream of streams) stream.end();
    await goals?.close();
    await durable?.live.close();
    await reviews?.close();
    durable?.ledger.db.close();
  });
  return app;
}
