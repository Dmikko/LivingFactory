import { createHash, createSign } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import type { RemoteRun } from "@factory/contracts";

const api = "https://api.github.com";
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.number().int().positive().safe();
const runInput = z.object({
  id,
  workflow_id: id,
  repository: z.object({ id }),
  head_repository: z.object({ id }),
  actor: z.object({ id }),
  head_sha: sha,
  event: z.literal("workflow_dispatch"),
  display_title: z.string(),
  run_attempt: z.literal(1),
  status: z.string(),
  conclusion: z.string().nullable(),
});
const artifactInput = z.object({
  artifacts: z.array(z.object({
    id,
    name: z.string(),
    expired: z.boolean(),
    size_in_bytes: z.number().int().positive().max(65536),
    digest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  })).max(2),
});

export const offlineInstruction = "Run the offline Codex App Server proof.";
export const offlineTest = "examples/queue-board/queue.test.mjs";
export const offlineMarker = "runner-proof/probe";
export const actionsIdentityMismatch = "GitHub Actions run identity does not match approval.";
export class ActionsHttpError extends Error {
  readonly status: number;
  constructor(method: string, path: string, status: number) {
    super("GitHub Actions " + method + " " + path.split("?")[0] + " failed (" + status + ").");
    this.status = status;
  }
}
export const offlineReceipt = z.object({
  runId: z.uuid(),
  approval: digest,
  githubRunId: id,
  base: sha,
  revision: sha,
  sha256: digest,
  marker: z.literal(offlineMarker),
  tests: z.number().int().positive(),
  passed: z.number().int().positive(),
}).strict();

export type ActionsConfig = {
  exam?: boolean;
  repo: string;
  repoId: number;
  appId: string;
  installation: string;
  bot: number;
  pem: string;
  ref: string;
  workflowSha: string;
};

export class GitHubActions {
  private cached?: { token: string; expires: number };
  constructor(
    privateConfig: ActionsConfig,
    transport: typeof fetch = fetch,
  ) {
    this.config = privateConfig;
    this.fetch = transport;
    if (!/^[\w.-]+\/[\w.-]+$/.test(privateConfig.repo) ||
        !/^factory-runner-v[\w.-]+$/.test(privateConfig.ref) ||
        !/^\d+$/.test(privateConfig.appId) ||
        !/^\d+$/.test(privateConfig.installation) ||
        !sha.safeParse(privateConfig.workflowSha).success)
      throw Error("Invalid Actions trust configuration.");
  }
  private config: ActionsConfig;
  private fetch: typeof fetch;

