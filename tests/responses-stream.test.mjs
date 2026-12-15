import { Buffer } from "node:buffer";
import { once } from "node:events";
import { expect, it } from "vitest";
import { examModel } from "../apps/api/src/actions-exam.ts";
import { observeModelUsage } from "../ops/cloud/model-budget.mjs";
import { createModelRelay } from "../ops/cloud/model-egress.mjs";

const usage = { input_tokens: 100, output_tokens: 20 };
const response = { id: "resp_fixture", object: "response", usage };
const completed = { type: "response.completed", response: { ...response, status: "completed" } };
const failed = { type: "response.failed", response: { ...response, status: "failed" } };
const error = { type: "error", code: "server_error", message: "private-fixture-marker", param: null, sequence_number: 1 };
const limit = 1048576;

function frame(event, lineEnd = "\n") {
  return "event: " + event.type + lineEnd + "data: " + JSON.stringify(event) + lineEnd + lineEnd;
}

async function parse(text, chunkSize) {
  const bytes = Buffer.from(text);
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize ?? bytes.length)
    chunks.push(bytes.subarray(offset, chunkSize ? offset + chunkSize : undefined));
  const result = { usage: [], events: [], bytes: [] };
  for await (const chunk of observeModelUsage(chunks, value => result.usage.push(value),
    (...args) => result.events.push(args))) result.bytes.push(chunk);
  expect(Buffer.concat(result.bytes).equals(bytes)).toBe(true);
  return result;
}

it.each([["LF", "\n"], ["CRLF", "\r\n"], ["CR", "\r"]])(
  "parses %s framing, keepalives, multiline data and UTF-8 split at every byte",
  async (_, end) => {
    const source = [
      "\ufeff: keepalive", "", "event: response.output_text.delta",
      'data: {"type":"response.output_text.delta",', 'data: "delta":"Kø ✨ 漢字"}', "",
      "event: response.completed",
      "data", "data: " + JSON.stringify(completed), "", "data: [DONE]", "", ": keepalive", "", "",
    ].join(end);
    const parsed = await parse(source, 1);
    expect(parsed.usage).toEqual([usage]);
    expect(parsed.events).toEqual([["response.completed", undefined]]);
  },
);

it("uses usage once when error precedes response.failed and supports standalone error and incomplete", async () => {
  const failure = await parse(frame(error) + frame(failed), 9);
  expect(failure.usage).toEqual([usage]);
  expect(failure.events).toEqual([["error", "server_error"], ["response.failed", undefined]]);
  const standalone = await parse(frame(error));
  expect(standalone.events).toEqual([["error", "server_error"]]);
  expect(standalone.usage).toEqual([]);
  const incomplete = await parse(frame({ type: "response.incomplete", response }));
  expect(incomplete.events).toEqual([["response.incomplete", undefined]]);
  expect(incomplete.usage).toEqual([usage]);
});

it("passes large tool and output events through while taking usage only from the terminal envelope", async () => {
  const args = JSON.stringify({ command: "x".repeat(900000) });
  const sequence = [
    { type: "response.created", response: { ...response, usage: null } },
    { type: "response.in_progress", response: { ...response, usage: null } },
    { type: "response.output_item.added", output_index: 0, item: { type: "function_call", id: "fc_fixture" } },
    { type: "response.function_call_arguments.delta", item_id: "fc_fixture", output_index: 0, delta: args },
    { type: "response.function_call_arguments.done", item_id: "fc_fixture", output_index: 0, arguments: args },
    { type: "response.output_text.done", text: "done" },
    completed,
  ].map(event => frame(event)).join("");
  const parsed = await parse(sequence, 16381);
  expect(parsed.usage).toEqual([usage]);
  expect(parsed.events).toEqual([["response.completed", undefined]]);
});

const bad = [
  ["sse-invalid-json", () => "data: {private-fixture-marker\n\n"],
  ["sse-invalid-json", () => "data:\n\n" + frame(completed)],
  ["sse-invalid-utf8", () => Buffer.from([0x64, 0x61, 0x74, 0x61, 0x3a, 0xc3, 0x28])],
  ["sse-invalid-utf8", () => Buffer.from([0x3a, 0xf0, 0x9f])],
  ["sse-invalid-event-type", () => "data: {\"type\":42}\n\n"],
  ["sse-invalid-event-type", () => "data: {\"type\":\"\"}\n\n"],
  ["sse-line-too-large", () => "data: " + "x".repeat(limit) + "\n\n"],
  ["sse-event-too-large", () => ("data: " + "x".repeat(limit / 2) + "\n").repeat(2) + "\n"],
  ["sse-invalid-terminal", () => frame({ type: "response.completed", response: [] })],
  ["sse-duplicate-terminal", () => frame(failed) + frame(failed)],
  ["sse-duplicate-error", () => frame(error) + frame(error)],
  ["sse-conflicting-terminal", () => frame(error) + frame(completed)],
  ["sse-event-after-terminal", () => frame(completed) + frame({ type: "response.output_text.delta", delta: "late" })],
  ["sse-truncated-frame", () => frame(completed).slice(0, -1)],
  ["sse-truncated-frame", () => frame(completed) + "data: {"],
  ["missing-terminal-event", () => ": keepalive\n\n"],
  ["sse-premature-done", () => "data: [DONE]\n\n"],
  ["sse-duplicate-done", () => frame(completed) + "data: [DONE]\n\ndata: [DONE]\n\n"],
  ["sse-event-after-done", () => frame(completed) + "data: [DONE]\n\n" + frame(failed)],
];

it.each(bad)("rejects an unsafe stream with %s", async (code, stream) => {
  await expect(parse(stream(), 32749)).rejects.toMatchObject({ code, message: "Responses stream rejected: " + code });
});

it.each([
  ["paired-failure", frame(error) + frame(failed), "text/event-stream; charset=utf-8", "response-failed", 100, "server_error"],
  ["invalid-json", bad[0][1](), "text/event-stream", "sse-invalid-json", undefined, undefined],
  ["bad-content-type", frame(completed), "application/json", "invalid-stream-content-type", undefined, undefined],
  ["no-body", null, "text/event-stream", "missing-stream-body", undefined, undefined],
  ["missing-usage", frame({ type: "response.completed", response: { ...response, usage: null } }),
    "text/event-stream", "usage-missing", undefined, undefined],
])("keeps the relay fail-closed for %s", async (_, body, contentType, code, input, providerCode) => {
  const reports = [];
  const { server, shutdown } = createModelRelay({
    key: "private-fixture-marker", tokens: 32000, deadline: Date.now() + 10000,
    transport: async url => url.endsWith("/input_tokens")
      ? globalThis.Response.json({ object: "response.input_tokens", input_tokens: 200 })
      : new globalThis.Response(body, { headers: { "content-type": contentType } }),
    report: line => reports.push(line),
  });
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  try {
    const send = () => globalThis.fetch("http://127.0.0.1:" + server.address().port + "/v1/responses", {
      method: "POST", body: JSON.stringify({ input: [], model: examModel, stream: true }),
    });
    await send().then(result => result.text()).catch(() => undefined);
    expect((await send()).status).toBe(429);
    expect(reports.join("\n")).not.toContain("private-fixture-marker");
    expect(JSON.parse(reports[0])).toMatchObject({ phase: code === "usage-missing" ? "complete" : "stream",
      code, blocked: true, httpStatus: 200 });
    expect(JSON.parse(reports[0]).input).toBe(input);
    expect(JSON.parse(reports[0]).providerCode).toBe(providerCode);
  } finally { shutdown(); }
});
