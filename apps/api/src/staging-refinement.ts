import Fastify from "fastify";
import { serviceLogger } from "./cloud-config.ts";
import type { Exam } from "./exam.ts";
import { sameSecret } from "./gateway.ts";

export function stagingRefinement(
  exam: Pick<Exam, "list" | "action">,
  issue: number,
  token: string,
  execution: boolean | "manual" = false,
) {
  if (!Number.isSafeInteger(issue) || issue < 1 || token.length < 32)
    throw Error("A staging issue and private exam credential are required.");

  const internal = Fastify({ bodyLimit: 16384, logger: serviceLogger });
  internal.addHook("onRequest", async (req, reply) => {
    if (
      req.headers.origin !== undefined ||
      !sameSecret(req.headers.authorization ?? "", "Bearer " + token)
    )
      return reply.code(403).send();
  });
  internal.get("/v1/candidates/intake", () => exam.list("intake", issue));
  if (execution) {
    internal.get("/v1/candidates/dispatch", () => exam.list("dispatch", issue));
    internal.get("/v1/candidates/qa", () => exam.list("qa", issue));
  }
  if (execution === true)
    internal.get("/v1/candidates/results", () => exam.list("results", issue));
  internal.post<{
    Params: { number: string; operation: string };
    Body: { stamp?: string; claimId?: string; spec?: unknown };
  }>("/v1/issues/:number/:operation", async (req, reply) => {
    const { number, operation } = req.params;
    const allowed = operation === "claim" || operation === "refined" ||
      (execution && (operation === "dispatch" || operation === "qa")) ||
      (execution === true && operation === "result");
    if (number !== String(issue) || !allowed)
      return reply.code(404).send();
    return exam.action(issue, operation, req.body ?? {});
  });
  internal.setErrorHandler((error, _, reply) => {
    const status = error instanceof Error && "statusCode" in error
      ? error.statusCode
      : undefined;
    const validationError = error instanceof Error && error.name === "ZodError";
    return reply
      .code(
        typeof status === "number" && status >= 400 && status < 500
          ? status
          : validationError ? 400 : 409,
      )
      .send({ error: "Refinement deferred. Check issue state, input and service configuration." });
  });
  return internal;
}
