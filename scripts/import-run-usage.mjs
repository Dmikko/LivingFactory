import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { Ledger } from "../apps/api/src/ledger.ts";

// Offline, operator-selected first-turn transcript. Only validated counters enter the ledger.
const [database, runId, transcript] = process.argv.slice(2);
if (!database || !runId || !transcript)
  throw Error("Expected database, run ID and local Codex session file.");
const ledger = new Ledger(database);
try {
  const state = ledger.load("live");
  const run = state?.tasks
    .flatMap((t) => t.execution?.runs ?? [])
    .find((r) => r.id === runId);
  if (!run?.threadId || !run.turnId || !run.ended)
    throw Error("Completed historical turn required.");
  let session, turn, usage, model, effort;
  const calls = new Set();
  for await (const line of createInterface({
    input: createReadStream(transcript),
    crlfDelay: Infinity,
  })) {
    const { type, payload: p } = JSON.parse(line);
    if (type === "session_meta") session = p.id;
    if (type === "turn_context") {
      if (p.turn_id !== run.turnId)
        throw Error("Multi-turn transcript cannot be attributed to this run.");
      turn = p.turn_id;
      model = p.model;
      effort = p.effort;
    }
    if (type === "event_msg" && p.type === "token_count")
      usage = p.info?.total_token_usage;
    if (
      type === "response_item" &&
      ["custom_tool_call", "function_call"].includes(p.type) &&
      p.call_id
    )
      calls.add(p.call_id);
  }
  if (
    session !== run.threadId ||
    turn !== run.turnId ||
    usage?.total_tokens !== run.totalTokens ||
    typeof model !== "string" ||
    !/^[a-zA-Z0-9._-]+$/.test(model) ||
    !["low", "medium", "high", "xhigh", "minimal", "none"].includes(effort)
  )
    throw Error("Historical telemetry did not match the stored execution.");
  for (const key of ["input_tokens", "cached_input_tokens", "output_tokens"])
    if (!Number.isSafeInteger(usage[key]) || usage[key] < 0)
      throw Error("Missing counter.");
  Object.assign(run, {
    model,
    effort,
    inputTokens: usage.input_tokens,
    cachedInputTokens: usage.cached_input_tokens,
    outputTokens: usage.output_tokens,
    toolCalls: calls.size,
  });
  ledger.save(state);
  console.log(
    "Imported usage for",
    run.id,
    run.totalTokens,
    "total tokens,",
    calls.size,
    "tool calls.",
  );
} finally {
  ledger.db.close();
}
