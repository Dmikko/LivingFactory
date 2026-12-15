import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ActionsExecution } from "../apps/api/src/actions-execution";
import { examApproval, examFiles, examJob, examModel, examReceipt } from "../apps/api/src/actions-exam";
import { GitHubActions } from "../apps/api/src/actions";
import { Ledger } from "../apps/api/src/ledger";
import { LiveFactory } from "../apps/api/src/live";

const source = "examples/queue-board/queue.mjs";
const testFile = "examples/queue-board/queue.test.mjs";
const workflowSha = "a".repeat(40);
const config = {
  repo: "example/factory", repoId: 1, appId: "3", installation: "4", bot: 2,
  pem: "unused", ref: "factory-runner-v2", workflowSha,
};
const scope = examJob.parse({
  issueId: "6883157548", number: 2, approvalId: "19",
  taskId: "LIVE-" + randomUUID(), title: "Cap large queue counts",
  instructions: "Display 99+ tasks waiting from 100 and preserve RangeError, queueText(), styling and language.",
  paths: [source, testFile], testFile, model: examModel, tokens: 32000,
});

it("reports an exam failure phase and category without echoing inputs or error payloads", () => {
  const marker = "untrusted-exam-input-must-stay-private";
  const result = spawnSync(process.execPath, ["scripts/run-actions-exam.mjs", "generate"], {
    encoding: "utf8",
    env: { ...process.env, FACTORY_EXAM: marker, FACTORY_MODEL_KEY: marker },
  });
  expect(result.status).toBe(1);
  expect(result.stderr.trim()).toBe(
    "Hosted exam failed (phase=approved-envelope, category=validation-failed).",
  );
  expect(result.stdout + result.stderr).not.toContain(marker);
});

it.each(["rpc", "unknown-rpc", "protocol", "turn", "unknown-turn", "success"])(
  "classifies the hosted App Server fixture outcome %s without leaking payloads",
  (mode) => {
    const root = mkdtempSync(join(tmpdir(), "factory-codex-rpc-"));
    try {
      writeFileSync(join(root, "app-server"), `
        const send = value => console.log(JSON.stringify(value));
        const mode = ${JSON.stringify(mode)};
        const privateData = "mock-private-rpc-payload";
        require("node:readline").createInterface({input:process.stdin}).on("line", line=>{
          const {id,method,params}=JSON.parse(line);
          if (!id) return;
          const respond = result => send({id,result});
          if (method === "initialize") respond({});
          if (method === "account/read") respond({account:null,requiresOpenaiAuth:false});
          if (method === "config/read") respond({config:{}});
          if (method === "command/exec") respond({exitCode:0,stdout:"# tests 1\\n# pass 1\\n"});
          if (method === "thread/start") respond({
            thread:{id:"thread"},model:"gpt-6.2-sol",cwd:params.cwd,approvalPolicy:"never",
            sandbox:{type:"workspaceWrite",networkAccess:false,writableRoots:[params.cwd]},
          });
          if (method === "mcpServerStatus/list") respond({nextCursor:null,data:[]});
          if (method !== "turn/start") return;
          if (mode === "protocol") return console.log(privateData);
          if (mode === "rpc" || mode === "unknown-rpc")
            return send({id,error:{code:mode==="rpc"?-32602:-10042,message:privateData,data:privateData}});
          respond({turn:{id:"turn"}});
          if (mode === "success") send({method:"item/completed",params:{
            threadId:"thread",turnId:"turn",item:{type:"agentMessage",text:JSON.stringify({kind:"done",message:"fixture succeeded"})},
          }});
          const codexErrorInfo = mode === "turn"
            ? {responseStreamConnectionFailed:{httpStatusCode:503,message:privateData}}
            : {[privateData]:{httpStatusCode:503}};
          send({method:"turn/completed",params:{threadId:"thread",turn:{
            id:"turn",status:mode==="success"?"completed":"failed",error:{codexErrorInfo,message:privateData},
          }}});
        });
      `);
      const output = execFileSync(process.execPath, ["--input-type=module", "-e", `
        import assert from "node:assert/strict";
        import { LocalCodex } from "./apps/api/src/codex.ts";
        const mode = ${JSON.stringify(mode)};
        const phases = [], updates = [];
        const codex=new LocalCodex({model:"gpt-6.2-sol",binary:process.execPath,onPhase: phase => phases.push(phase)});
        const task={id:"test",title:"test",exam:{number:13},
          execution:{instructions:"fixture",runs:[{id:"test"}],testFile:"fixture.test.mjs"}};
        const run=codex.run(task,${JSON.stringify(root)},{emit(){}},AbortSignal.timeout(3000),update=>updates.push(update));
        if (mode === "success") {
          await run;
          assert.ok(phases.includes("codex-turn-completed"));
          assert.ok(updates.some(update=>update.examResult?.kind==="done"));
          assert.ok(updates.some(update=>update.verification?.passed===1));
        } else {
          await assert.rejects(run, error=>{
            const expected = {
              rpc:["CODEX_RPC_ERROR","codex-turn-start",-32602],
              "unknown-rpc":["CODEX_RPC_ERROR","codex-turn-start",undefined],
              protocol:["CODEX_PROTOCOL_ERROR","codex-turn-start",undefined],
              turn:["CODEX_TURN_FAILED","codex-turn-completed","responseStreamConnectionFailed"],
              "unknown-turn":["CODEX_TURN_FAILED","codex-turn-completed",undefined],
            }[mode];
            assert.deepEqual([error.code,phases.at(-1),error.diagnosticCode],expected);
            assert.equal(error.httpStatus,mode==="turn"?503:undefined);
            assert.doesNotMatch(error.message,/mock-private-rpc-payload/);
            return true;
          });
        }
      `], { windowsHide: true, timeout: 5000 });
      expect(output.toString()).not.toContain("mock-private-rpc-payload");
    } finally { rmSync(root, { recursive: true, force: true }); }
  },
);

