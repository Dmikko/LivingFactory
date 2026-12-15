import { TextDecoder } from "node:util";
import { examModel, examOutputTokens, examRequestLimit } from "../../apps/api/src/actions-exam.ts";

// Only the trusted relay can report usage. Missing terminal usage closes the
// budget, including when a client disconnects mid-response.
export function examModelBudget(limit) {
  if (!Number.isSafeInteger(limit) || limit < 1024 || limit > 32000)
    throw Error("Invalid exam model budget.");
  let input = 0, output = 0, requests = 0, checks = 0, outputCap = 0;
  let busy = false, blocked = false, reservation;
  return {
    admit(body) {
      const max = Math.min(4096, examOutputTokens - output, limit - input - output);
      if (busy || blocked || checks >= examRequestLimit || max < 16 ||
          body.model !== examModel || body.stream !== true ||
          body.conversation || body.prompt ||
          !Array.isArray(body.input) ||
          body.input.some((item) => [item, ...(Array.isArray(item?.content) ? item.content : [])]
            .some((part) => ["input_image", "input_file", "input_audio", "item_reference"].includes(part?.type))))
        return false;
      busy = true;
      checks++;
      outputCap = Math.min(max, Number.isSafeInteger(body.max_output_tokens) && body.max_output_tokens >= 16
        ? body.max_output_tokens : max);
      body.max_output_tokens = outputCap;
      body.service_tier = "default";
      delete body.prompt_cache_retention;
      return true;
    },
    reserve(countedInput) {
      if (!busy || reservation || !Number.isSafeInteger(countedInput) || countedInput < 0)
        throw Error("Invalid input token count.");
      const reservedOutput = Math.min(outputCap, limit - input - output - countedInput);
      if (reservedOutput < 16) return;
      reservation = { input: countedInput, output: reservedOutput };
      requests++;
      return reservedOutput;
    },
    finish(usage, failed = false) {
      blocked ||= failed;
      if (reservation) {
        if (!reportedModelUsage(usage)) {
          blocked = true;
        } else {
          input += usage.input_tokens;
          output += usage.output_tokens;
          blocked ||= usage.input_tokens > reservation.input || usage.output_tokens > reservation.output ||
            input + output > limit || output > examOutputTokens;
        }
      }
      reservation = undefined;
      busy = false;
      return { input, output, requests, blocked };
    },
  };
}

export function reportedModelUsage(usage) {
  return Number.isSafeInteger(usage?.input_tokens) && usage.input_tokens >= 0 &&
    Number.isSafeInteger(usage?.output_tokens) && usage.output_tokens >= 0 &&
    Number.isSafeInteger(usage.input_tokens + usage.output_tokens);
}

export async function* observeModelUsage(body, observed, onTerminal = () => {}) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  let data = "";
  let terminal = false;
  function parseLine(raw) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line.startsWith("data:")) {
      data += (data ? "\n" : "") + line.slice(5).replace(/^ /, "");
      if (data.length > 1048576) throw new SyntaxError("Oversized model response frame.");
    } else if (line === "" && data) {
      const payload = data;
      data = "";
      if (payload === "[DONE]") return;
      const event = JSON.parse(payload);
      if (typeof event?.type !== "string") throw new SyntaxError("Invalid model response frame.");
      if (["response.completed", "response.incomplete", "response.failed", "error"].includes(event.type)) {
        if (terminal) throw new SyntaxError("Duplicate terminal model response frame.");
        terminal = true;
        observed(event.response?.usage);
        onTerminal(event.type, event.response?.error?.code ?? event.code);
      }
    }
  }
  for await (const chunk of body) {
    pending += decoder.decode(chunk, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop();
    if (pending.length > 1048576 || lines.some(line => line.length > 1048576))
      throw new SyntaxError("Oversized model response frame.");
    for (const line of lines) parseLine(line);
    yield chunk;
  }
  decoder.decode();
  if (!terminal || data || pending)
    throw Object.assign(new Error("Model stream ended before a complete terminal frame."), { code: "MISSING_TERMINAL_EVENT" });
}
