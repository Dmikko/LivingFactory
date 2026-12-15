import { apiFetch } from "./network";
import { useEffect, useState } from "react";
import "./review.css";
import { FeedbackEditor } from "./RevisionFeedback";
import type {
  Execution,
  ReviewHistory,
  ReviewSnapshot,
} from "@factory/contracts";

export function Diff({ patch }: { patch: string }) {
  let old = 0,
    next = 0,
    hunk = false;
  return (
    <div className="patch" role="region" aria-label="Unified diff" tabIndex={0}>
      {patch
        .split("\n")
        .filter(Boolean)
        .map((line, i) => {
          const header = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
          if (header) {
            old = Number(header[1]);
            next = Number(header[2]);
            hunk = true;
          }
          if (!hunk && patch.includes("\n@@ ")) return null;
          const type = header
            ? "hunk"
            : line[0] === "+"
              ? "add"
              : line[0] === "-"
                ? "del"
                : "context";
          return (
            <div key={i} className={"patch-line " + type}>
              <span>
                {hunk && !header && " -".includes(line[0]) ? old++ : ""}
              </span>
              <span>
                {hunk && !header && " +".includes(line[0]) ? next++ : ""}
              </span>
              <code>
                {line
                  .split(
                    /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:import|from|export|function|return|const|let|async|await|class|if|else|true|false|null)\b)/g,
                  )
                  .map((part, n) => (n % 2 ? <b key={n}>{part}</b> : part))}
              </code>
            </div>
          );
        })}
    </div>
  );
}
export function CodeReview({
  id,
  run,
  latest,
  reviewChanged,
}: {
  id: string;
  run: Execution;
  latest: boolean;
  reviewChanged: () => void;
}) {
  const url =
    "/api/live/tasks/" +
    encodeURIComponent(id) +
    "/runs/" +
    encodeURIComponent(run.id) +
    "/review";
  const [opened, setOpen] = useState(false),
    [snap, setSnap] = useState<ReviewSnapshot>(),
    [history, setHistory] = useState<ReviewHistory>(),
    [editor, setEditor] = useState(false),
    [file, setFile] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [currentView, setCurrentView] = useState(false),
    [refresh, reload] = useState(0);
  const reviewStatus = history?.records
    .map((r) => r.revision + " " + r.status)
    .join("|");
  useEffect(() => {
    if (reviewStatus) reviewChanged();
  }, [reviewStatus, reviewChanged]);
  const active = history?.records.some((r) => r.status === "integrating");
  useEffect(() => {
    if (!opened) return;
    const ctrl = new AbortController();
    async function read() {
      try {
        const res = await apiFetch(url + (currentView ? "?current=1" : ""), {
          signal: ctrl.signal,
        });
        const data = await res.json();
        if (!res.ok) throw Error(data.error);
        setSnap(data);
        setFile(0);
      } catch (e) {
        if (!ctrl.signal.aborted)
          setError(e instanceof Error ? e.message : "Cannot load diff.");
      }
    }
    void read();
    return () => ctrl.abort();
  }, [opened, url, refresh, currentView]);
  useEffect(() => {
    if (!opened) return;
    const ctrl = new AbortController();
    async function read() {
      try {
        const res = await apiFetch(url + "/history", { signal: ctrl.signal });
        if (!res.ok) throw Error();
        setHistory(await res.json());
      } catch {
        if (!ctrl.signal.aborted) setError("Could not read review history.");
      }
    }
    void read();
    const timer = active ? setInterval(read, 1200) : undefined;
    return () => {
      ctrl.abort();
      clearInterval(timer);
    };
  }, [url, opened, active, refresh]);
  async function decide(action: string, revision = snap?.revision) {
    if (!snap) return;
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, revision }),
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error);
      setHistory(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Command failed.");
    } finally {
      setBusy(false);
    }
  }
  if (!opened)
    return (
      <button className="btn" onClick={() => setOpen(true)}>
        Review changes
      </button>
    );
  const entry = history?.records.find((r) => r.revision === snap?.revision),
    selected = snap?.files[file];
  const locked = busy || active || Boolean(entry?.commit_id);
  return (
    <section className="code-review" aria-label="Code review">
      <h3>Code review</h3>
      {snap && (
        <>
          <p>
            Revision{" "}
            <code title={snap.revision}>{snap.revision.slice(0, 12)}</code> ·
            target <code>{snap.target.slice(0, 12)}</code>
          </p>
          <div className="review-files">
            {snap.files.map((f, i) => (
              <button
                key={f.path}
                aria-pressed={file === i}
                onClick={() => setFile(i)}
              >
                <strong>{f.status}</strong>{" "}
                {f.previous ? f.previous + " → " : ""}
                {f.path}
              </button>
            ))}
          </div>
          {selected?.patch && <Diff patch={selected.patch} />}
          {selected?.reason && <p>{selected.reason} · preview withheld</p>}
          {run.verification && (
            <p>
              Execution tests · {run.verification.passed}/
              {run.verification.tests} passed
            </p>
          )}
          <div className="review-actions">
            <button
              className="btn primary"
              disabled={
                locked ||
                !latest ||
                run.status !== "completed" ||
                !snap.eligible ||
                entry?.status === "approved"
              }
              onClick={() => decide("approved")}
            >
              Approve revision
            </button>
            <button
              className="btn"
              disabled={
                busy ||
                active ||
                !latest ||
                !snap.eligible ||
                (run.followUp?.depth ?? 0) >= 3
              }
              onClick={() => setEditor(true)}
            >
              Request changes
            </button>
            <button
              className="btn"
              disabled={locked}
              onClick={() => decide("rejected")}
            >
              Reject
            </button>
            {entry?.status === "approved" && latest && (
              <button
                className="btn primary"
                disabled={busy || active}
                onClick={() => decide("integrate")}
              >
                Integrate locally
              </button>
            )}
          </div>
          {editor && (
            <FeedbackEditor
              url={url}
              snapshot={snap}
              close={() => setEditor(false)}
              done={() => {
                setEditor(false);
                reload((v) => v + 1);
                document.getElementById("execution-summary")?.scrollIntoView();
              }}
            />
          )}
        </>
      )}
      <button
        className="btn"
        disabled={busy || active}
        onClick={() => {
          setError("");
          setCurrentView(true);
          setSnap(undefined);
          reload((v) => v + 1);
        }}
      >
        Reload review
      </button>
      {error && <p role="alert">{error}</p>}
      {history?.records.map((r) => (
        <div key={r.revision}>
          <h3>
            {r.status.replaceAll("_", " ")} · {r.revision.slice(0, 12)}
          </h3>
          {r.branch && (
            <p>
              {r.branch}
              <br />
              <code>{r.commit_id}</code>
            </p>
          )}
          {r.checks.map((c) => (
            <div key={c.name}>
              {c.name} · {c.detail}
              {c.exit === null ? "" : " · exit " + c.exit}
            </div>
          ))}
          {r.commit_id &&
            ["verification_failed", "interrupted"].includes(r.status) && (
              <button
                className="btn"
                disabled={busy || active}
                onClick={() => decide("integrate", r.revision)}
              >
                Recheck integration
              </button>
            )}
        </div>
      ))}
      {Boolean(history?.audit.length) && (
        <details>
          <summary>Review history</summary>
          {history?.audit.map((a, i) => (
            <p key={i}>
              <time>{new Date(a.occurred).toLocaleString()}</time> · {a.status}
              <br />
              {a.detail}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
