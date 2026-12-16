import { lookup } from "node:dns/promises";
import { networkInterfaces } from "node:os";
import { Ledger } from "../apps/api/src/ledger.ts";
import { LiveFactory } from "../apps/api/src/live.ts";
import { PostgresStore } from "../apps/api/src/postgres.ts";
import { required, secret } from "../apps/api/src/cloud-config.ts";
import { api } from "../apps/api/src/server.ts";
import { GitHubActions } from "../apps/api/src/actions.ts";
import { ActionsExecution } from "../apps/api/src/actions-execution.ts";
import { Exam } from "../apps/api/src/exam.ts";
import { GitHubExam } from "../apps/api/src/github-exam.ts";
import { sameSecret } from "../apps/api/src/gateway.ts";
import { stagingRefinement } from "../apps/api/src/staging-refinement.ts";

const token = secret("FACTORY_CORE_TOKEN");
if (token.length < 32) throw Error("Private service credential required.");
const ledger = new Ledger(new PostgresStore(secret("FACTORY_DATABASE_URL")));
const examActions = process.env.FACTORY_EXAM_ACTIONS_ENABLED === "1";
const refinementMode = process.env.FACTORY_REFINEMENT_MODE;
const examManual = refinementMode === "manual";
if (examActions && (!process.env.FACTORY_ACTIONS_TAG || refinementMode !== "feedback"))
  throw Error("Exam Actions requires the configured staging intake and offline adapter.");
const actions = (exam) => new GitHubActions({
      repo: required("GITHUB_REPOSITORY"),
      repoId: Number(required("GITHUB_REPO_ID")),
      bot: Number(required("GITHUB_BOT_ID")),
      appId: required("GITHUB_APP_ID"),
      installation: required("GITHUB_INSTALLATION_ID"),
      pem: secret("GITHUB_PRIVATE_KEY"),
      ref: required(exam ? "FACTORY_EXAM_ACTIONS_TAG" : "FACTORY_ACTIONS_TAG"),
      workflowSha: required(exam ? "FACTORY_EXAM_ACTIONS_SHA" : "FACTORY_ACTIONS_SHA"),
      exam,
    });
const remote = process.env.FACTORY_ACTIONS_TAG
  ? new ActionsExecution(actions(false), examActions ? actions(true) : undefined)
  : undefined;
const live = new LiveFactory(ledger, required("FACTORY_REPO"), undefined, undefined, false, remote);
const probe = process.env.FACTORY_RUNNER_PROBE === "1";
const local = process.env.FACTORY_LOCAL_EXECUTION === "1";
if (probe && local) throw Error("Choose either probe or execution.");
if ((probe || local) && (examActions || refinementMode !== "feedback"))
  throw Error("Local jobs require feedback mode and disabled exam Actions.");
const verifierSocket = local ? required("FACTORY_VERIFIER_SOCKET") : undefined;
const runnerToken = probe || local ? secret("FACTORY_RUNNER_TOKEN") : undefined;
const hub = api(ledger.demo(), 6500, { ledger, live }, token, runnerToken, local);
if (refinementMode) {
  if (!["fixture", "once", "feedback", "manual"].includes(refinementMode))
    throw Error("Invalid staging refinement mode.");
  const automation = secret("FACTORY_EXAM_TOKEN");
  if (sameSecret(token, automation) || (runnerToken && sameSecret(runnerToken, automation)))
    throw Error("Distinct staging credentials required.");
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
      intakeOnly: true,
      stagingDispatch: examActions || probe || local,
      stagingManual: examManual,
    }),
    undefined,
    refinementMode,
    verifierSocket,
  );
  const { address } = await lookup("lf-staging-refinement-core", { family: 4 });
  if (!Object.values(networkInterfaces()).flat().some((ip) => ip.address === address && !ip.internal))
    throw Error("The staging refinement address must belong to Core.");
  const issue = Number(required("FACTORY_REFINEMENT_ISSUE"));
  if (process.env.FACTORY_REFINEMENT_RECOVERY_FILE) {
    try {
      const receipt = await exam.recoverRefinement(
        issue,
        JSON.parse(secret("FACTORY_REFINEMENT_RECOVERY")),
      );
      hub.log.info(receipt, "Staging refinement recovery verified");
    } catch (error) {
      hub.log.error({ message: error.message }, "Staging refinement recovery stopped");
    }
  }
  const internal = stagingRefinement(
    exam, issue, automation, examManual ? "manual" : examActions || probe || local,
  );
  hub.addHook("preClose", () => internal.close());
  await internal.listen({ host: address, port: 8082 });
}
if (remote) {
  const timer = globalThis.setInterval(() => void live.checkRemote(), 60000);
  timer.unref();
  hub.addHook("preClose", () => { globalThis.clearInterval(timer); });
}
await hub.listen({ host: "0.0.0.0", port: 8081 });
if (remote) void live.checkRemote();
const recovery = process.env.FACTORY_ACTIONS_RECOVERY;
if (recovery) {
  try {
    const [task, run, github, extra] = recovery.split("/");
    if (!task || !run || !/^\d+$/.test(github ?? "") || extra !== undefined)
      throw Error("Provide the task ID, run ID and GitHub job ID for recovery.");
    live.recoverActions(task, run, Number(github));
  } catch (error) {
    hub.log.error({ message: error.message }, "Actions recovery request rejected");
  }
}
process.once("SIGTERM", () => hub.close());
process.once("SIGINT", () => hub.close());
