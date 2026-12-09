import { Buffer } from "node:buffer";
import http from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { readFileSync } from "node:fs";
import { examModelBudget, observeModelUsage } from "./model-budget.mjs";
const key = readFileSync("/run/secrets/openai_key", "utf8").trim();
const budget = process.env.FACTORY_EXAM_TOKENS
  ? examModelBudget(Number(process.env.FACTORY_EXAM_TOKENS))
  : undefined;
if (!key) throw Error("The model relay credential is empty.");
http
  .createServer(async (req, res) => {
    let admitted = false, usage;
    try {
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
      if (budget) {
        if (!budget.admit(body)) {
          res.writeHead(429).end();
          return;
        }
        admitted = true;
      }
      const ctl = new globalThis.AbortController();
      res.once("close", () => ctl.abort());
      const upstream = await globalThis.fetch(
        "https://api.openai.com/v1/responses",
        {
          method: "POST",
          redirect: "error",
          headers: {
            authorization: "Bearer " + key,
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
          signal: ctl.signal,
        },
      );
      if (budget && !upstream.ok) {
        res.writeHead(upstream.status).end();
        return;
      }
      res.writeHead(upstream.status, {
        "content-type":
          upstream.headers.get("content-type") ?? "application/json",
      });
      if (upstream.body) {
        const source = budget ? observeModelUsage(upstream.body, (value) => { usage = value; }) : upstream.body;
        await pipeline(Readable.from(source), res);
      }
      else res.end();
    } catch {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    } finally {
      if (admitted) console.log(JSON.stringify(budget.finish(usage)));
    }
  })
  .listen(8084, "0.0.0.0");
