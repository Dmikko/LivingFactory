import { Ledger } from "../apps/api/src/ledger.ts";
import { LiveFactory } from "../apps/api/src/live.ts";
import { PostgresStore } from "../apps/api/src/postgres.ts";
import { required, secret } from "../apps/api/src/cloud-config.ts";
import { api } from "../apps/api/src/server.ts";
import { GitHubActions } from "../apps/api/src/actions.ts";
import { ActionsExecution } from "../apps/api/src/actions-execution.ts";

const token = secret("FACTORY_CORE_TOKEN");
if (token.length < 32) throw Error("Private service credential required.");
const ledger = new Ledger(new PostgresStore(secret("FACTORY_DATABASE_URL")));
const remote = process.env.FACTORY_ACTIONS_TAG
  ? new ActionsExecution(new GitHubActions({
      repo: required("GITHUB_REPOSITORY"),
      repoId: Number(required("GITHUB_REPO_ID")),
      bot: Number(required("GITHUB_BOT_ID")),
      appId: required("GITHUB_APP_ID"),
      installation: required("GITHUB_INSTALLATION_ID"),
      pem: secret("GITHUB_PRIVATE_KEY"),
      ref: required("FACTORY_ACTIONS_TAG"),
      workflowSha: required("FACTORY_ACTIONS_SHA"),
    }))
  : undefined;
const live = new LiveFactory(ledger, required("FACTORY_REPO"), undefined, undefined, false, remote);
const hub = api(ledger.demo(), 6500, { ledger, live }, token);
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
