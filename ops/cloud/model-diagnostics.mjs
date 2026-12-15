import { Buffer } from "node:buffer";
import { clearTimeout, setTimeout } from "node:timers";
import { z } from "zod";

const providerCodes = new Set([
  "account_deactivated", "billing_hard_limit_reached", "context_length_exceeded",
  "insufficient_quota", "invalid_api_key", "invalid_request_error", "invalid_value",
  "model_not_available", "model_not_found", "permission_denied",
  "rate_limit_exceeded", "server_error", "unsupported_parameter",
]);
export const safeProviderCode = (code) => providerCodes.has(code) ? code : undefined;

const count = z.number().int().nonnegative();
export const relayReport = z.strictObject({
  source: z.literal("exam-model-relay"),
  phase: z.enum(["request", "budget", "token-count", "provider", "stream", "complete"]),
  code: z.enum([
    "invalid-request", "admission-denied", "token-budget-exhausted", "deadline",
    "upstream-http", "upstream-transport", "invalid-count",
    "interrupted-stream", "missing-terminal-event", "missing-stream-body", "invalid-stream-content-type",
    "sse-invalid-json", "sse-invalid-utf8", "sse-invalid-event-type", "sse-line-too-large", "sse-event-too-large",
    "sse-truncated-frame", "sse-invalid-terminal", "sse-duplicate-terminal", "sse-duplicate-error",
    "sse-conflicting-terminal", "sse-event-after-terminal", "sse-premature-done", "sse-duplicate-done", "sse-event-after-done",
    "response-failed", "response-incomplete", "stream-error", "usage-missing", "usage-overrun", "ok",
  ]),
  httpStatus: z.number().int().min(100).max(599).optional(),
  providerCode: z.string().refine(code => safeProviderCode(code) !== undefined).optional(),
  requests: count,
  observedRequests: count,
  input: count.optional(),
  output: count.optional(),
  blocked: z.boolean(),
});

export function relayReports(log) {
  const reports = [];
  for (const line of log.split("\n")) {
    try {
      const report = relayReport.safeParse(JSON.parse(line));
      if (report.success) reports.push(report.data);
    } catch { /* Ignore all other process output. */ }
  }
  return reports;
}

export async function readProviderErrorCode(response) {
  if (!response.body) return;
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(undefined), 500);
  });
  try {
    for (;;) {
      const part = await Promise.race([reader.read(), timeout]);
      if (!part) return;
      const { done, value } = part;
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 8192) return;
      chunks.push(value);
    }
    return safeProviderCode(JSON.parse(Buffer.concat(chunks).toString("utf8"))?.error?.code);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => undefined);
  }
}
