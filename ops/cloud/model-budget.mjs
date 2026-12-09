import { TextDecoder } from "node:util";
import { examModel, examOutputTokens, examRequestLimit } from "../../apps/api/src/actions-exam.ts";

// Only the trusted relay can report usage. Missing terminal usage closes the
// budget, including when a client disconnects mid-response.
export function examModelBudget(limit) {
  if (!Number.isSafeInteger(limit) || limit < 1024 || limit > 32000)
    throw Error("Invalid exam model budget.");
  let input = 0, output = 0, requests = 0, busy = false, blocked = false;
  return {
    admit(body) {
      const max = Math.min(4096, examOutputTokens - output, limit - input - output);
      if (busy || blocked || requests >= examRequestLimit || max < 16 ||
          body.model !== examModel || body.stream !== true ||
          body.conversation || body.prompt ||
          !Array.isArray(body.input) ||
          body.input.some((item) => [item, ...(Array.isArray(item?.content) ? item.content : [])]
            .some((part) => ["input_image", "input_file", "input_audio"].includes(part?.type))))
        return false;
      busy = true;
      requests++;
      body.max_output_tokens = Math.min(max, Number.isSafeInteger(body.max_output_tokens) && body.max_output_tokens >= 16
        ? body.max_output_tokens : max);
      body.service_tier = "default";
      delete body.prompt_cache_retention;
      return true;
    },
    finish(usage) {
      if (!Number.isSafeInteger(usage?.input_tokens) || usage.input_tokens < 0 ||
          !Number.isSafeInteger(usage?.output_tokens) || usage.output_tokens < 0) {
        blocked = true;
      } else {
        input += usage.input_tokens;
        output += usage.output_tokens;
        blocked ||= input + output > limit || output > examOutputTokens;
      }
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
