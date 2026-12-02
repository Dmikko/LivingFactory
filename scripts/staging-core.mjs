import { Ledger } from "../apps/api/src/ledger.ts";
import { LiveFactory } from "../apps/api/src/live.ts";
import { PostgresStore } from "../apps/api/src/postgres.ts";
import { required, secret } from "../apps/api/src/cloud-config.ts";
import { api } from "../apps/api/src/server.ts";

const token = secret("FACTORY_CORE_TOKEN");
if (token.length < 32) throw Error("Private service credential required.");
const ledger = new Ledger(new PostgresStore(secret("FACTORY_DATABASE_URL")));
const live = new LiveFactory(ledger, required("FACTORY_REPO"), undefined, undefined, false);
const hub = api(ledger.demo(), 6500, { ledger, live }, token);
await hub.listen({ host: "0.0.0.0", port: 8081 });
process.once("SIGTERM", () => hub.close());
process.once("SIGINT", () => hub.close());
