import { URL } from "node:url";
import { realpathSync, readFileSync } from "node:fs";
import { relative, isAbsolute, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { claimRequest, claimResponse, reservation, heartbeatResponse,
  probeResult, resultResponse } from "@factory/contracts";
import { required } from "../apps/api/src/cloud-config.ts";

const origin = required("FACTORY_RUNNER_URL");
const url = new URL(origin);
if (url.origin !== origin || !(url.protocol === "https:" ||
    (url.protocol === "http:" && url.hostname === "127.0.0.1")))
  throw Error("Set an exact HTTPS origin or a loopback HTTP origin.");

const file = realpathSync(required("FACTORY_RUNNER_TOKEN_FILE"));
const path = relative(realpathSync(new URL("../", import.meta.url)), file);
if (!isAbsolute(path) && !path.startsWith(".." + sep))
  throw Error("Keep the runner token outside the repository.");
const token = readFileSync(file, "utf8").trim();
if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) throw Error("Invalid runner token.");

async function post(operation, body, schema) {
  const response = await globalThis.fetch(origin + "/api/runner/" + operation, {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: globalThis.AbortSignal.timeout(5000),
  });
  if (!response.ok) throw Error("Core declined the request.");
  return schema.parse(await response.json());
}

async function poll() {
  const job = await post("claim", claimRequest.parse({ kind: "probe" }), claimResponse);
  if (!job) return;
  const proof = reservation.parse({ runId: job.runId, lease: job.lease, approval: job.approval });
  const heartbeat = await post("heartbeat", proof, heartbeatResponse);
  if (heartbeat.stop) return;
  const receipt = probeResult.parse({ ...proof, outcome: "acknowledged" });
  try {
    await post("result", receipt, resultResponse);
  } catch {
    // The response can be lost after Core durably records the receipt.
    await post("result", receipt, resultResponse);
  }
  console.log("Transport probe received by Core", job.runId);
}

const once = process.argv.includes("--once");
do {
  try {
    await poll();
  } catch {
    console.error("Runner poll failed. Check Core availability and runner authentication.");
    if (once) process.exitCode = 1;
  }
  if (!once) await sleep(10000);
} while (!once);
