import { apiFetch } from "./network";
import { useEffect, useState } from "react";
import type {
  Execution,
  Task,
  RevisionEntry,
  ReviewFile,
  FactoryEvent,
} from "@factory/contracts";
import { Diff } from "./CodeReview";
import { Criteria } from "./RevisionFeedback";
import { eventText } from "./ui";

export function AttemptLog({ id, run }: { id: string; run: Execution }) {
  const [open, setOpen] = useState(false),
    [events, setEvents] = useState<FactoryEvent[]>(),
    [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    const c = new AbortController();
    (async () => {
      const found: FactoryEvent[] = [];
      let before = "";
      for (;;) {
        const res = await apiFetch(
          "/api/live/tasks/" + encodeURIComponent(id) + "/history" + before,
          { signal: c.signal },
        );
        if (!res.ok) throw Error("Cannot load run history.");
        const page = (await res.json()) as FactoryEvent[];
        found.push(...page.filter((e) => e.runId === run.id));
        if (page.length < 256 || page.at(-1)!.timestamp < run.requested) break;
        before = "?before=" + page.at(-1)!.sequence;
      }
      setEvents(found.reverse());
    })().catch(() => {
      if (!c.signal.aborted) setError("Cannot load run history.");
    });
    return () => c.abort();
  }, [open, id, run.id, run.requested, run.ended]);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Execution log</summary>
      {error ||
        events?.map((e) => (
          <div key={e.id}>
            <time>{new Date(e.timestamp).toLocaleTimeString()}</time> ·{" "}
            {e.type === "run.activity" ? e.payload.detail : eventText(e)}
          </div>
        ))}
    </details>
  );
}
export function RevisionComparison({
  task,
  reviewVersion,
}: {
  task: Task;
  reviewVersion: number;
}) {
  const [opened, setOpen] = useState(false),
    [entries, setEntries] = useState<RevisionEntry[]>([]),
    [left, setLeft] = useState(""),
    [right, setRight] = useState(""),
    [file, setFile] = useState(0),
    [error, setError] = useState("");
  const [delta, setDelta] = useState<{
    files: ReviewFile[];
    inherited: string[];
    fromStatus: string;
    toStatus: string;
  }>();
  const url = "/api/live/tasks/" + encodeURIComponent(task.id) + "/revisions",
    runs = task.execution!.runs;
  const version = runs.map((r) => r.revisionId ?? r.status).join("|");
  useEffect(() => {
    if (!opened) return;
    const c = new AbortController();
    (async () => {
      const r = await apiFetch(url, { signal: c.signal });
      if (!r.ok) throw Error();
      const data = (await r.json()) as RevisionEntry[];
      setEntries(data);
      setLeft(data.at(-2)?.revision ?? "");
      setRight(data.at(-1)?.revision ?? "");
    })().catch(() => {
      if (!c.signal.aborted) setError("Cannot load revision history.");
    });
    return () => c.abort();
  }, [opened, url, version]);
  useEffect(() => {
    if (!left || !right) return;
    const c = new AbortController();
    setDelta(undefined);
    setError("");
    (async () => {
      const r = await apiFetch(
        url + "/compare?" + new URLSearchParams({ from: left, to: right }),
        { signal: c.signal },
      );
      if (!r.ok) throw Error();
      setDelta(await r.json());
      setFile(0);
    })().catch(() => {
      if (!c.signal.aborted) setError("Cannot compare these revisions.");
    });
    return () => c.abort();
  }, [url, left, right, reviewVersion]);
  if (!runs.some((r) => r.followUp)) return null;
  if (!opened)
    return (
      <button className="btn" onClick={() => setOpen(true)}>
        Compare revisions
      </button>
    );
  function card(
    side: "Earlier" | "Compared",
    id: string,
    change: (v: string) => void,
    status?: string,
  ) {
    const rev = entries.find((r) => r.revision === id),
      run = runs.find((r) => r.id === rev?.runId);
    return (
      <section>
        <label>
          {side} revision
          <select
            aria-label={side + " revision"}
            value={id}
            onChange={(e) => change(e.target.value)}
          >
            {entries.map((r, i) => (
              <option key={r.revision} value={r.revision}>
                Revision {i + 1} · {r.revision.slice(0, 12)}
              </option>
            ))}
          </select>
        </label>
        {run && rev && (
          <>
            <p>
              {run.status} · {status?.replaceAll("_", " ")}
            </p>
            <dl>
              <dt>Tests passed</dt>
              <dd>
                {run.verification
                  ? run.verification.passed + "/" + run.verification.tests
                  : "Unavailable"}
              </dd>
              <dt>Reported tokens</dt>
              <dd>{run.totalTokens?.toLocaleString() ?? "Unavailable"}</dd>
              <dt>Duration</dt>
              <dd>
                {run.ended && run.decided
                  ? Math.round(
                      (Date.parse(run.ended) - Date.parse(run.decided)) / 1000,
                    ) + " s"
                  : "Unavailable"}
              </dd>
              <dt>Snapshot commit</dt>
              <dd title={rev.commit}>{rev.commit.slice(0, 12)}</dd>
              <dt>Parent</dt>
              <dd>{rev.parent?.slice(0, 12) ?? "Initial revision"}</dd>
            </dl>
            <Criteria run={run} />
            <button
              className="btn"
              onClick={() =>
                document
                  .getElementById("attempt-" + run.id)
                  ?.scrollIntoView({ block: "start" })
              }
            >
              Inspect execution
            </button>
            <AttemptLog id={task.id} run={run} />
          </>
        )}
      </section>
    );
  }
  const selected = delta?.files[file];
  return (
    <section className="revision-comparison" aria-label="Revision comparison">
      <h3>Revision comparison</h3>
      {entries.length < 2 && (
        <p>Two retained revisions are needed to compare their changes.</p>
      )}
      <div className="comparison-cards">
        {card("Earlier", left, setLeft, delta?.fromStatus)}
        {card("Compared", right, setRight, delta?.toStatus)}
      </div>
      <h3>Changes between revisions</h3>
      <p>Line comparison ignores CRLF/LF differences.</p>
      <div className="review-files">
        {delta?.files.map((f, i) => (
          <button
            key={f.path}
            aria-pressed={i === file}
            onClick={() => setFile(i)}
          >
            {f.status} {f.path}
          </button>
        ))}
      </div>
      {selected?.patch && <Diff patch={selected.patch} />}{" "}
      {selected && !selected.patch && !selected.reason && (
        <p>Only line endings changed.</p>
      )}
      {selected?.reason && <p>{selected.reason}</p>}
      {delta && !delta.files.length && <p>Identical file contents.</p>}
      {Boolean(delta?.inherited.length) && (
        <p>
          Unchanged from the earlier revision · {delta?.inherited.join(", ")}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
