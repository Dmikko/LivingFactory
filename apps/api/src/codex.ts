import { basicBEnvironment, prepareBasicBWorktree } from "./basic-b-worktree.ts";
import { exampleCommand, examplePassed } from "./criteria.ts";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { resolve, dirname, join } from "node:path";
import { createRequire } from "node:module";
import { z } from "zod";
import type {
  CodexAppServerAdapter,
  EventSink,
  Execution,
  Task,
  Usage,
} from "@factory/contracts";

const textField = { type: "string" };
const strings = { type: "array", items: textField };
const fields = {
  key: textField,
  title: textField,
  deliverable: textField,
  verification: textField,
  testFile: textField,
  paths: strings,
  dependencies: strings,
  complexity: { type: "string", enum: ["small", "complex"] },
};
const plannerSchema = {
  type: "object",
  additionalProperties: false,
  required: ["risk", "riskReason", "tasks"],
  properties: {
    risk: { type: "string", enum: ["ordinary", "escalate"] },
    riskReason: textField,
    tasks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: Object.keys(fields),
        properties: fields,
      },
    },
  },
};
const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const object = z.record(z.string(), z.unknown());
const envelope = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string().optional(),
  params: object.optional(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
});
const tool = z.object({
  type: z.string(),
  id: identifier.optional(),
  status: z.string().optional(),
  exitCode: z.number().int().nullish(),
});
const names: Record<string, string> = {
  commandExecution: "Shell command",
  fileChange: "File edit",
  agentMessage: "Agent message",
  plan: "Plan",
  contextCompaction: "Context compaction",
  codeMode: "Code tool",
  dynamicToolCall: "Tool call",
  mcpToolCall: "MCP tool",
};
type Update = Parameters<CodexAppServerAdapter["run"]>[4];

function executable() {
  if (process.env.FACTORY_CODEX_BIN) return process.env.FACTORY_CODEX_BIN;
  const require = createRequire(import.meta.url),
    platform = process.platform,
    arch = process.arch;
  const triple = {
    win32: "pc-windows-msvc",
    linux: "unknown-linux-musl",
    darwin: "apple-darwin",
  }[platform as "win32" | "linux" | "darwin"];
  const pkg = require.resolve(
    "@openai/codex-" + platform + "-" + arch + "/package.json",
  );
  return join(
    dirname(pkg),
    "vendor",
    (arch === "arm64" ? "aarch64" : "x86_64") + "-" + triple,
    "bin",
    platform === "win32" ? "codex.exe" : "codex",
  );
}
// Only project structured metadata. Raw stdout, reasoning, account data and credentials
// stay outside the Hub event stream, including on protocol failures.
export class InvalidLocalUsage extends Error {}