it("binds the exam approval to the exact model, budget, scope, issue, task, base and deadline", () => {
  const run = randomUUID(), deadline = 10000, base = "b".repeat(40);
  const bound = examApproval(run, base, deadline, scope);
  expect(examApproval(run, base, deadline, { ...scope, tokens: 12000 })).not.toBe(bound);
  expect(examApproval(run, base, deadline, { ...scope, instructions: "Changed approval" })).not.toBe(bound);
  expect(examApproval(run, base, deadline + 1000, scope)).not.toBe(bound);
  expect(examApproval(run, "c".repeat(40), deadline, scope)).not.toBe(bound);
  expect(examJob.safeParse({ ...scope, paths: [".github/workflows/test.yml", testFile] }).success).toBe(false);
  expect(examJob.safeParse({ ...scope, paths: [source] }).success).toBe(false);
  expect(examJob.safeParse({ ...scope, model: "different-model" }).success).toBe(false);
  expect(examJob.safeParse({ ...scope, tokens: 32001 }).success).toBe(false);
  const receipt = {
    runId: run, githubRunId: 45, approval: bound, base, revision: "c".repeat(40), sha256: "d".repeat(64),
    model: examModel, usage: { input: 4000, output: 1000, requests: 2 }, testFile, tests: 3, passed: 3,
  };
  expect(examReceipt.parse(receipt)).toEqual(receipt);
  expect(examReceipt.safeParse({ ...receipt, passed: 2 }).success).toBe(false);
});

