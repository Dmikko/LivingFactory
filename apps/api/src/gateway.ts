import { serviceLogger } from "./cloud-config.ts";
import Fastify from "fastify";
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";

export type GatewayConfig = {
  origin: string;
  api: string;
  core: string;
  coreToken: string;
  runnerProbes?: boolean;
  clientId: string;
  clientSecret: string;
  operatorIds: string[];
};
const random = () => randomBytes(32).toString("base64url");
const hash = (s: string) => createHash("sha256").update(s).digest("base64url");
export function sameSecret(a: string, b: string) {
  return timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
}
const cookie = (name: string, value: string, age: number) =>
  name +
  "=" +
  value +
  "; Path=/; Max-Age=" +
  age +
  "; Secure; HttpOnly; SameSite=Lax";
const sid = "__Host-lf-session",
  flow = "__Host-lf-oauth";
const getCookie = (header: string | undefined, key: string) =>
  header
    ?.split(/;\s*/)
    .find((v) => v.startsWith(key + "="))
    ?.slice(key.length + 1) ?? "";
export function gateway(c: GatewayConfig, transport: typeof fetch = fetch) {
  for (const value of [c.origin, c.api])
    if (new URL(value).origin !== value || !value.startsWith("https://"))
      throw Error("Exact HTTPS origins required.");
  if (
    c.core !== "http://core:8081" &&
    (!c.core.startsWith("https://") || new URL(c.core).origin !== c.core)
  )
    throw Error("Private TLS core origin required.");
  if (
    !c.clientId ||
    !c.clientSecret ||
    c.coreToken.length < 32 ||
    !c.operatorIds.length ||
    c.operatorIds.some((s) => !/^\d+$/.test(s))
  )
    throw Error("Missing gateway configuration.");
  const app = Fastify({
    bodyLimit: c.runnerProbes ? 768 * 1024 : 32768,
    logger: serviceLogger,
  });
  const sessions = new Map<string, number>(),
    attempts = new Map<
      string,
      { state: string; verifier: string; expires: number }
    >(),
    limits = new Map<string, { time: number; count: number }>();
  const streams = new Map<string, Set<() => void>>();
  const end = (key: string) => {
    sessions.delete(key);
    for (const close of streams.get(key) ?? []) close();
    streams.delete(key);
  };
  const sweep = setInterval(() => {
    const t = Date.now();
    for (const [k, v] of sessions) if (v <= t) end(k);
    for (const [k, v] of attempts) if (v.expires <= t) attempts.delete(k);
    for (const [k, v] of limits) if (v.time <= t) limits.delete(k);
  }, 15000);
  sweep.unref();
  app.addHook("onClose", async () => clearInterval(sweep));
  app.addHook("preClose", async () => {
    for (const k of sessions.keys()) end(k);
  });
  const runnerRoute = (method: string, url: string) =>
    c.runnerProbes && method === "POST" && /^\/api\/runner\/(claim|heartbeat|result)$/.test(url);
  app.addHook("onRequest", async (req, reply) => {
    reply
      .header("Cache-Control", "no-store")
      .header("Vary", "Origin")
      .header("X-Content-Type-Options", "nosniff");
    if (req.headers.host !== new URL(c.api).host) return reply.code(403).send();
    const o = req.headers.origin;
    if (o && o !== c.origin) return reply.code(403).send();
    if (o)
      reply
        .header("Access-Control-Allow-Origin", o)
        .header("Access-Control-Allow-Credentials", "true");
    if (req.method === "OPTIONS")
      return reply
        .header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
        .header("Access-Control-Allow-Headers", "Content-Type,Last-Event-ID")
        .code(204)
        .send();
    if (
      req.method === "POST" &&
      ((!runnerRoute(req.method, req.url) && o !== c.origin) ||
        !req.headers["content-type"]?.startsWith("application/json"))
    )
      return reply.code(403).send();
    const route = req.url.split("?")[0],
      limited = route.startsWith("/api/auth/") || req.method === "POST";
    if (limited) {
      const key = req.ip + (route.startsWith("/api/auth/") ? "auth" : "write"),
        t = Date.now();
      let entry = limits.get(key);
      if (!entry || entry.time <= t) {
        entry = { time: t + 60000, count: 0 };
        limits.set(key, entry);
      }
      if (++entry.count > (route.startsWith("/api/auth/") ? 30 : 120))
        return reply.code(429).send();
    }
    if (
      ["/healthz", "/readyz", "/api/auth/login", "/api/auth/callback"].includes(
        route,
      )
    )
      return;
    if (c.runnerProbes && req.url !== "/api/runner/result" &&
        Number(req.headers["content-length"]) > 32768) return reply.code(413).send();
    if (runnerRoute(req.method, req.url)) {
      if (o !== undefined || !req.headers.authorization?.startsWith("Bearer "))
        return reply.code(401).send();
      return;
    }
    const key = hash(getCookie(req.headers.cookie, sid));
    if ((sessions.get(key) ?? 0) <= Date.now())
      return reply
        .code(401)
        .send({ error: "Sign in as an authorized operator." });
  });
  app.get("/healthz", async () => ({ ok: true }));
  app.get("/readyz", async (_, reply) => {
    try {
      const r = await transport(c.core + "/api/ready", {
        headers: { authorization: "Bearer " + c.coreToken },
        signal: AbortSignal.timeout(2500),
      });
      if (r.ok) return { ready: true };
    } catch {
      /* Readiness remains unavailable until the core responds. */
    }
    return reply.code(503).send({ ready: false });
  });
  app.get("/api/auth/login", async (_, reply) => {
    const browser = random(),
      state = random(),
      verifier = random();
    if (attempts.size >= 512) return reply.code(429).send();
    attempts.set(hash(browser), {
      state,
      verifier,
      expires: Date.now() + 300000,
    });
    const query = new URLSearchParams({
      client_id: c.clientId,
      redirect_uri: c.api + "/api/auth/callback",
      state,
      code_challenge: hash(verifier),
      code_challenge_method: "S256",
    });
    return reply
      .header("Set-Cookie", cookie(flow, browser, 300))
      .redirect("https://github.com/login/oauth/authorize?" + query);
  });
  app.get<{ Querystring: { state?: string; code?: string } }>(
    "/api/auth/callback",
    async (req, reply) => {
      const browser = hash(getCookie(req.headers.cookie, flow)),
        a = attempts.get(browser);
      attempts.delete(browser);
      reply.header("Set-Cookie", cookie(flow, "", 0));
      if (
        !a ||
        a.expires < Date.now() ||
        typeof req.query.state !== "string" ||
        !sameSecret(a.state, req.query.state) ||
        typeof req.query.code !== "string" ||
        req.query.code.length > 512
      )
        return reply.code(403).send();
      try {
        const r = await transport(
          "https://github.com/login/oauth/access_token",
          {
            method: "POST",
            headers: {
              Accept: "application/json",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              client_id: c.clientId,
              client_secret: c.clientSecret,
              code: req.query.code,
              code_verifier: a.verifier,
              redirect_uri: c.api + "/api/auth/callback",
            }),
            signal: AbortSignal.timeout(8000),
          },
        );
        const token = (await r.json()).access_token;
        if (!r.ok || typeof token !== "string") return reply.code(403).send();
        const user = await transport("https://api.github.com/user", {
          headers: {
            authorization: "Bearer " + token,
            Accept: "application/vnd.github+json",
          },
          signal: AbortSignal.timeout(8000),
        });
        const identity = await user.json();
        if (
          !user.ok ||
          identity.type !== "User" ||
          !c.operatorIds.includes(String(identity.id))
        )
          return reply
            .code(403)
            .send({ error: "Operator authorization required." });
        const session = random();
        sessions.set(hash(session), Date.now() + 3600000);
        return reply
          .header("Set-Cookie", [
            cookie(flow, "", 0),
            cookie(sid, session, 3600),
          ])
          .redirect(c.origin + "/");
      } catch {
        return reply
          .code(503)
          .send({ error: "GitHub authentication unavailable." });
      }
    },
  );
  app.get("/api/session", async () => ({ operator: true }));
  app.post("/api/logout", async (req, reply) => {
    end(hash(getCookie(req.headers.cookie, sid)));
    return reply
      .header("Set-Cookie", cookie(sid, "", 0))
      .code(204)
      .send();
  });
  app.route({
    method: ["GET", "POST"],
    url: "/api/*",
    handler: async (req, reply) => {
      // Only Core knows the runner secret. Never substitute the operator credential.
      const probe = runnerRoute(req.method, req.url);
      // Forward only canonical operator routes and the three explicit probe paths.
      const path = req.url.split("?")[0];
      const read =
        /^\/api\/(?:(?:state|events)|(?:live|demo)\/(?:state|events|tasks\/[\w-]+\/(?:history|revisions(?:\/compare)?|runs\/[\w-]+\/review(?:\/history)?))|live\/goals(?:\/[\w-]+\/diff)?)$/;
      const write =
        /^\/api\/(?:simulation|tasks(?:\/[\w-]+\/approve)?|live\/(?:tasks(?:\/[\w-]+\/(?:approve|cancel|retry|runs\/[\w-]+\/review(?:\/feedback)?))?|goals(?:\/[\w-]+\/(?:approve|reject|replan|advance|reviewed|cancel|pause|resume))?))$/;
      if (
        (!probe && !(req.method === "GET" ? read : write).test(path)) ||
        /[\\%#]/.test(path)
      )
        return reply.code(404).send();
      const ctl = new AbortController(),
        stop = () => ctl.abort();
      reply.raw.once("close", stop);
      const headers: Record<string, string> = {
        Authorization: probe ? req.headers.authorization! : "Bearer " + c.coreToken,
      };
      if (req.method === "POST") {
        if (!probe) headers.origin = "http://localhost";
        headers["content-type"] = "application/json";
      }
      if (req.headers["last-event-id"])
        headers["last-event-id"] = String(req.headers["last-event-id"]).slice(
          0,
          150,
        );
      const t = setTimeout(stop, probe ? 30000 : 15000);
      try {
        const r = await transport(c.core + req.url, {
          method: req.method,
          headers,
          body: req.method === "POST" ? JSON.stringify(req.body) : undefined,
          redirect: "error",
          signal: ctl.signal,
        });
        clearTimeout(t);
        reply
          .code(r.status)
          .type(r.headers.get("content-type") ?? "application/json");
        if (
          r.headers.get("content-type")?.startsWith("text/event-stream") &&
          r.body
        ) {
          const key = hash(getCookie(req.headers.cookie, sid));
          let set = streams.get(key);
          if (!set) {
            set = new Set();
            streams.set(key, set);
          }
          if (set.size >= 8 || !sessions.has(key)) {
            stop();
            return reply.code(429).send();
          }
          set.add(stop);
          reply.raw.once("close", () => {
            set.delete(stop);
            if (!set.size) streams.delete(key);
          });
          return reply
            .header("X-Accel-Buffering", "no")
            .send(
              Readable.fromWeb(
                r.body as Parameters<typeof Readable.fromWeb>[0],
              ),
            );
        }
        return reply.send(Buffer.from(await r.arrayBuffer()));
      } catch {
        return reply.code(503).send({ error: "Factory core unavailable." });
      } finally {
        clearTimeout(t);
      }
    },
  });
  return app;
}
