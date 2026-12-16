import { request } from "node:http";
import { createReadStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { examPath, type Execution } from "@factory/contracts";
import { plumbing } from "./revision.ts";
import type { Check } from "./verification.ts";

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const bundleLimit = 128 * 1024 * 1024;
export const timeoutMs = 20 * 60 * 1000;
export const verifierJob = z.strictObject({
  runId: z.uuid(), commit: sha, base: sha, revision: digest,
  approval: digest, specHash: digest,
  paths: z.array(examPath).min(1).max(12),
  testFile: examPath, tests: z.int().positive(),
}).refine(job => job.paths.includes(job.testFile) &&
  new Set(job.paths.map(path => path.toLowerCase())).size === job.paths.length);
export const verifierReply = z.strictObject({
  job: verifierJob, ok: z.boolean(),
  checks: z.array(z.strictObject({
    name: z.string().max(80), exit: z.int().nullable(), detail: z.string().max(200),
  })).max(16),
});
export type VerifierJob = z.infer<typeof verifierJob>;

export async function verifyViaOracle(
  socketPath: string, cwd: string, run: Execution, record: (check: Check) => void,
  commit: string, ref: string, paths: string[],
) {
  const job = verifierJob.parse({
    runId: run.id, commit, base: run.base, revision: run.revisionId,
    approval: run.local?.approval, specHash: run.local?.specHash,
    paths, testFile: run.verification?.file, tests: run.verification?.tests,
  });
  const dir = await mkdtemp(join(tmpdir(), "lf-verifier-client-"));
  const file = join(dir, "source.bundle");
  try {
    await plumbing(cwd, ["bundle", "create", file, ref]);
    const size = (await stat(file)).size;
    if (!size || size > bundleLimit) throw Error("Verification bundle exceeds limit.");
    const reply = verifierReply.parse(await new Promise<unknown>((resolve, reject) => {
      const req = request({
        socketPath, path: "/verify", method: "POST",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "content-type": "application/octet-stream", "content-length": String(size),
          "x-factory-job": Buffer.from(JSON.stringify(job)).toString("base64url"),
        },
      }, res => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(Error("Oracle verifier declined the request."));
          return;
        }
        let body = "";
        res.setEncoding("utf8");
        res.on("data", chunk => {
          body += chunk;
          if (body.length > 16384) {
            res.destroy();
            reject(Error("Invalid verifier reply."));
          }
        });
        res.on("error", reject);
        res.on("end", () => {
          try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
        });
      });
      const stream = createReadStream(file);
      req.on("error", reject);
      req.on("close", () => stream.destroy());
      stream.on("error", error => req.destroy(error));
      stream.pipe(req);
    }));
    if (JSON.stringify(reply.job) !== JSON.stringify(job))
      throw Error("Oracle verifier reply does not match the candidate.");
    for (const check of reply.checks) record(check);
    const required = ["Prepare isolated verifier", "Isolation", "Agent test", "typecheck",
      "lint", "test", "build", "test:e2e", "Verify checkout"];
    return reply.ok && required.every(name => reply.checks.some(c => c.name === name && c.exit === 0)) &&
      reply.checks.every(c => c.exit === 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
