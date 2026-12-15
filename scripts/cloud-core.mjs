import Fastify from "fastify";
import { Ledger } from "../apps/api/src/ledger.ts";
import { LiveFactory } from "../apps/api/src/live.ts";
import { PostgresStore } from "../apps/api/src/postgres.ts";
import { Exam } from "../apps/api/src/exam.ts";
import { GitHubExam } from "../apps/api/src/github-exam.ts";
import {
  required,
  secret,
  serviceLogger,
} from "../apps/api/src/cloud-config.ts";
import { sameSecret } from "../apps/api/src/gateway.ts";
import { api } from "../apps/api/src/server.ts";
if (
  process.env.FACTORY_CODEX_BIN !== "/opt/factory/ops/cloud/run-codex.sh" ||
  process.platform !== "linux"
)
  throw Error("Isolated Linux runner required.");
const ledger = new Ledger(new PostgresStore(secret("FACTORY_DATABASE_URL"))),
  live = new LiveFactory(ledger, required("FACTORY_REPO"));
const token = secret("FACTORY_CORE_TOKEN"),
  automation = secret("FACTORY_EXAM_TOKEN");
if (
  token.length < 32 ||
  automation.length < 32 ||
  sameSecret(token, automation)
)
  throw Error("Distinct private service credentials required.");
const exam = new Exam(
  ledger,
  live,
  new GitHubExam({
    repo: required("GITHUB_REPOSITORY"),
    repoId: Number(required("GITHUB_REPO_ID")),
    operator: Number(required("EXAM_OPERATOR_ID")),
    bot: Number(required("GITHUB_BOT_ID")),
    base: required("EXAM_BASE_BRANCH"),
    appId: required("GITHUB_APP_ID"),
    installation: required("GITHUB_INSTALLATION_ID"),
    pem: secret("GITHUB_PRIVATE_KEY"),
  }),
);
const hub = api(ledger.demo(), 6500, { ledger, live }, token),
  internal = Fastify({ bodyLimit: 16384, logger: serviceLogger });
internal.addHook("onRequest", async (req, reply) => {
  if (
    req.headers.origin ||
    !sameSecret(req.headers.authorization ?? "", "Bearer " + automation)
  )
    return reply.code(403).send();
});
internal.get("/v1/candidates/:phase", async (req) =>
  exam.list(req.params.phase),
);
internal.post("/v1/issues/:number/:operation", async (req, reply) => {
  const n = Number(req.params.number);
  if (!Number.isSafeInteger(n) || n < 1) return reply.code(400).send();
  return exam.action(n, req.params.operation, req.body ?? {});
});
internal.setErrorHandler((e, _, reply) =>
  reply.code(e.name === "ZodError" ? 400 : 409).send({
    error:
      "Exam operation deferred. Check state, approval, scope and service credentials.",
  }),
);
await internal.listen({ host: "0.0.0.0", port: 8082 });
await hub.listen({ host: "0.0.0.0", port: 8081 });
async function close() {
  await internal.close();
  await exam.close();
  await hub.close();
}
process.once("SIGTERM", close);
process.once("SIGINT", close);