it("blocks relay model changes and concurrent requests, and closes on missing or excess usage", () => {
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { examModelBudget, observeModelUsage } from "./ops/cloud/model-budget.mjs";
    const request = () => ({model:"gpt-6.2-sol",stream:true,input:[]});
    const budget = examModelBudget(1024);
    assert.equal(budget.admit({...request(),model:"other"}),false);
    assert.equal(budget.admit({...request(),input:[{type:"input_file",file_id:"file"}]}),false);
    const first = request();
    assert.equal(budget.admit(first),true);
    assert.equal(first.max_output_tokens,1024);
    assert.equal(budget.admit(request()),false);
    assert.equal(budget.reserve(800),224);
    let usage;
    const frame = Buffer.from('data: {"type":"response.completed","response":{"usage":{"input_tokens":800,"output_tokens":50}}}\\n\\n');
    for await (const chunk of observeModelUsage([frame.subarray(0,30),frame.subarray(30)], value=>usage=value))
      assert.ok(chunk.length>0);
    assert.deepEqual(budget.finish(usage),{input:800,output:50,requests:1,blocked:false});
    const next=request();
    assert.equal(budget.admit(next),true);
    assert.equal(budget.reserve(175),undefined);
    assert.deepEqual(budget.finish(),{input:800,output:50,requests:1,blocked:false});
    assert.equal(budget.admit(request()),true);
    assert.equal(budget.reserve(150),24);
    assert.equal(budget.finish({input_tokens:175,output_tokens:1}).blocked,true);
    assert.equal(budget.admit(request()),false);
    const missing=examModelBudget(1024);
    assert.equal(missing.admit(request()),true);
    assert.equal(missing.reserve(800),224);
    assert.equal(missing.finish().blocked,true);
    assert.equal(missing.admit(request()),false);
    const outputs=examModelBudget(32000);
    for(let i=0;i<2;i++){
      assert.equal(outputs.admit(request()),true);
      assert.equal(outputs.reserve(100),4096);
      outputs.finish({input_tokens:100,output_tokens:4096});
    }
    assert.equal(outputs.admit(request()),false);
    const requests=examModelBudget(32000);
    for(let i=0;i<12;i++){
      assert.equal(requests.admit(request()),true);
      assert.equal(requests.reserve(100),4096);
      requests.finish({input_tokens:100,output_tokens:1});
    }
    assert.equal(requests.admit(request()),false);
  `], { windowsHide: true });
});

it("closes the expiring relay during a count and aborts in-flight generation during shutdown", () => {
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { once } from "node:events";
    import { createModelRelay } from "./ops/cloud/model-egress.mjs";
    const fixture = (deadline, transport) =>
      createModelRelay({key:"local-fixture",tokens:32000,deadline,transport,report:()=>{}});
    assert.throws(() => fixture(Date.now()-1,()=>{}), /deadline/);
    assert.throws(() => fixture(undefined,()=>{}), /both/);
    assert.throws(() => createModelRelay({key:"local-fixture",deadline:Date.now()+10000}), /both/);
    for (const stage of ["count","generation"]) {
      let markStarted;
      const started = new Promise(resolve=>{markStarted=resolve;});
      let markAborted;
      const aborted = new Promise(resolve=>{markAborted=resolve;});
      const paths=[];
      const relay=fixture(Date.now()+(stage==="count"?500:10000), (url,{signal,body})=>{
        paths.push(url);
        const counting=url.endsWith("/input_tokens");
        if (counting && stage==="generation")
          return Promise.resolve(Response.json({object:"response.input_tokens",input_tokens:30000}));
        if (!counting) assert.equal(JSON.parse(body).max_output_tokens,2000);
        markStarted();
        return new Promise((_,reject)=>{signal.addEventListener("abort",()=>{
          markAborted(); reject(signal.reason);
        },{once:true});});
      });
      relay.server.listen(0,"127.0.0.1");
      await once(relay.server,"listening");
      const port=relay.server.address().port;
      const closed=once(relay.server,"close");
      const request=fetch("http://127.0.0.1:"+port+"/v1/responses",{
        method:"POST",body:JSON.stringify({input:[],model:"gpt-6.2-sol",stream:true}),
      }).catch(()=>null);
      await started;
      if(stage==="generation") relay.shutdown();
      await Promise.all([aborted,closed,request]);
      assert.equal(paths.length,stage==="count"?1:2);
      await assert.rejects(fetch("http://127.0.0.1:"+port+"/v1/responses",{method:"POST"}));
    }
  `], { windowsHide: true, timeout: 5000 });
});

