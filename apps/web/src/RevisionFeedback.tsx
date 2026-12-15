import { apiFetch } from "./network";
import { useState } from "react";
import { feedbackInput } from "@factory/contracts";
import type { Criterion, Execution, ReviewSnapshot } from "@factory/contracts";

const empty = () => ({
  description: "",
  kind: "human",
  module: "",
  name: "",
  input: "",
  expected: "",
});
export function FeedbackEditor({
  url,
  snapshot,
  done,
  close,
}: {
  url: string;
  snapshot: ReviewSnapshot;
  done: () => void;
  close: () => void;
}) {
  const [feedback, setFeedback] = useState(""),
    [criteria, setCriteria] = useState([empty()]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const change = (
    i: number,
    key: keyof ReturnType<typeof empty>,
    value: string,
  ) =>
    setCriteria((cs) =>
      cs.map((c, n) => (n === i ? { ...c, [key]: value } : c)),
    );
  async function submit() {
    setBusy(true);
    setError("");
    try {
      const body = feedbackInput.safeParse({
        revision: snapshot.revision,
        feedback,
        criteria: criteria.map((c) =>
          c.kind === "human"
            ? { kind: "human", description: c.description }
            : {
                ...c,
                input: JSON.parse(c.input),
                expected: JSON.parse(c.expected),
              },
        ),
      });
      if (!body.success)
        throw Error(
          "Add a description for every criterion and a valid export example.",
        );
      const res = await apiFetch(url + "/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body.data),
      });
      if (!res.ok) throw Error((await res.json()).error);
      done();
    } catch (e) {
      setError(
        e instanceof SyntaxError
          ? "Enter a JSON scalar for the input and expected value."
          : e instanceof Error
            ? e.message
            : "Cannot submit feedback.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="feedback-editor"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h3>Request changes to {snapshot.revision.slice(0, 12)}</h3>
      <label>
        Requested modifications
        <textarea
          autoFocus
          required
          maxLength={1600}
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
        />
      </label>
      {criteria.map((c, i) => (
        <fieldset key={i}>
          <legend>Acceptance criterion {i + 1}</legend>
          <label>
            Criterion {i + 1}
            <input
              required
              maxLength={400}
              value={c.description}
              onChange={(e) => change(i, "description", e.target.value)}
            />
          </label>
          <label>
            Check {i + 1}
            <select
              aria-label={"Check " + (i + 1)}
              value={c.kind}
              onChange={(e) => change(i, "kind", e.target.value)}
            >
              <option value="human">Human judgment</option>
              <option value="example">Test an exported function</option>
            </select>
          </label>
          {c.kind === "example" && (
            <>
              {(["module", "name", "input", "expected"] as const).map(
                (k, n) => (
                  <label key={k}>
                    {["Module", "Export", "Input (JSON)", "Expected (JSON)"][n]}{" "}
                    {i + 1}
                    <input
                      required
                      placeholder={
                        ["lib/example.mjs", "formatCount", "0", '"Empty"'][n]
                      }
                      value={c[k]}
                      onChange={(e) => change(i, k, e.target.value)}
                    />
                  </label>
                ),
              )}
            </>
          )}
          {criteria.length > 1 && (
            <button
              type="button"
              className="btn"
              onClick={() => setCriteria((cs) => cs.filter((_, n) => n !== i))}
            >
              Remove criterion {i + 1}
            </button>
          )}
        </fieldset>
      ))}
      {criteria.length < 4 && (
        <button
          type="button"
          className="btn"
          onClick={() => setCriteria((cs) => [...cs, empty()])}
        >
          Add criterion
        </button>
      )}
      <button type="submit" disabled={busy} className="btn primary">
        Prepare follow-up
      </button>
      <button type="button" className="btn" onClick={close}>
        Close feedback
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
export function Criteria({ run }: { run: Execution }) {
  if (!run.followUp) return null;
  return (
    <div className="criterion-results">
      <p>{run.followUp.feedback}</p>
      <ul>
        {run.followUp.criteria.map((c: Criterion, i) => (
          <li key={i}>
            {c.description} ·{" "}
            <strong>
              {c.kind === "human"
                ? "Requires human judgment"
                : (run.criterionResults?.[i] ??
                  (run.ended ? "Unverified" : "Awaiting verification"))}
            </strong>
            {c.kind === "example" && (
              <small>
                {c.module} · {c.name}({JSON.stringify(c.input)}) →{" "}
                {JSON.stringify(c.expected)}
              </small>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
