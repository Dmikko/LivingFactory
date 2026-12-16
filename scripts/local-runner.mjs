import { URL } from "node:url";
import { realpathSync, readFileSync } from "node:fs";
import { relative, isAbsolute, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { runnerTransport, pollOnce } from "../apps/api/src/local-runner.ts";
import { required } from "../apps/api/src/cloud-config.ts";

const origin = required("FACTORY_RUNNER_URL");
const file = realpathSync(required("FACTORY_RUNNER_TOKEN_FILE"));
const path = relative(realpathSync(new URL("../", import.meta.url)), file);
if (!isAbsolute(path) && !path.startsWith(".." + sep))
  throw Error("Keep the runner token outside the repository.");
const token = readFileSync(file, "utf8").trim();
if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) throw Error("Invalid runner token.");

const post = runnerTransport(origin, token);
const mode = process.argv.includes("--execute") ? "execute" : "probe";
delete process.env.FACTORY_RUNNER_TOKEN_FILE;
delete process.env.FACTORY_RUNNER_URL;
const once = process.argv.includes("--once");
do {
  try {
    const id = await pollOnce(post, process.cwd(), mode);
    if (id) console.log("Core received local result", id);
  } catch {
    console.error("Runner poll failed. Check Core availability and runner authentication.");
    if (once) process.exitCode = 1;
  }
  if (!once) await sleep(10000);
} while (!once);
