import { Buffer } from "node:buffer";
import { createServer } from "node:http";
import { createWriteStream } from "node:fs";
import { chmod, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { verifierJob, verifierReply, bundleLimit, timeoutMs } from "../apps/api/src/oracle-verification.ts";
import { examFiles } from "../apps/api/src/actions-exam.ts";
import { digest } from "../apps/api/src/local-result.ts";
import { plumbing } from "../apps/api/src/revision.ts";
import { verifyInDocker } from "../apps/api/src/verification.ts";
import { required } from "../apps/api/src/cloud-config.ts";

const socket = required("FACTORY_VERIFIER_SOCKET");
const uid = process.getuid();
if (!uid || process.platform !== "linux") throw Error("Run under the dedicated Linux verifier user.");
const engine = "unix:///run/user/" + uid + "/docker.sock";

let busy = false;
const server = createServer({ requestTimeout: 90000 }, async (req, res) => {
  function send(status, value) {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(value));
  }
  if (req.method !== "POST" || req.url !== "/verify") return send(404, {});
  const size = Number(req.headers["content-length"]);
  if (req.headers["content-type"] !== "application/octet-stream" ||
      !Number.isSafeInteger(size) || size < 1 || size > bundleLimit) return send(400, {});
  if (busy) return send(409, {});
  let job;
  try {
    const encoded = req.headers["x-factory-job"];
    if (typeof encoded !== "string" || encoded.length > 4096) throw Error("Invalid metadata.");
    job = verifierJob.parse(JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")));
  } catch {
    return send(400, {});
  }
  busy = true;
  let dir;
  try {
    dir = await mkdtemp(join(tmpdir(), "lf-oracle-verify-"));
    const bundle = join(dir, "source.bundle");
    await pipeline(req, createWriteStream(bundle, { flags: "wx", mode: 0o600 }),
      { signal: globalThis.AbortSignal.timeout(90000) });
    if ((await stat(bundle)).size !== size) throw Error("Bundle length mismatch.");
    const ref = "refs/heads/factory/exam-candidate-" + job.runId;
    if ((await plumbing(dir, ["bundle", "list-heads", bundle])).trim() !== job.commit + " " + ref)
      throw Error("Unexpected bundle reference.");
    const repo = join(dir, "repo");
    await plumbing(dir, ["clone", "--bare", "--no-tags", "--", bundle, repo]);
    if ((await plumbing(repo, ["rev-list", "--parents", "-n", "1", job.commit])).trim() !== job.commit + " " + job.base)
      throw Error("Approved parent mismatch.");
    const tree = (await plumbing(repo, ["rev-parse", job.commit + "^{tree}"])).trim();
    if (digest([job.runId, job.base, job.base, tree]) !== job.revision)
      throw Error("Revision mismatch.");
    await examFiles(repo, job.base, job.commit, job.paths);
    const checks = [];
    const run = {
      id: job.runId, base: job.base,
      local: { approval: job.approval, specHash: job.specHash },
      verification: { file: job.testFile, tests: job.tests, passed: job.tests, exitCode: 0 },
    };
    const ok = await verifyInDocker(repo, run, check => checks.push(check),
      job.commit, ref, [], engine, true);
    send(200, verifierReply.parse({ job, ok, checks }));
  } catch {
    if (!res.destroyed) send(422, {});
  } finally {
    try {
      if (dir) await rm(dir, { recursive: true, force: true });
    } finally {
      busy = false;
    }
  }
});
server.timeout = timeoutMs;
server.listen(socket, async () => {
  // The host provisions a private setgid directory for the Core client group.
  await chmod(socket, 0o660);
  console.log("Oracle verifier listening");
});
for (const event of ["SIGINT", "SIGTERM"])
  process.once(event, () => server.close(async () => {
    await rm(socket, { force: true });
  }));
