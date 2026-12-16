import { gateway } from "../apps/api/src/gateway.ts";
import { required, secret } from "../apps/api/src/cloud-config.ts";
const app = gateway({
  origin: required("FACTORY_WEB_ORIGIN"),
  api: required("FACTORY_API_ORIGIN"),
  core: required("FACTORY_CORE_URL"),
  runnerProbes: process.env.FACTORY_RUNNER_PROBE === "1" || process.env.FACTORY_LOCAL_EXECUTION === "1",
  coreToken: secret("FACTORY_CORE_TOKEN"),
  clientId: required("GITHUB_CLIENT_ID"),
  clientSecret: secret("GITHUB_CLIENT_SECRET"),
  operatorIds: required("GITHUB_OPERATOR_IDS").split(","),
});
await app.listen({ host: "0.0.0.0", port: 8080 });
process.once("SIGTERM", () => app.close());
process.once("SIGINT", () => app.close());