  private async token(signal?: AbortSignal) {
    if (this.cached && this.cached.expires > Date.now()) return this.cached.token;
    const now = Math.floor(Date.now() / 1000);
    const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const unsigned = b64({ alg: "RS256", typ: "JWT" }) + "." +
      b64({ iss: this.config.appId, iat: now - 60, exp: now + 540 });
    const sig = createSign("RSA-SHA256").update(unsigned).sign(this.config.pem, "base64url");
    const response = await this.fetch(api + "/app/installations/" + this.config.installation + "/access_tokens", {
      method: "POST",
      headers: { authorization: "Bearer " + unsigned + "." + sig, "content-type": "application/json" },
      body: JSON.stringify({
        repository_ids: [this.config.repoId],
        permissions: { actions: "write", contents: "read" },
      }),
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error("GitHub Actions authorization failed (" + response.status + ").");
    const data = z.object({
      token: z.string().min(1), expires_at: z.iso.datetime(),
      permissions: z.object({ actions: z.literal("write") }),
    }).parse(await response.json());
    this.cached = { token: data.token, expires: Date.parse(data.expires_at) - 120000 };
    return data.token;
  }

  private async request(path: string, method = "GET", data?: object, redirect: RequestRedirect = "error", signal?: AbortSignal) {
    const response = await this.fetch(api + "/repos/" + this.config.repo + path, {
      method,
      body: data && JSON.stringify(data),
      headers: {
        authorization: "Bearer " + await this.token(signal),
        accept: "application/vnd.github+json",
        "content-type": "application/json",
        "x-github-api-version": "2026-03-10",
      },
      redirect,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
    });
    if (!response.ok && !(redirect === "manual" && response.status === 302))
      throw new ActionsHttpError(method, path, response.status);
    return response;
  }

  async ready() {
    const workflowFile = ".github/workflows/" + (this.config.exam ? "factory-exam.yml" : "factory-offline.yml");
    const root = z.object({ id, default_branch: z.string() }).parse(await (await this.request("")).json());
    if (root.id !== this.config.repoId) throw Error("Unexpected Actions repository.");
    const tag = z.object({ object: z.object({ type: z.literal("commit"), sha }) }).parse(
      await (await this.request("/git/ref/tags/" + this.config.ref)).json(),
    );
    if (tag.object.sha !== this.config.workflowSha) throw Error("Reviewed workflow tag changed.");
    const content = async (ref: string) => z.object({ sha }).parse(
      await (await this.request("/contents/" + workflowFile + "?ref=" + encodeURIComponent(ref))).json(),
    ).sha;
    if (await content(root.default_branch) !== await content(this.config.ref))
      throw Error("Trusted workflow must match the default branch.");
    const workflow = z.object({ id, path: z.literal(workflowFile), state: z.literal("active") }).parse(
      await (await this.request("/actions/workflows/" + workflowFile.split("/").at(-1))).json(),
    );
    return { workflowId: workflow.id, workflowSha: tag.object.sha };
  }

  private title(runId: string, approval: string) {
    return (this.config.exam ? "Factory exam " : "Factory offline ") + runId + " " + approval;
  }

  async dispatch(runId: string, base: string, state: RemoteRun) {
    const response = await this.request("/actions/workflows/" + state.workflowId + "/dispatches", "POST", {
      ref: this.config.ref,
      inputs: {
        run_id: runId,
        approval: state.approval,
        base_sha: base,
        workflow_sha: state.workflowSha,
        expires: String(Math.floor(state.deadline / 1000)),
        ...(state.exam ? { exam: JSON.stringify(state.exam) } : {}),
      },
    });
    if (response.status === 204) return undefined;
    return z.object({ workflow_run_id: id }).parse(await response.json()).workflow_run_id;
  }

  async find(runId: string, state: RemoteRun): Promise<number | undefined> {
    const query = new URLSearchParams({
      event: "workflow_dispatch",
      head_sha: state.workflowSha,
      per_page: "50",
    });
    const result = z.object({ workflow_runs: z.array(z.object({ id, display_title: z.string() })) }).parse(
      await (await this.request("/actions/workflows/" + state.workflowId + "/runs?" + query)).json(),
    );
    const matches = result.workflow_runs.filter((run) => run.display_title === this.title(runId, state.approval));
    if (matches.length > 1) throw Error("Duplicate Actions run receipts.");
    return matches[0]?.id;
  }

  async get(runId: string, state: RemoteRun, remoteId: number, signal?: AbortSignal) {
    const run = runInput.parse(await (await this.request(
      "/actions/runs/" + id.parse(remoteId), "GET", undefined, "error", signal,
    )).json());
    if (run.id !== remoteId || run.workflow_id !== state.workflowId ||
        run.repository.id !== this.config.repoId || run.head_repository.id !== this.config.repoId ||
        run.actor.id !== this.config.bot || run.head_sha !== state.workflowSha ||
        run.display_title !== this.title(runId, state.approval))
      throw Error(actionsIdentityMismatch);
    return run;
  }

  async cancel(runId: string, state: RemoteRun, remoteId: number) {
    if ((await this.get(runId, state, remoteId)).status !== "completed")
      await this.request("/actions/runs/" + remoteId + "/cancel", "POST");
  }

  async artifact(runId: string, remoteId: number) {
    const artifacts = artifactInput.parse(await (await this.request("/actions/runs/" + remoteId + "/artifacts")).json()).artifacts;
    const entry = artifacts.find((item) => item.name === "factory-receipt-" + runId && !item.expired);
    if (!entry || artifacts.length !== 1) throw Error("Expected one verified Actions artifact.");
    const redirect = await this.request("/actions/artifacts/" + entry.id + "/zip", "GET", undefined, "manual");
    const target = new URL(redirect.headers.get("location") ?? "");
    if (target.protocol !== "https:" || !target.hostname.endsWith(".blob.core.windows.net") ||
        target.username || target.password || target.port)
      throw Error("Unexpected GitHub artifact storage origin.");
    const response = await this.fetch(target, { redirect: "error", signal: AbortSignal.timeout(10000) });
    if (!response.ok || !response.body) throw Error("Actions artifact download failed.");
    const chunks: Uint8Array[] = [];
    let length = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      length += chunk.byteLength;
      if (length > 65536) throw Error("Actions artifact exceeds its size limit.");
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    if ("sha256:" + createHash("sha256").update(bytes).digest("hex") !== entry.digest)
      throw Error("GitHub Actions artifact digest mismatch.");
    return bytes;
  }

  async verifiedJob(remoteId: number, deadline: number) {
    const result = z.object({
      jobs: z.array(z.object({
        name: z.literal("execute"),
        conclusion: z.literal("success"),
        started_at: z.iso.datetime(),
        completed_at: z.iso.datetime(),
        steps: z.array(z.object({ name: z.string(), conclusion: z.string().nullable() })),
      })).length(1),
    }).parse(await (await this.request("/actions/runs/" + id.parse(remoteId) + "/jobs")).json());
    const job = result.jobs[0];
    for (const step of [
      ...(this.config.exam
        ? ["Run approved Codex exam", "Independently verify exam revision"]
        : ["Run App Server and independently verify revision"]),
      "Publish verified result",
    ])
      if (!job.steps.some((entry) => entry.name === step && entry.conclusion === "success"))
        throw Error("GitHub did not confirm the verification and publication steps.");
    const completed = Date.parse(job.completed_at);
    if (completed > deadline) throw Error("The hosted job completed after its approved deadline.");
    const seconds = (completed - Date.parse(job.started_at)) / 1000;
    if (seconds < 0 || seconds > 600) throw Error("Unexpected hosted runner duration.");
    return seconds;
  }
}

export const waitForActions = (signal: AbortSignal) => sleep(3000, undefined, { signal });
