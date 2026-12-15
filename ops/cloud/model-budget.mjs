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

export class ResponsesStreamError extends Error {
  constructor(code) {
    super("Responses stream rejected: " + code);
    this.code = code;
  }
}

const frameLimit = 1048576;
const responseTerminal = new Set(["response.completed", "response.incomplete", "response.failed"]);

export async function* observeModelUsage(body, observed, onTerminal = () => {}) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  let skipLF = false;
  let data;
  let sawError = false, terminal = false, done = false;

  function parseLine(line) {
    if (line.length > frameLimit) throw new ResponsesStreamError("sse-line-too-large");
    if (line === "data" || line.startsWith("data:")) {
      const field = line.slice(5).replace(/^ /, "");
      data = data === undefined ? field : data + "\n" + field;
      if (data.length > frameLimit) throw new ResponsesStreamError("sse-event-too-large");
      return;
    }
    // SSE comments and metadata do not carry Responses events.
    if (line !== "" || data === undefined) return;
    const payload = data;
    data = undefined;
    if (payload === "[DONE]") {
      if (done) throw new ResponsesStreamError("sse-duplicate-done");
      if (!terminal && !sawError) throw new ResponsesStreamError("sse-premature-done");
      done = true;
      return;
    }
    let event;
    try {
      event = JSON.parse(payload);
    } catch {
      throw new ResponsesStreamError("sse-invalid-json");
    }
    if (typeof event?.type !== "string" || !/^[a-zA-Z][a-zA-Z0-9._-]*$/.test(event.type))
      throw new ResponsesStreamError("sse-invalid-event-type");

    const isTerminal = responseTerminal.has(event.type);
    if (done) throw new ResponsesStreamError("sse-event-after-done");
    if (terminal)
      throw new ResponsesStreamError(isTerminal ? "sse-duplicate-terminal" : "sse-event-after-terminal");
    if (event.type === "error") {
      if (sawError) throw new ResponsesStreamError("sse-duplicate-error");
      // A stream error reports failure but can precede a response.failed envelope with usage.
      sawError = true;
      onTerminal("error", event.code);
    } else if (isTerminal) {
      if (sawError && event.type !== "response.failed")
        throw new ResponsesStreamError("sse-conflicting-terminal");
      if (!event.response || typeof event.response !== "object" || Array.isArray(event.response))
        throw new ResponsesStreamError("sse-invalid-terminal");
      terminal = true;
      observed(event.response.usage);
      onTerminal(event.type, event.response.error?.code);
    }
  }

  function parseText(text) {
    if (!text) return;
    const endings = /[\r\n]/g;
    let start = skipLF && text[0] === "\n" ? 1 : 0;
    skipLF = false;
    endings.lastIndex = start;
    for (let match = endings.exec(text); match; match = endings.exec(text)) {
      parseLine(pending + text.slice(start, match.index));
      pending = "";
      if (match[0] === "\r") {
        if (text[endings.lastIndex] === "\n") endings.lastIndex++;
        else skipLF = endings.lastIndex === text.length;
      }
      start = endings.lastIndex;
    }
    pending += text.slice(start);
    if (pending.length > frameLimit) throw new ResponsesStreamError("sse-line-too-large");
  }

  function decode(chunk, stream) {
    try {
      return decoder.decode(chunk, { stream });
    } catch {
      throw new ResponsesStreamError("sse-invalid-utf8");
    }
  }

  for await (const chunk of body) {
    parseText(decode(chunk, true));
    yield chunk;
  }
  parseText(decode(undefined, false));
  if (data !== undefined || pending)
    throw new ResponsesStreamError("sse-truncated-frame");
  if (!terminal && !sawError)
    throw new ResponsesStreamError("missing-terminal-event");
}