it("fails closed on unavailable counts and rejects oversized input before contacting generation", () => {
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { once } from "node:events";
    import { createModelRelay } from "./ops/cloud/model-egress.mjs";
    const calls=[];
    const {server,shutdown}=createModelRelay({
      key:"local-fixture",tokens:32000,deadline:Date.now()+10000,report:()=>{},
      transport:async (url,options)=>{
        assert.ok(url.endsWith("/input_tokens"));
        assert.deepEqual(JSON.parse(options.body),{model:"gpt-6.2-sol",input:[]});
        calls.push(url);
        return calls.length===1 ? Response.json({object:"response.input_tokens",input_tokens:32000})
          : new Response(null,{status:503});
      },
    });
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    try {
      const url="http://127.0.0.1:"+server.address().port+"/v1/responses";
      const send=()=>fetch(url,{method:"POST",body:JSON.stringify({input:[],model:"gpt-6.2-sol",stream:true})});
      assert.equal((await send()).status,429);
      assert.equal((await send()).status,502);
      assert.equal((await send()).status,429);
      assert.equal(calls.length,2);
    } finally { shutdown(); }
  `], { windowsHide: true, timeout: 5000 });
});

it("keeps reported usage from a failed response and distinguishes it from unknown usage", () => {
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { once } from "node:events";
    import { createModelRelay } from "./ops/cloud/model-egress.mjs";
    import { relayReports } from "./ops/cloud/model-diagnostics.mjs";
    for (const kind of ["terminal-failure", "provider-http", "count-http", "truncated", "malformed", "success"]) {
      const reports = [];
      const fixture={input_tokens:120,output_tokens:7};
      const {server,shutdown}=createModelRelay({
        key:"dummy-private-key",tokens:32000,deadline:Date.now()+10000,
        report:line=>reports.push(line),
        transport:async url=>{
          const failure=()=>Response.json({error:{code:kind==="provider-http"?"model_not_found":"unknown-private-code",message:"private body"}},{status:403});
          if(url.endsWith("/input_tokens")) return kind==="count-http" ? failure() :
            Response.json({object:"response.input_tokens",input_tokens:200});
          if(kind==="provider-http") return failure();
          const event = kind==="success"
            ? {type:"response.completed",response:{usage:fixture}}
            : {type:"response.failed",response:{usage:fixture,error:{code:"server_error",message:"private body"}}};
          const frame=kind==="truncated" ? 'data: {' : kind==="malformed" ? 'data: {\\n\\n' :
            'data: '+JSON.stringify(event)+'\\n\\n';
          return new Response(frame,{headers:{"content-type":"text/event-stream"}});
        },
      });
      server.listen(0,"127.0.0.1");
      await once(server,"listening");
      try {
        const url="http://127.0.0.1:"+server.address().port+"/v1/responses";
        await fetch(url,{method:"POST",body:JSON.stringify({input:[],model:"gpt-6.2-sol",stream:true})})
          .then(r=>r.text()).catch(()=>null);
        const raw=reports.join("\\n");
        assert.doesNotMatch(raw,/private body|dummy-private-key|unknown-private-code/);
        const [record]=relayReports(raw);
        assert.ok(record);
        const hasUsage=kind==="terminal-failure" || kind==="success";
        assert.equal(record.observedRequests,hasUsage ? 1:0);
        assert.equal(record.input,hasUsage ? 120:undefined);
        assert.equal(record.output,hasUsage ? 7:undefined);
        assert.equal(record.blocked,kind!=="success");
        assert.deepEqual([record.phase,record.code,record.httpStatus,record.providerCode],{
          "terminal-failure":["stream","response-failed",200,"server_error"],
          "provider-http":["provider","upstream-http",403,"model_not_found"],
          "count-http":["token-count","upstream-http",403,undefined],
          truncated:["stream","sse-truncated-frame",200,undefined],
          malformed:["stream","sse-invalid-json",200,undefined],
          success:["complete","ok",200,undefined],
        }[kind]);
      } finally { shutdown(); }
    }
    assert.deepEqual(relayReports('{"source":"exam-model-relay","code":"leak","body":"private"}'),[]);
  `], { windowsHide: true, timeout: 5000 });
});

