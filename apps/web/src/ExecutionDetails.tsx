import type { Task } from "@factory/contracts";
import { useReducer, useState } from "react";
import { RevisionComparison } from "./RevisionComparison";
import { Criteria } from "./RevisionFeedback";
import { CodeReview } from "./CodeReview";
export function ExecutionDetails({
  task,
  disabled,
  action,
}: {
  task: Task;
  disabled: boolean;
  action: (action: string, body: unknown) => void;
}) {
  const [reviewVersion, reviewChanged] = useReducer(
    (version: number) => version + 1,
    0,
  );
  const execution = task.execution!;
  const run = execution.runs.at(-1)!;
  const [tokenLimit, setTokenLimit] = useState(run.tokenLimit ?? 32000);
  return (
    <section className="execution" id="execution-summary">
      <p>{execution.instructions}</p>
      <h3>Execution</h3>
      <dl>
        <dt>State</dt>
        <dd>{run.status}</dd>
        <dt>Base commit</dt>
        <dd>{run.base.slice(0, 12)}</dd>
        <dt>Token threshold</dt>
        <dd>{(run.tokenLimit ?? 32000).toLocaleString()} reported tokens</dd>
        <dt>Verification</dt>
        <dd>
          {execution.testFile
            ? "node --test " + execution.testFile
            : "No verification command selected"}
        </dd>
      </dl>
      {run.followUp && (
        <section>
          <h3>Follow-up {run.followUp.depth}</h3>
          <p>
            From revision {run.followUp.revision.slice(0, 12)} · source commit{" "}
            {run.followUp.sourceCommit.slice(0, 12)}
          </p>
          <Criteria run={run} />
        </section>
      )}
      {!task.goal && run.status === "pending" && (
        <>
          <p>
            Start Codex in a new local worktree using your signed-in account.
            The runner can edit files and run local commands.
          </p>
          <button
            className="btn primary"
            disabled={disabled}
            onClick={() => action("approve", { runId: run.id })}
          >
            {run.followUp ? "Approve follow-up" : "Approve start"}
          </button>
        </>
      )}
      {["pending", "starting", "running", "verifying"].includes(run.status) && (
        <button
          className="btn"
          disabled={disabled}
          onClick={() => action("cancel", {})}
        >
          Cancel run
        </button>
      )}
      {task.goal && (
        <p>
          Authorized by goal plan {task.goal.revision.slice(0, 12)} ·{" "}
          {task.goal.key}
        </p>
      )}
      {!task.goal &&
        ["interrupted", "timed_out", "failed"].includes(run.status) &&
        execution.runs.filter(
          (r) => r.followUp?.revision === run.followUp?.revision,
        ).length <= (task.execution?.retryLimit ?? 1) && (
          <>
            <label>
              Retry token threshold
              <input
                type="number"
                min={1}
                max={128000}
                value={tokenLimit}
                onChange={(e) => setTokenLimit(Number(e.target.value))}
              />
            </label>
            <button
              className="btn"
              disabled={disabled}
              onClick={() => action("retry", { tokenLimit })}
            >
              Request retry
            </button>
          </>
        )}
      <RevisionComparison task={task} reviewVersion={reviewVersion} />
      {execution.runs.toReversed().map((r, index) => (
        <div key={r.id} id={"attempt-" + r.id}>
          <h3>Attempt {execution.runs.length - index}</h3>
          <dl>
            <dt>Run ID</dt>
            <dd>{r.id}</dd>
            {r.remote?.githubId && (
              <>
                <dt>GitHub Actions run</dt>
                <dd>{r.remote.githubId}</dd>
                {r.remote.runnerSeconds !== undefined && (
                  <>
                    <dt>Hosted runner duration</dt>
                    <dd>{r.remote.runnerSeconds} s</dd>
                  </>
                )}
              </>
            )}
            {r.remote?.revision && (
              <>
                <dt>Verified commit</dt>
                <dd>{r.remote.revision}</dd>
              </>
            )}
            <dt>Approval</dt>
            <dd>
              {r.decision ?? "Pending"}
              {r.decided ? " · " + new Date(r.decided).toLocaleString() : ""}
            </dd>
            {r.branch && (
              <>
                <dt>Branch</dt>
                <dd>{r.branch}</dd>
                <dt>Worktree</dt>
                <dd>{r.worktree}</dd>
              </>
            )}
            {r.threadId && (
              <>
                <dt>Codex thread</dt>
                <dd>{r.threadId}</dd>
              </>
            )}
            {r.turnId && (
              <>
                <dt>Codex turn</dt>
                <dd>{r.turnId}</dd>
              </>
            )}
            {r.totalTokens !== undefined && (
              <>
                <dt>Reported tokens</dt>
                <dd>{r.totalTokens.toLocaleString()}</dd>
              </>
            )}
            <dt>Usage</dt>
            <dd>
              {r.model ?? "Model unavailable"} ·{" "}
              {r.effort ?? "effort unavailable"}
              <br />
              Input {r.inputTokens?.toLocaleString() ?? "—"} · cached input{" "}
              {r.cachedInputTokens?.toLocaleString() ?? "—"} · output{" "}
              {r.outputTokens?.toLocaleString() ?? "—"}
              <br />
              Tool calls {r.toolCalls ?? "—"} · tool failures{" "}
              {r.toolFailures ?? "—"} · transport retries{" "}
              {r.transportRetries ?? "—"}
              <br />
              {r.decided && (
                <>
                  Approval wait{" "}
                  {Math.round(
                    (Date.parse(r.decided) - Date.parse(r.requested)) / 1000,
                  )}
                  s ·{" "}
                </>
              )}
              {r.ended && r.decided && (
                <>
                  Duration{" "}
                  {Math.round(
                    (Date.parse(r.ended) - Date.parse(r.decided)) / 1000,
                  )}
                  s
                </>
              )}
              <br />
              {r.budgetPolicy === "warn"
                ? "Warn only"
                : "Interrupt after reported usage exceeds threshold"}
              {r.warned ? " · soft warning reached" : ""}
            </dd>
            {r.ended && (
              <>
                <dt>Outcome</dt>
                <dd>{r.status}</dd>
                <dt>Changed files</dt>
                <dd>
                  {r.files.length
                    ? r.files.map((f) => <div key={f}>{f}</div>)
                    : "No changes recorded"}
                </dd>
              </>
            )}
            {r.verification && (
              <>
                <dt>Test result</dt>
                <dd>
                  {r.verification.passed} of {r.verification.tests} passed ·
                  exit {r.verification.exitCode}
                </dd>
              </>
            )}
            {r.error && (
              <>
                <dt>Detail</dt>
                <dd>{r.error}</dd>
              </>
            )}
          </dl>
          {r.followUp && <Criteria run={r} />}
          {(r.status === "completed" ||
            (r.status === "failed" && r.revisionId)) && (
            <CodeReview
              id={task.id}
              run={r}
              latest={!task.goal && index === 0}
              reviewChanged={reviewChanged}
            />
          )}
        </div>
      ))}
    </section>
  );
}
