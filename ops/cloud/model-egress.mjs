import { Buffer } from "node:buffer";
import http from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { readFileSync } from "node:fs";
const key = readFileSync("/run/secrets/openai_key", "utf8").trim();
http
  .createServer(async (req, res) => {
    try {
      if (req.method !== "POST" || req.url !== "/v1/responses") {
        res.writeHead(403).end();
        return;
      }
      const chunks = [];
      let bytes = 0;
      for await (const part of req) {
        bytes += part.length;
        if (bytes > 8388608) {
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
      res.writeHead(upstream.status, {
        "content-type":
          upstream.headers.get("content-type") ?? "application/json",
      });
      if (upstream.body) await pipeline(Readable.fromWeb(upstream.body), res);
      else res.end();
    } catch {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    }
  })
  .listen(8084, "0.0.0.0");