it("runs runner cleanup before termination exits", () => {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { onExamTermination } from "./scripts/run-actions-exam.mjs";
    import { writeSync } from "node:fs";
    onExamTermination(()=>writeSync(1,"cleaned"));
    process.emit("SIGTERM");
    writeSync(1,"continued");
  `], { windowsHide: true, encoding: "utf8", timeout: 5000 });
  expect(result.status).toBe(143);
  expect(result.stdout).toBe("cleaned");
});

it("rejects out-of-scope paths and executable changes in an otherwise valid Git candidate", async () => {
  const repo = mkdtempSync(join(tmpdir(), "factory-exam-scope-"));
  const git = (...args: string[]) => execFileSync("git", [
    "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", "-c", "core.hooksPath=" + (process.platform === "win32" ? "NUL" : "/dev/null"),
    ...args,
  ], { cwd: repo, encoding: "utf8", windowsHide: true }).trim();
  try {
    git("init", "-q");
    git("commit", "--allow-empty", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    writeFileSync(join(repo, "allowed.mjs"), "export const test = true;\n");
    git("add", "allowed.mjs");
    git("commit", "-qm", "candidate");
    expect(await examFiles(repo, base, "HEAD", ["allowed.mjs"])).toEqual(["allowed.mjs"]);
    await expect(examFiles(repo, base, "HEAD", ["other.mjs"])).rejects.toThrow("scope");
    git("update-index", "--chmod=+x", "allowed.mjs");
    git("commit", "-qm", "executable");
    await expect(examFiles(repo, base, "HEAD", ["allowed.mjs"])).rejects.toThrow("scope");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

it("persists one exam dispatch and reconciles ambiguous replies against the exam workflow", async () => {
  const ledger = new Ledger(":memory:");
  let dispatches = 0, finds = 0;
  const repo = mkdtempSync(join(tmpdir(), "factory-exam-dispatch-"));
  const base = "b".repeat(40);
  class TestExamActions extends GitHubActions {
    override async ready() { return { workflowId: 7, workflowSha }; }
    override async dispatch(run: string, commit: string, remote: Parameters<GitHubActions["dispatch"]>[2]): Promise<never> {
      expect(remote.exam?.testFile).toBe(testFile);
      expect(commit).not.toBe(base);
      expect(remote.approval).toBe(examApproval(run, commit, remote.deadline, remote.exam!));
      expect(ledger.load("live")!.tasks[0].execution!.runs[0].remote?.dispatchRequested).toBe(true);
      dispatches++;
      throw Error("Dispatch reply lost.");
    }
    override async find() { finds++; return undefined; }
  }
  const adapter = new ActionsExecution(new GitHubActions(config), new TestExamActions({ ...config, exam: true }));
  adapter.examReady = true;
  const git = (...args: string[]) => execFileSync("git", [
    "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", ...args,
  ], { cwd: repo, encoding: "utf8", windowsHide: true }).trim();
  const live = new LiveFactory(ledger, repo, undefined, undefined, false, adapter);
  try {
    git("init", "-q");
    git("commit", "--allow-empty", "-qm", "base");
    const task = await live.create({ title: scope.title, testFile, instructions: scope.instructions }, {
      base: git("rev-parse", "HEAD"), id: scope.taskId,
      exam: { issueId: scope.issueId, number: scope.number, approvalId: scope.approvalId, paths: scope.paths },
    });
    const run = task.execution!.runs[0];
    live.approve(task.id, run.id);
    expect(() => live.approve(task.id, run.id)).toThrow();
    await expect.poll(() => finds).toBe(1);
    await live.close();
    const recovered = new LiveFactory(ledger, repo, undefined, undefined, false, adapter);
    try {
      await expect.poll(() => finds).toBe(2);
      expect(dispatches).toBe(1);
    } finally { await recovered.close(); }
  } finally {
    await live.close();
    rmSync(repo, { recursive: true, force: true });
  }
});
