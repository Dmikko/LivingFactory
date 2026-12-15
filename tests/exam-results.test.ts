import { it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Exam } from "../apps/api/src/exam";
import type { GitHubExam } from "../apps/api/src/github-exam";
import { Ledger } from "../apps/api/src/ledger";
import type { LiveFactory } from "../apps/api/src/live";

it.each([
  ["timed_out", "Stuck"],
  ["cancelled", "Stuck"],
  ["failed", "Waiting for you"],
])(
  "reconciles %s once and retains blocked state",
  async (status, destination) => {
    const ledger = new Ledger(":memory:");
    const labels = [{ name: "Building" }];
    const notes: string[] = [];
    const gh = {
      operator: 1,
      issue: async () => ({
        id: 8,
        number: 2,
        user: { id: 1, type: "User" },
        state: "open",
        labels,
      }),
      comment: async (_n: number, _marker: string, text: string) => {
        notes.push(text);
      },
      request: async (
        path: string,
        verb: string,
        body?: { labels: string[] },
      ) => {
        if (verb === "POST") labels.push({ name: body!.labels[0] });
        else
          labels.splice(
            labels.findIndex(
              (l) => l.name === decodeURIComponent(path.split("/").at(-1)!),
            ),
            1,
          );
      },
    };
    const live = {
      state: {
        tasks: [
          {
            id: "t",
            execution: {
              runs: [
                {
                  id: "r",
                  status,
                  examResult:
                    status === "failed"
                      ? { kind: "question", message: "Which queue?" }
                      : undefined,
                },
              ],
            },
          },
        ],
      },
    };
    ledger.db
      .prepare("INSERT INTO exam_cases VALUES(?,?)")
      .run(
        "8",
        JSON.stringify({
          id: "8",
          number: 2,
          attempts: [
            { approval: "e", taskId: "t", runId: "r", status: "running" },
          ],
        }),
      );
    const exam = new Exam(
      ledger,
      live as unknown as LiveFactory,
      gh as unknown as GitHubExam,
    );
    try {
      await exam.action(2, "result");
      await exam.action(2, "result");
      expect(labels.map((l) => l.name)).toEqual([destination]);
      expect(notes).toHaveLength(1);
      expect(notes[0]).toContain(status === "failed" ? "Which queue?" : status);
    } finally {
      ledger.db.close();
    }
  },
);
it("exports four inactive workflows with private credential references and a connected language model", () => {
  const files = readdirSync("workflows/exam");
  expect(files).toHaveLength(4);
  for (const file of files) {
    const workflow = JSON.parse(readFileSync("workflows/exam/" + file, "utf8"));
    expect(workflow.active).toBe(false);
    for (const n of workflow.nodes) {
      if (n.type === "n8n-nodes-base.httpRequest") {
        expect(n.parameters.url).toMatch(/^=?http:\/\/core:8082\/v1\//);
        expect(n.credentials.httpHeaderAuth.name).toBeTruthy();
      }
    }
    if (file.startsWith("LF-01")) {
      expect(
        workflow.connections["Refinement model"].ai_languageModel[0][0].node,
      ).toBe("Refine specification");
      expect(
        workflow.nodes.some((n: { type: string }) =>
          n.type.endsWith(".chainLlm"),
        ),
      ).toBe(true);
    }
  }
});
