import { Buffer } from "node:buffer";
import http from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { examWallSeconds } from "../../apps/api/src/actions-exam.ts";
import { examModelBudget, observeModelUsage, reportedModelUsage, ResponsesStreamError } from "./model-budget.mjs";
import { readProviderErrorCode, safeProviderCode } from "./model-diagnostics.mjs";

const provider = "https://api.openai.com/v1/responses";
const countFields = ["model", "input", "instructions", "tools", "tool_choice",
  "parallel_tool_calls", "reasoning", "text", "truncation", "personality"];

export function createModelRelay({ key, tokens, deadline, transport = globalThis.fetch, report = console.log }) {
  if (!key) throw Error("The model relay credential is empty.");
  if ((tokens === undefined) !== (deadline === undefined))
    throw Error("Exam relay requires both a token budget and an absolute deadline.");
  if (tokens !== undefined && (!Number.isSafeInteger(deadline) || deadline <= Date.now() ||
      deadline - Date.now() > examWallSeconds * 1000))
    throw Error("Invalid or expired exam relay deadline.");
  const budget = tokens === undefined ? undefined : examModelBudget(tokens);
  const expiry = new globalThis.AbortController();
  const expired = () => expiry.signal.aborted || (budget && Date.now() >= deadline);
  let observedRequests = 0, rejectedReports = 0;
  let aggregate = { requests: 0, blocked: false };
  const server = http.createServer(async (req, res) => {
    let admitted = false, countFailed = false, streamFailed = false, usage;
    let phase = "request", code = "invalid-request", httpStatus, providerCode;
    try {
      if (expired()) {
        code = "deadline";
        res.writeHead(408).end();
        return;
      }
      if (req.method !== "POST" || req.url !== "/v1/responses") {
        res.writeHead(403).end();
        return;
      }
      const chunks = [];
      let bytes = 0;
      for await (const part of req) {
        bytes += part.length;
        if (bytes > (budget ? 163840 : 8388608)) {
          res.writeHead(413).end();
          return;
        }
        chunks.push(part);
      }
      const safeTool = (t) =>
        t?.type === "function" ||
        t?.type === "custom" ||
        (t?.type === "namespace" &&
          Array.isArray(t.tools) &&
          t.tools.every((v) => v?.type === "function" || v?.type === "custom"));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (
        !Array.isArray(body.tools ?? []) ||
        (body.tools ?? []).some((t) => !safeTool(t)) ||
        body.background ||
        body.previous_response_id
      ) {
        res.writeHead(403).end();
        return;
      }
      body.store = false;
      const ctl = new globalThis.AbortController();
      res.once("close", () => ctl.abort());
      const signal = globalThis.AbortSignal.any([ctl.signal, expiry.signal]);
      const send = (url, data) => transport(url, {
        method: "POST",
        redirect: "error",
        headers: { authorization: "Bearer " + key, "content-type": "application/json" },
        body: JSON.stringify(data),
        signal,
      });
      if (budget) {
        phase = "budget";
        if (expired()) {
          code = "deadline";
          res.writeHead(408).end();
          return;
        }
        if (body.access_programs || (body.reasoning?.mode && body.reasoning.mode !== "standard") ||
          !budget.admit(body)) {
          code = "admission-denied";
          res.writeHead(429).end();
          return;
        }
        admitted = true;
        countFailed = true;
        phase = "token-count";
        code = "upstream-transport";
        const request = Object.fromEntries(countFields.filter((field) => Object.hasOwn(body, field))
          .map((field) => [field, body[field]]));
        const counting = await send(provider + "/input_tokens", request);
        if (!counting.ok) {
          code = "upstream-http";
          httpStatus = counting.status;
          providerCode = await readProviderErrorCode(counting);
          throw Error("Exam token count unavailable.");
        }
        code = "invalid-count";
        const count = await counting.json();
        if (count.object !== "response.input_tokens") throw Error("Invalid exam token count response.");
        if (expired()) {
          code = "deadline";
          res.writeHead(408).end();
          return;
        }
        signal.throwIfAborted();
        const max = budget.reserve(count.input_tokens);
        countFailed = false;
        if (max === undefined) {
          phase = "budget";
          code = "token-budget-exhausted";
          res.writeHead(429).end();
          return;
        }
        body.max_output_tokens = max;
      }
      if (expired()) {
        code = "deadline";
        res.writeHead(408).end();
        return;
      }
      signal.throwIfAborted();
      phase = "provider";
      code = "upstream-transport";
      const upstream = await send(provider, body);
      if (budget && !upstream.ok) {
        code = "upstream-http";
        httpStatus = upstream.status;
        providerCode = await readProviderErrorCode(upstream);
        res.writeHead(upstream.status).end();
        return;
      }
      phase = "stream";
      code = "missing-terminal-event";
      httpStatus = upstream.status;
      const contentType = upstream.headers.get("content-type") ?? "application/json";
      if (budget && !upstream.body) throw new ResponsesStreamError("missing-stream-body");
      if (budget && contentType.split(";")[0].trim().toLowerCase() !== "text/event-stream") {
        void upstream.body?.cancel().catch(() => undefined);
        throw new ResponsesStreamError("invalid-stream-content-type");
      }
      res.writeHead(upstream.status, { "content-type": contentType });
      if (upstream.body) {
        const source = budget ? observeModelUsage(upstream.body, (value) => { usage = value; }, (kind, errorCode) => {
          if (kind === "response.completed") {
            phase = "complete";
            code = "ok";
          } else {
            code = kind === "response.failed" ? "response-failed" :
              kind === "response.incomplete" ? "response-incomplete" : "stream-error";
            providerCode = safeProviderCode(errorCode) ?? providerCode;
            streamFailed = kind !== "response.incomplete";
          }
        }) : upstream.body;
        await pipeline(Readable.from(source), res);
      }
      else res.end();
    } catch (error) {
      if (budget && (phase === "stream" || phase === "complete")) {
        phase = "stream";
        streamFailed = true;
        code = error instanceof ResponsesStreamError ? error.code : "interrupted-stream";
      }
      if (expired()) code = "deadline";
      if (!res.headersSent) res.writeHead(expired() ? 408 : 502).end();
      else if (budget) res.destroy();
      else res.end();
    } finally {
      if (admitted) {
        if (reportedModelUsage(usage)) observedRequests++;
        const { input, output, requests, blocked } = budget.finish(usage, countFailed || streamFailed);
        aggregate = { requests, blocked, ...(observedRequests ? { input, output } : {}) };
        if (code === "ok" && blocked) code = reportedModelUsage(usage) ? "usage-overrun" : "usage-missing";
      }
      if (budget && (admitted || (req.method === "POST" && rejectedReports++ < 16)))
        report(JSON.stringify({ source: "exam-model-relay", phase, code, httpStatus, providerCode, ...aggregate, observedRequests }));
    }
  });
  let timer;
  const shutdown = () => {
    expiry.abort();
    globalThis.clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  };
  if (budget) {
    timer = globalThis.setTimeout(shutdown, Math.max(0, deadline - Date.now()));
    timer.unref();
  }
  server.once("close", () => globalThis.clearTimeout(timer));
  return { server, shutdown };
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const { FACTORY_EXAM_TOKENS, FACTORY_EXAM_DEADLINE } = process.env;
  const { server, shutdown } = createModelRelay({
    key: readFileSync("/run/secrets/openai_key", "utf8").trim(),
    tokens: FACTORY_EXAM_TOKENS === undefined ? undefined : Number(FACTORY_EXAM_TOKENS),
    deadline: FACTORY_EXAM_DEADLINE === undefined ? undefined : Number(FACTORY_EXAM_DEADLINE),
  });
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.once(signal, shutdown);
  server.listen(8084, "0.0.0.0");
}