export class LocalCodex implements CodexAppServerAdapter {
  readonly mode = "live" as const;
  private readonly localBasicB: boolean;
  private readonly hostedExam?: { model: string; binary: string; onPhase?: (phase: string) => void };
  constructor(
    hostedExam?: { model: string; binary: string; onPhase?: (phase: string) => void },
    localBasicB = false,
  ) {
    this.hostedExam = hostedExam;
    this.localBasicB = localBasicB;
  }
  async plan(
    id: string,
    brief: string,
    cwd: string,
    signal: AbortSignal,
    update: (usage: Usage) => void,
  ) {
    const run: Execution = {
      id,
      status: "starting",
      requested: new Date().toISOString(),
      base: "",
      files: [],
      profile: "local",
    };
    const scope = {
      id,
      title: "Plan the bounded development goal",
      execution: { instructions: brief, runs: [run] },
    };
    const output = await this.session(
      scope,
      cwd,
      { emit: () => {} },
      signal,
      update,
      true,
    );
    if (!output) throw Error("Codex returned no structured plan.");
    return JSON.parse(output) as unknown;
  }
  async run(
    task: Task,
    cwd: string,
    sink: EventSink,
    signal: AbortSignal,
    update: Update,
  ) {
    if (this.localBasicB) {
      try {
        await prepareBasicBWorktree(cwd, signal);
      } catch {
        update({ examResult: { kind: "stuck", message: "Local worktree dependencies could not be prepared offline. Check the runner's locked npm cache." } });
        throw Error("Basic B test environment preparation failed.");
      }
    }
    await this.session(task, cwd, sink, signal, update, false);
  }
  async probeHostedStartup(task: Task, cwd: string, signal: AbortSignal) {
    if (!this.hostedExam) throw new Error("Hosted Codex configuration is required.");
    await this.session(task, cwd, { emit() {} }, signal, () => {}, false, true);
  }
  private async session(
    task: Pick<Task, "id" | "title" | "execution" | "exam">,
    cwd: string,
    sink: EventSink,
    signal: AbortSignal,
    update: Update,
    planning: boolean,
    startupOnly = false,
  ) {
    signal.throwIfAborted();
    const run = task.execution!.runs.at(-1)!;
    const parent = task.execution!.runs.find(
      (r) => r.id === run.followUp?.parentRunId,
    );
    const model = this.hostedExam?.model ?? (
      run.profile === "architecture"
        ? "gpt-6.2-astra"
        : run.profile === "small"
          ? "gpt-6.2-sol"
          : undefined);
    const effort = run.profile === "architecture" ? "high" : "low";
    let planText = "";
    const calls = new Set<string>(),
      failures = new Set<string>();
    let retries = 0;
    const options = [
      "app-server",
      "--listen",
      "stdio://",
      "-c",
      'web_search="disabled"',
      "-c",
      'shell_environment_policy.inherit="core"',
      "-c",
      "features.apps=false",
      "-c",
      "features.plugins=false",
      "-c",
      "features.hooks=false",
      "-c",
      "features.multi_agent=false",
      "-c",
      "features.multi_agent_v2=false",
      "-c",
      "features.code_mode=false",
      "-c",
      "features.browser_use=false",
      "-c",
      "features.computer_use=false",
      "-c",
      "features.code_mode_host=true",
      "-c",
      "model_reasoning_effort=" + JSON.stringify(effort),
    ];
    // The isolated hosted home has no registered node_repl transport. Adding
    // a bare enabled flag creates an invalid MCP server in that configuration.
    if (!this.hostedExam)
      options.push("-c", "mcp_servers.node_repl.enabled=false");
    if (process.platform === "win32")
      options.push(
        "-c",
        process.env.FACTORY_WINDOWS_SANDBOX === "elevated"
          ? 'windows.sandbox="elevated"'
          : 'windows.sandbox="mxc"',
      );
    const worktreeEnv = this.localBasicB ? basicBEnvironment(cwd) : undefined;
    for (const [name, value] of Object.entries(worktreeEnv ?? {}))
      options.push("-c", "shell_environment_policy.set." + name + "=" + JSON.stringify(value));
    const binary = this.hostedExam?.binary ?? executable();
    const node = this.hostedExam ? "/usr/local/bin/node" : process.execPath;
    this.hostedExam?.onPhase?.("codex-spawn");
    const child = spawn(binary, options, {
      cwd,
      stdio: "pipe",
      windowsHide: true,
      ...(worktreeEnv ? { env: { ...process.env, ...worktreeEnv } } : {}),
    });
    const lines = createInterface({ input: child.stdout });
    const pending = new Map<
      number,
      {
        resolve: (v: unknown) => void;
        reject: (e: Error) => void;
        method: string;
      }
    >();
    const finished = Promise.withResolvers<void>();
    // Failure may arrive during initialize, before the turn completion is awaited.
    void finished.promise.catch(() => {});
    let closed = false,
      threadId = "",
      turnId = "",
      next = 0;
    const write = (v: unknown) => {
      if (!child.stdin.destroyed) child.stdin.write(JSON.stringify(v) + "\n");
    };
    const fail = (error: Error) => {
      closed = true;
      for (const call of pending.values()) call.reject(error);
      pending.clear();
      finished.reject(error);
    };
    const abort = () => {
      if (threadId && turnId)
        write({
          id: ++next,
          method: "turn/interrupt",
          params: { threadId, turnId },
        });
      fail(new Error("Execution stopped."));
      child.stdin.end();
      child.kill();
    };
    child.on("error", () =>
      fail(
        new Error(
          "Cannot launch Codex. Install the Codex CLI or set FACTORY_CODEX_BIN to its native executable.",
        ),
      ),
    );
    child.stdin.on("error", () =>
      fail(new Error("Codex closed its input stream.")),
    );
    child.stderr.resume();
    child.on("exit", (code) =>
      fail(
        Object.assign(new Error(
          "Codex App Server exited (code " +
            String(code) +
            "). Check the local Codex installation and configuration.",
        ), { code: "CODEX_PROCESS_EXIT" }),
      ),
    );
    signal.addEventListener("abort", abort, { once: true });
    const activity = (detail: string) =>
      sink.emit(task.id, {
        type: "run.activity",
        payload: { agentId: "development", detail },
      });
    const rpc = async <T>(
      method: string,
      params: unknown,
      schema: z.ZodType<T>,
    ) => {
      this.hostedExam?.onPhase?.("codex-" + method.replace("/", "-"));
      if (closed) throw new Error("Codex connection closed.");
      const id = ++next,
        waiter = Promise.withResolvers<unknown>();
      pending.set(id, { ...waiter, method });
      write({ id, method, params });
      return schema.parse(await waiter.promise);
    };
    lines.on("line", (line) => {
      if (closed) return;
      try {
        const msg = envelope.parse(JSON.parse(line));
        if (msg.id !== undefined) {
          if (msg.method) {
            write({
              id: msg.id,
              error: {
                code: -32601,
                message: "External permission requests are disabled.",
              },
            });
            return;
          }
          const call = pending.get(Number(msg.id));
          if (!call) return;
          pending.delete(Number(msg.id));
          if (msg.error)
            call.reject(
              new Error(
                "Codex rejected " +
                  call.method +
                  " (" +
                  String(
                    z.object({ code: z.number() }).safeParse(msg.error).data
                      ?.code ?? "RPC error",
                  ) +
                  ").",
              ),
            );
          else call.resolve(msg.result);
          return;
        }
        const p = msg.params;
        if (!p || !threadId || p.threadId !== threadId) return;
        if (turnId && p.turnId && p.turnId !== turnId) return;
        if (msg.method === "turn/completed") {
          const turn = z
            .object({
              id: identifier,
              status: z.string(),
              error: z.object({ codexErrorInfo: z.unknown() }).nullish(),
            })
            .parse(p.turn);
          if (turnId && turn.id !== turnId) return;
          if (turn.status === "completed") finished.resolve();
          else {
            const code = turn.error?.codexErrorInfo;
            const kind =
              typeof code === "string"
                ? code
                : code && typeof code === "object"
                  ? Object.keys(code)[0]
                  : "";
            finished.reject(
              new Error(
                "Codex turn " +
                  turn.status +
                  (typeof kind === "string" && /^[a-zA-Z]{1,48}$/.test(kind)
                    ? " (" + kind + ")"
                    : "") +
                  ".",
              ),
            );
          }
        } else if (
          msg.method === "item/started" ||
          msg.method === "item/completed"
        ) {
          if ((planning || task.exam) && msg.method === "item/completed") {
            const final = z
              .object({
                type: z.literal("agentMessage"),
                text: z.string().max(24000),
              })
              .safeParse(p.item);
            if (final.success) planText = final.data.text;
          }
          const item = tool.parse(p.item),
            name = names[item.type];
          if (
            item.id &&
            [
              "commandExecution",
              "fileChange",
              "codeMode",
              "dynamicToolCall",
              "mcpToolCall",
            ].includes(item.type)
          ) {
            calls.add(item.id);
            if (item.status === "failed" || (item.exitCode ?? 0) !== 0)
              failures.add(item.id);
            update({ toolCalls: calls.size, toolFailures: failures.size });
          }
          if (name)
            activity(
              name +
                " " +
                (msg.method === "item/started"
                  ? "started"
                  : item.status === "failed"
                    ? "failed"
                    : "finished") +
                (typeof item.exitCode === "number"
                  ? " Â· exit " + item.exitCode
                  : ""),
            );
        } else if (msg.method === "thread/tokenUsage/updated") {
          const usage = z
            .object({
              total: z.object({
                totalTokens: z.number().int().nonnegative(),
                inputTokens: z.number().int().nonnegative().optional(),
                outputTokens: z.number().int().nonnegative().optional(),
                cachedInputTokens: z.number().int().nonnegative().optional(),
              }),
            })
            .safeParse(p.tokenUsage);
          if (!usage.success) {
            if (this.localBasicB) throw new InvalidLocalUsage("Invalid Codex token usage.");
            throw usage.error;
          }
          update(usage.data.total);
        } else if (msg.method === "error" && p.willRetry === true) {
          update({ transportRetries: ++retries });
          activity("Codex transport reported a retry");
        }
      } catch (error) {
        fail(error instanceof InvalidLocalUsage ? error : new Error(
          "Unexpected Codex protocol response. Check the installed App Server version.",
        ));
        child.kill();
      }
    });
    try {
      await rpc(
        "initialize",
        {
          clientInfo: {
            name: "living_factory",
            title: "Living Factory",
            version: "0.2.0",
          },
          capabilities: { experimentalApi: false },
        },
        object,
      );
      write({ method: "initialized" });
      const account = await rpc(
        "account/read",
        { refreshToken: false },
        z.object({
          account: z.unknown().nullable(),
          requiresOpenaiAuth: z.boolean(),
        }),
      );
      if (!account.account && account.requiresOpenaiAuth)
        throw new Error(
          "Sign in locally with codex login, then request a new attempt.",
        );
      const cfg = await rpc(
        "config/read",
        { cwd, includeLayers: false },
        z.object({ config: object }),
      );
      const config: Record<string, unknown> = {
        web_search: "disabled",
        "sandbox_workspace_write.network_access": false,
      };
      for (const group of ["plugins", "mcp_servers"]) {
        const entries = object.safeParse(cfg.config[group]);
        if (entries.success)
          for (const name of Object.keys(entries.data))
            config[group + "." + name + ".enabled"] = false;
      }
      // The immutable cloud wrapper starts an unprivileged container for each session.
      // Codex's externalSandbox delegates filesystem and network isolation to it.
      const containerized =
        process.platform === "linux" &&
        (this.hostedExam || binary === "/opt/factory/ops/cloud/run-codex.sh");
      const policy = containerized
        ? { type: "externalSandbox", networkAccess: "restricted" }
        : planning
          ? { type: "readOnly", networkAccess: false }
          : {
              type: "workspaceWrite",
              writableRoots: [cwd],
              networkAccess: false,
              excludeTmpdirEnvVar: true,
              excludeSlashTmp: true,
            };
      const probe = await rpc(
        "command/exec",
        {
          cwd,
          sandboxPolicy: policy,
          command: [node, "--version"],
          timeoutMs: 10000,
        },
        z.object({ exitCode: z.number() }),
      );
      if (probe.exitCode !== 0)
        throw new Error(
          "The Codex workspace sandbox cannot launch Node. Check the Windows MXC compatibility probe or provision the elevated sandbox.",
        );
      const thread = await rpc(
        "thread/start",
        {
          cwd,
          approvalPolicy: "never",
          sandbox: planning ? "read-only" : "workspace-write",
          ...(model ? { model } : {}),
          config,
          developerInstructions: planning
            ? "Design a small dependency graph using only the provided scope. Return the requested structured plan immediately. Do not use tools or inspect files."
            : [
                "Implement the approved local task in this worktree. Use only local file and command tools. Do not merge, deploy, commit, install dependencies or access remote services.",
                ...(this.localBasicB ? [
                  "Follow the approved specification. Start with the approved files and the designated test. Read focused excerpts and keep command output under about 1200 tokens per call. Run focused tests only when useful, then return the structured result. The runner executes the designated Node test after your turn and the independent verifier runs the full Definition of Done. Do not run full regression, build or browser suites, install dependencies, create junctions or work around sandbox errors.",
                ] : []),
              ].join(" "),
        },
        z.object({
          thread: z.object({ id: identifier }),
          model: z.string().optional(),
          cwd: z.string(),
          approvalPolicy: z.literal("never"),
          sandbox: planning
            ? z.object({
                type: z.literal("readOnly"),
                networkAccess: z.literal(false).optional(),
                writableRoots: z.array(z.string()).default([]),
              })
            : z.object({
                type: z.literal("workspaceWrite"),
                networkAccess: z.literal(false),
                writableRoots: z.array(z.string()),
              }),
        }),
      );
      if (
        resolve(thread.cwd) !== resolve(cwd) ||
        thread.sandbox.writableRoots.some(
          (root) => resolve(root) !== resolve(cwd),
        )
      )
        throw new Error("Codex returned a different workspace boundary.");
      threadId = thread.thread.id;
      if (model && thread.model !== model)
        throw new Error("Selected model is unavailable for this account.");
      update({
        threadId,
        model: thread.model,
        effort,
        toolCalls: 0,
        toolFailures: 0,
        transportRetries: 0,
      });
      const inventory = await rpc(
        "mcpServerStatus/list",
        { threadId, limit: 100 },
        z.object({
          nextCursor: z.string().nullable(),
          data: z.array(
            z.object({ runtimeStatus: z.string().nullable(), tools: object }),
          ),
        }),
      );
      if (
        inventory.nextCursor ||
        inventory.data.some(
          (server) =>
            server.runtimeStatus !== "disabled" ||
            Object.keys(server.tools).length,
        )
      )
        throw new Error(
          "The execution thread has external MCP servers enabled. Disable their registration for this runner before starting a turn.",
        );
      if (startupOnly) return;
      const turn = await rpc(
        "turn/start",
        {
          threadId,
          cwd,
          approvalPolicy: "never",
          sandboxPolicy: policy,
          ...(planning
            ? { outputSchema: plannerSchema }
            : task.exam
              ? {
                  outputSchema: {
                    type: "object",
                    additionalProperties: false,
                    required: ["kind", "message"],
                    properties: {
                      kind: {
                        type: "string",
                        enum: ["done", "question", "stuck"],
                      },
                      message: { type: "string" },
                    },
                  },
                }
              : {}),
          effort,
          input: [
            {
              type: "text",
              text: [
                task.title,
                task.execution!.instructions,
                ...(run.followUp
                  ? [
                      "The workspace starts at the previous revision " +
                        run.followUp.revision +
                        ". Retain its working behavior.",
                      "Requested modifications: " + run.followUp.feedback,
                      "Acceptance criteria: " +
                        JSON.stringify(run.followUp.criteria),
                      "Previous verification: " +
                        JSON.stringify(parent?.verification ?? null),
                      "Previous failure: " + (parent?.error ?? "None recorded"),
                      "Previous failed criteria: " +
                        JSON.stringify(
                          parent?.followUp?.criteria.filter(
                            (_, i) => parent.criterionResults?.[i] === "failed",
                          ) ?? [],
                        ),
                    ]
                  : []),
              ].join("\n\n"),
            },
          ],
        },
        z.object({ turn: z.object({ id: identifier }) }),
      );
      turnId = turn.turn.id;
      update({ turnId, status: "running" });
      activity("Codex turn started");
      await finished.promise;
      signal.throwIfAborted();
      if (planning) return planText;
      if (task.exam) {
        const outcome = z
          .object({
            kind: z.enum(["done", "question", "stuck"]),
            message: z.string().min(1).max(1600),
          })
          .parse(JSON.parse(planText));
        update({ examResult: outcome });
        if (outcome.kind !== "done")
          throw Error(
            outcome.kind === "question"
              ? "Exam agent is waiting for an operator answer."
              : "Exam agent is stuck.",
          );
      }
      if (task.execution?.testFile) {
        update({ status: "verifying" });
        sink.emit(task.id, {
          type: "test.started",
          payload: { agentId: "quality" },
        });
        const file = task.execution.testFile;
        const result = await rpc(
          "command/exec",
          {
            cwd,
            sandboxPolicy: policy,
            command: [node, "--test", "--test-reporter=tap", file],
            timeoutMs: 60000,
            outputBytesCap: 32768,
          },
          z.object({ exitCode: z.number().int(), stdout: z.string() }),
        );
        const count = (field: string) =>
          Number(
            result.stdout.match(
              new RegExp("^# " + field + " (\\d+)\\s*$", "m"),
            )?.[1] ?? 0,
          );
        const verification: Execution["verification"] = {
          file,
          exitCode: result.exitCode,
          tests: count("tests"),
          passed: count("pass"),
        };
        update({ verification });
        if (result.exitCode !== 0 || verification.passed === 0) {
          sink.emit(task.id, {
            type: "test.failed",
            payload: {
              agentId: "quality",
              reason:
                "Sandboxed Node verification failed or recorded zero passes.",
            },
          });
          throw new Error("Node verification failed. Review the test result.");
        }
        sink.emit(task.id, {
          type: "test.passed",
          payload: { agentId: "quality" },
        });
      }
      if (run.followUp) {
        const results: NonNullable<Execution["criterionResults"]> = [];
        for (const criterion of run.followUp.criteria) {
          signal.throwIfAborted();
          if (criterion.kind === "human") results.push("human");
          else {
            const receipt = await rpc(
              "command/exec",
              {
                cwd,
                sandboxPolicy: policy,
                command: [process.execPath, ...exampleCommand(criterion)],
                timeoutMs: 15000,
                outputBytesCap: 4096,
              },
              z.object({ exitCode: z.number(), stdout: z.string() }),
            );
            results.push(
              receipt.exitCode === 0 && examplePassed(receipt.stdout)
                ? "passed"
                : "failed",
            );
          }
          update({ criterionResults: [...results] });
        }
        if (results.includes("failed"))
          throw new Error(
            "An operator acceptance example failed. Inspect its expected value in the revision details.",
          );
      }
    } finally {
      signal.removeEventListener("abort", abort);
      lines.close();
      child.stdin.end();
      child.kill();
    }
  }
}
