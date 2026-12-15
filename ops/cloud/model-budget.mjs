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
    finish(usage, countFailed = false) {
      blocked ||= countFailed;
      if (reservation) {
        if (!Number.isSafeInteger(usage?.input_tokens) || usage.input_tokens < 0 ||
            !Number.isSafeInteger(usage?.output_tokens) || usage.output_tokens < 0) {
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

export async function* observeModelUsage(body, observed) {
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of body) {
    pending += decoder.decode(chunk, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop();
    if (pending.length > 1048576) throw Error("Oversized model response frame.");
    for (const line of lines) {
      if (!line.startsWith("data: ") || !line.includes('"response.')) continue;
      if (line.length > 1048576) throw Error("Oversized model response frame.");
      const event = JSON.parse(line.slice(6));
      if (event.type === "response.completed" || event.type === "response.incomplete")
        observed(event.response?.usage);
    }
    yield chunk;
  }
}
