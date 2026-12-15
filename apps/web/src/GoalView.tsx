import { apiFetch } from "./network";
import { useEffect, useState } from "react";
import type { Goal, GoalInput, ReviewSnapshot } from "@factory/contracts";
import { Diff } from "./CodeReview";
import "./goals.css";

type Projection = Goal & {
  activeIsland?: string;
  metrics: {
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    totalTokens: number;
    durationMs: number;
    toolCalls: number;
    transportRetries: number;
    runs: number;
    repairs: number;
    completed: number;
  };
};
const endpoint = "/api/live/goals";
const defaults: GoalInput = {
  objective: "",
  constraints: "",
  acceptance: "",
  paths: [],
  tokens: 96000,
  runTokens: 32000,
  maxRuns: 3,
  minutes: 30,
  internal: false,
};
export function GoalView({ openTask }: { openTask: (id: string) => void }) {
  const [list, setList] = useState<Projection[]>([]),
    [selected, select] = useState(""),
    [form, showForm] = useState(false),
    [input, setInput] = useState(defaults),
    [paths, setPaths] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [feedback, setFeedback] = useState(""),
    [diff, setDiff] = useState<ReviewSnapshot>();
  const goal = list.find((g) => g.id === selected) ?? list.at(-1),
    r = goal?.plans.at(-1);
  useEffect(() => {
    const c = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const res = await apiFetch(endpoint, { signal: c.signal });
        if (!res.ok) throw Error();
        const data = await res.json();
        if (!c.signal.aborted) setList(data);
      } catch {
        if (!c.signal.aborted) setError("Goal history unavailable.");
      } finally {
        if (!c.signal.aborted) timer = setTimeout(read, 900);
      }
    }
    void read();
    return () => {
      c.abort();
      clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    setDiff(undefined);
    setFeedback("");
  }, [goal?.id, goal?.head]);
  async function send(action: string, extra = "") {
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch(
        action === "create"
          ? endpoint
          : endpoint + "/" + goal!.id + "/" + action,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            action === "create"
              ? {
                  ...input,
                  paths: paths
                    .split(/[,\n]/)
                    .map((s) => s.trim())
                    .filter(Boolean),
                }
              : { revision: r?.revision ?? "", feedback: extra },
          ),
        },
      );
      const data = await res.json();
      if (!res.ok) throw Error(data.error);
      select(data.id);
      setList(await (await apiFetch(endpoint)).json());
      if (action === "create") {
        showForm(false);
        setInput(defaults);
        setPaths("");
      }
      setFeedback("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Goal command failed.");
    } finally {
      setBusy(false);
    }
  }
  const button = (label: string, action: string, extra = "") => (
    <button
      className="btn"
      disabled={busy}
      onClick={() => void send(action, extra)}
    >
      {label}
    </button>
  );
  return (
    <section className="goal-view">
      <div className="goal-actions">
        <button className="btn primary" onClick={() => showForm(!form)}>
          {form ? "Close goal editor" : "New goal"}
        </button>
        {list.length > 0 && (
          <label>
            Goal
            <select
              aria-label="Select goal"
              value={goal?.id}
              onChange={(e) => select(e.target.value)}
            >
              {list.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.input.objective}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {form && (
        <form
          className="panel goal-panel"
          onSubmit={(e) => {
            e.preventDefault();
            void send("create");
          }}
        >
          <h2>Development goal</h2>
          {(
            [
              ["Objective", "objective"],
              ["Constraints", "constraints"],
              ["Acceptance criteria", "acceptance"],
            ] as const
          ).map(([label, key]) => (
            <label key={key}>
              {label}
              <textarea
                required
                maxLength={600}
                value={input[key]}
                onChange={(e) => setInput({ ...input, [key]: e.target.value })}
              />
            </label>
          ))}
          <label>
            Allowed files (one path per line)
            <textarea
              required
              value={paths}
              onChange={(e) => setPaths(e.target.value)}
            />
          </label>
          <div className="goal-grid">
            {(
              [
                ["Goal token threshold", "tokens", 512000],
                ["Run token threshold", "runTokens", 128000],
                ["Maximum coding runs", "maxRuns", 10],
                ["Goal deadline (minutes)", "minutes", 90],
              ] as const
            ).map(([label, key, max]) => (
              <label key={key}>
                {label}
                <input
                  type="number"
                  required
                  min={key === "tokens" || key === "runTokens" ? 1000 : 1}
                  max={max}
                  value={input[key]}
                  onChange={(e) =>
                    setInput({ ...input, [key]: Number(e.target.value) })
                  }
                />
              </label>
            ))}
          </div>
          <label>
            <input
              type="checkbox"
              checked={input.internal}
              onChange={(e) =>
                setInput({ ...input, internal: e.target.checked })
              }
            />{" "}
            Authorize verified integration into the local goal branch
          </label>
          <p>
            Creating a plan starts one read-only Codex turn. Coding requires
            approval of the resulting plan.
          </p>
          <button className="btn primary" disabled={busy}>
            Generate plan
          </button>
        </form>
      )}
      {goal && (
        <article className="panel goal-panel">
          <h2>{goal.input.objective}</h2>
          <strong>
            {goal.status}
            {goal.activeIsland && " · " + goal.activeIsland + " island"}
          </strong>
          <p>{goal.input.constraints}</p>
          <p>Acceptance · {goal.input.acceptance}</p>
          <p>Allowed files · {goal.input.paths.join(", ")}</p>
          <p>
            {goal.input.internal
              ? "Verified local integration authorized on plan approval"
              : "Each branch advancement requires approval"}{" "}
            · {goal.input.maxRuns} runs · {goal.input.minutes} min ·{" "}
            {goal.input.runTokens.toLocaleString()} tokens/run
          </p>
          {goal.error && <p role="status">{goal.error}</p>}
          {r && (
            <>
              <h3>Execution plan</h3>
              <p>
                Revision{" "}
                <code title={r.revision}>{r.revision.slice(0, 12)}</code> ·{" "}
                {r.plan.risk} risk · {r.plan.riskReason}
              </p>
              <ol className="goal-steps">
                {r.plan.tasks.map((t) => {
                  const s = goal.steps.find((s) => s.key === t.key);
                  return (
                    <li key={t.key}>
                      <strong>{t.title}</strong> · {t.complexity} ·{" "}
                      {s?.status ?? "proposed"}
                      <p>{t.deliverable}</p>
                      <p>Depends on · {t.dependencies.join(", ") || "None"}</p>
                      <p>
                        Verification · {t.verification} ·{" "}
                        <code>{t.testFile}</code>
                      </p>
                      <small>
                        {t.key} · {t.paths.join(", ")}
                      </small>
                      {s && (
                        <>
                          <p>{s.diagnostics.at(-1)}</p>
                          {s.base && (
                            <button
                              className="btn"
                              onClick={() => openTask(s.taskId)}
                            >
                              Inspect task and revisions
                            </button>
                          )}
                          {s.checks.length > 0 && (
                            <details>
                              <summary>
                                {s.checks.length} verification checks
                              </summary>
                              {s.checks.map((c, i) => (
                                <p key={i}>
                                  {c.name} · {c.detail} · exit {c.exit}
                                </p>
                              ))}
                            </details>
                          )}
                        </>
                      )}
                    </li>
                  );
                })}
              </ol>
            </>
          )}
          <div className="goal-actions">
            {goal.status === "review" && (
              <>
                {r?.plan.risk === "ordinary" &&
                  button("Approve exact plan", "approve")}
                {button("Reject plan", "reject")}
              </>
            )}
            {!goal.approved &&
              ["review", "blocked", "rejected"].includes(goal.status) && (
                <>
                  <label>
                    Plan feedback
                    <input
                      value={feedback}
                      onChange={(e) => setFeedback(e.target.value)}
                    />
                  </label>
                  {button("Request revised plan", "replan", feedback)}
                </>
              )}
            {goal.status === "running" && button("Pause goal", "pause")}
            {goal.status === "paused" && button("Resume goal", "resume")}
            {goal.status === "blocked" &&
              !goal.input.internal &&
              goal.steps.some((s) => s.status === "verified") &&
              button(
                "Advance verified revision",
                "advance",
                goal.steps.find((s) => s.status === "verified")!.revision,
              )}
            {!["cancelled", "completed"].includes(goal.status) &&
              button("Cancel goal", "cancel")}
          </div>
          <h3>Resource use</h3>
          <p>
            {goal.metrics.completed}/{r?.plan.tasks.length ?? 0} tasks complete
            · {goal.metrics.runs} runs · {goal.metrics.repairs} repairs ·{" "}
            {Math.round(goal.metrics.durationMs / 1000)} s
          </p>
          <p>
            {goal.metrics.totalTokens.toLocaleString()} /{" "}
            {goal.input.tokens.toLocaleString()} reported tokens · input{" "}
            {goal.metrics.inputTokens} (cached {goal.metrics.cachedInputTokens})
            · output {goal.metrics.outputTokens} · {goal.metrics.toolCalls} tool
            calls · {goal.metrics.transportRetries} transport retries
          </p>
          {goal.metrics.totalTokens >= goal.input.tokens * 0.8 && (
            <p role="status">Goal token warning threshold reached.</p>
          )}
          <h3>Combined deliverable</h3>
          <p>
            <code>{goal.branch}</code> · <code>{goal.head.slice(0, 12)}</code>
          </p>
          {goal.head !== goal.base && (
            <button
              className="btn"
              onClick={async () => {
                try {
                  const res = await apiFetch(
                    endpoint + "/" + goal.id + "/diff",
                  );
                  if (!res.ok) throw Error();
                  setDiff(await res.json());
                } catch {
                  setError("Cannot load combined diff.");
                }
              }}
            >
              Review combined diff
            </button>
          )}
          {goal.reviewed && (
            <p>
              Operator reviewed commit {goal.reviewed.commit.slice(0, 12)} ·{" "}
              {goal.reviewed.at}
            </p>
          )}
          {diff &&
            goal.status === "completed" &&
            !goal.reviewed &&
            button("Mark combined result reviewed", "reviewed", goal.head)}
          {diff?.files.map((f) => (
            <details key={f.path}>
              <summary>{f.path}</summary>
              {f.patch ? <Diff patch={f.patch} /> : f.reason}
            </details>
          ))}
          <details>
            <summary>Goal history</summary>
            {goal.log.map((e, i) => (
              <p key={i}>
                {e.at} · {e.detail}
              </p>
            ))}
            {goal.plans.map((p, i) => (
              <details key={p.revision}>
                <summary>
                  Plan {i + 1} · {p.revision.slice(0, 12)}
                </summary>
                <p>{p.feedback}</p>
                {p.plan.tasks.map((t) => (
                  <p key={t.key}>
                    {t.title} · {t.deliverable}
                  </p>
                ))}
              </details>
            ))}
          </details>
        </article>
      )}
    </section>
  );
}
