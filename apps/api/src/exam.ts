import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Execution, ReviewSnapshot, Task } from "@factory/contracts";
import type { Issue, IssueEvent, Comment, GitHubExam } from "./github-exam.ts";
import { Conflict, LiveFactory } from "./live.ts";
import { Ledger } from "./ledger.ts";
import { plumbing } from "./revision.ts";
import { verifyViaOracle } from "./oracle-verification.ts";
import { verifyIntegration, type Check } from "./verification.ts";
import { examApproval, examFiles, examJob } from "./actions-exam.ts";

export const states = [
  "Ideas",
  "Refining",
  "Ready for approval",
  "Approved",
  "Building",
  "Waiting for you",
  "Stuck",
  "Your QA",
  "Done",
] as const;
type State = (typeof states)[number];
export type RefinementMode = "fixture" | "once" | "feedback" | "manual";
const intakeStates = ["Ideas", "Refining", "Ready for approval"] as const;
const bounded = z.string().trim().min(1).max(450);
export const specification = z
  .object({
    what: bounded,
    why: bounded,
    constraints: bounded,
    acceptance: z.array(bounded).min(1).max(5),
    paths: z
      .array(
        z
          .string()
          .max(150)
          .regex(/^(?:[\w.-]+\/)*[\w-]+\.[\w.-]+$/)
          .refine(
            (p) =>
              !p
                .split("/")
                .some((s) => s === ".." || s === "." || s === ".git"),
          ),
      )
      .min(1)
      .max(12),
    testFile: z
      .string()
      .max(150)
      .regex(/^(?:[\w-]+\/)*[\w-]+\.test\.[cm]?js$/),
    questions: z.array(bounded).max(4),
  })
  .strict()
  .refine((s) => s.paths.includes(s.testFile), "Node test must be in scope")
  .refine(
    (s) =>
      [s.what, s.constraints, ...s.paths, ...s.acceptance].join(", ").length <=
      1720,
    "Specification exceeds the coding instruction budget.",
  );
type Spec = z.infer<typeof specification>;
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const recoveryManifest = z.object({
  issueId: z.int().positive(),
  issueNumber: z.int().positive(),
  executionId: z.string().regex(/^[1-9]\d*$/),
  claimId: z.uuid(),
  stamp: sha256,
  outputHash: sha256,
  spec: z.unknown(),
}).strict();
type RecoveryReceipt = {
  executionId: string;
  claimId: string;
  stamp: string;
  outputHash: string;
  authorizedAt: string;
  commentId?: number;
  completedAt?: string;
};
type Attempt = {
  approval: string;
  taskId: string;
  base: string;
  spec: Spec;
  runId?: string;
  revision?: string;
  head?: string;
  checks: Check[];
  status:
    "queued" | "running" | "question" | "stuck" | "verifying" | "verified";
  detail?: string;
  flagged?: boolean;
  published?: boolean;
  prRequested?: boolean;
  remote?: boolean;
  pr?: number;
  answer?: string;
  feedbackAfter?: string;
  feedback?: string;
  review?: { id: number; body: string; submitted_at: string };
};
type Case = {
  id: string;
  number: number;
  attempts: Attempt[];
  manual?: boolean;
  claim?: { id: string; stamp: string; count: number; expires: number };
  fixtureClaim?: { id: string; stamp: string; expires: number; validated?: boolean };
  oneShotClaimed?: boolean;
  recovery?: RecoveryReceipt;
  feedbackClaim?: {
    id: string;
    stamp: string;
    issueHash: string;
    parentId: number;
    feedbackId: number;
    expires: number;
    outputHash?: string;
  };
  refinement?: { stamp: string; issueHash: string };
};
function dispatchInstructions(spec: Spec, feedback?: string) {
  const instructions = [
    spec.what,
    "Constraints: " + spec.constraints,
    "Acceptance: " + spec.acceptance.join("; "),
    "Files: " + spec.paths.join(", "),
    "Feedback: " + (feedback ?? ""),
    "Return done, question, or stuck. Ask before guessing. Never publish changes.",
  ].join("\n");
  if (instructions.length > 2500)
    throw new Conflict("Approved specification exceeds runner scope limit.");
  return instructions;
}

const fingerprint = (s: unknown) =>
  createHash("sha256").update(JSON.stringify(s)).digest("hex");
export function approvedByOwner(
  issue: Issue,
  events: IssueEvent[],
  owner: number,
) {
  const edge = events.filter((e) => e.label?.name === "Approved").at(-1);
  if (
    issue.pull_request ||
    issue.state !== "open" ||
    issue.user.id !== owner ||
    issue.user.type !== "User" ||
    !issue.labels.some((l) => l.name === "Approved") ||
    edge?.event !== "labeled" ||
    edge.actor?.id !== owner ||
    edge.actor.type !== "User"
  )
    throw new Conflict(
      "An owner-authored issue and current human approval are required.",
    );
  return edge;
}
export const flagFiles = (files: ReviewSnapshot["files"]) =>
  files.some((f) =>
    [f.path, f.previous ?? ""].some(
      (p) =>
        p.startsWith(".github/") ||
        ((/(^|\/)(tests?|__tests__)\//.test(p) || /\.(test|spec)\./.test(p)) &&
          f.status !== "A"),
    ),
  );
function publicNote(s: string) {
  return s
    .replace(
      /(?:gh[pousr]_|sk-)[\w-]{12,}|-----BEGIN[^\n]+|Bearer\s+\S+/gi,
      "[redacted]",
    )
    .replace(/@/g, "＠")
    .slice(0, 1400);
}
type PR = {
  number: number;
  state: string;
  merged_at: string | null;
  html_url: string;
  user?: { id: number; type: string };
  merged_by?: { id: number; type: string } | null;
  head: { sha: string; ref: string; repo: { full_name: string } | null };
  base: { ref: string; repo?: { full_name: string } };
};
type ExamIssue = {
  n: number;
  i: Issue;
  c: Case;
  a?: Attempt;
  has: (state: string) => boolean;
};
type RefinementInput = { stamp?: string; claimId?: string; spec?: unknown };
type ExamReply = Record<string, unknown> & { stamp?: string; claimId?: string };
export class Exam {
  private ledger: Ledger;
  private live: LiveFactory;
  private gh: GitHubExam;
  private verify: typeof verifyIntegration;
  private readonly refinementMode?: RefinementMode;
  private readonly oracleVerifierSocket?: string;
  private busy = false;
  private jobs = new Map<string, Promise<void>>();
  constructor(
    ledger: Ledger,
    live: LiveFactory,
    gh: GitHubExam,
    verify = verifyIntegration,
    refinementMode?: RefinementMode,
    oracleVerifierSocket?: string,
  ) {
    this.ledger = ledger;
    this.live = live;
    this.gh = gh;
    this.verify = verify;
    this.refinementMode = refinementMode;
    this.oracleVerifierSocket = oracleVerifierSocket;
  }
  private load(i: Issue): Case {
    const row = this.ledger.db
      .prepare("SELECT projection FROM exam_cases WHERE issue_id=?")
      .get(String(i.id));
    return row
      ? JSON.parse(String(row.projection))
      : { id: String(i.id), number: i.number, attempts: [] };
  }
  private save(c: Case) {
    this.ledger.db
      .prepare(
        "INSERT INTO exam_cases(issue_id,projection) VALUES(?,?) ON CONFLICT(issue_id) DO UPDATE SET projection=excluded.projection",
      )
      .run(c.id, JSON.stringify(c));
  }
  private async label(i: Issue, from: State, to: Exclude<State, "Approved">) {
    if (!i.labels.some((l) => l.name === from))
      throw new Conflict("Issue state changed.");
    await this.gh.request("/issues/" + i.number + "/labels", "POST", {
      labels: [to],
    });
    for (const label of i.labels.filter(
      (l) => states.includes(l.name as State) && l.name !== to,
    )) {
      await this.gh.request(
        "/issues/" + i.number + "/labels/" + encodeURIComponent(label.name),
        "DELETE",
      );
    }
  }
  private async owned(n: number) {
    const i = await this.gh.issue(n);
    if (
      i.user.id !== this.gh.operator ||
      i.user.type !== "User" ||
      i.pull_request
    )
      throw new Conflict("Issue is outside the exam policy.");
    return i;
  }
  async list(phase: string, issueNumber?: number) {
    if (phase === "intake" && issueNumber !== undefined) {
      const i = await this.owned(issueNumber);
      const eligible = i.labels.some((label) =>
        intakeStates.some((state) => label.name === state),
      );
      return i.state === "open" && eligible
        ? [{ number: i.number }]
        : [];
    }
    const labels: Record<string, State[]> = {
      intake: [...intakeStates],
      dispatch: ["Approved"],
      results: ["Building"],
      qa: ["Building", "Your QA"],
    };
    if (!Object.hasOwn(labels, phase)) throw new Conflict("Unknown phase.");
    if (issueNumber !== undefined) {
      const i = await this.owned(issueNumber);
      if (this.refinementMode === "manual" && !i.labels.some((label) => label.name === "Manual"))
        return [];
      const eligible = labels[phase].some((state) => i.labels.some((label) => label.name === state));
      return eligible && (i.state === "open" || phase === "results" || phase === "qa")
        ? [{ number: i.number }]
        : [];
    }
    const issues = new Map<number, Issue>();
    for (const l of labels[phase])
      for (const i of await this.gh.pages<Issue>(
        "/issues?state=" +
          (phase === "qa" || phase === "results" ? "all" : "open") +
          "&labels=" +
          encodeURIComponent(l),
      ))
        if (
          i.user.id === this.gh.operator &&
          i.user.type === "User" &&
          !i.pull_request &&
          !i.labels.some((l) => l.name === "Done")
        )
          issues.set(i.id, i);
    return [...issues.values()].map((i) => ({ number: i.number }));
  }
  private context(i: Issue, comments: Comment[]) {
    const answers = comments
      .filter((c) => c.user.id === this.gh.operator)
      .slice(-6)
      .map((c) => ({
        id: c.id,
        text: c.body.slice(0, 1200),
        updated: c.updated_at,
      }));
    const context = {
      title: i.title,
      body: (i.body ?? "").slice(0, 4000),
      answers,
    };
    return { context, stamp: fingerprint(context) };
  }
  async action(
    n: number,
    op: string,
    data: RefinementInput = {},
  ): Promise<ExamReply> {
    if (this.busy) throw new Conflict("Exam command in progress. Poll again.");
    this.busy = true;
    try {
      const i = await this.owned(n),
        c = this.load(i),
        a = c.attempts.at(-1),
        has = (s: string) => i.labels.some((l) => l.name === s);
      const issue = { n, i, c, a, has };
      if (this.refinementMode === "manual" && (!has("Manual") || a || op === "result" ||
        (op === "qa" && !c.manual)))
        throw new Conflict("This staging listener is limited to manual delivery.");
      switch (op) {
        case "claim":
        case "refined":
          return await this.refine(issue, op, data);
        case "dispatch":
          return await this.dispatch(issue);
        case "result":
          return await this.result(issue);
        case "qa":
          return await this.qa(issue);
        default:
          throw new Conflict("Unknown exam operation.");
      }
    } finally {
      this.busy = false;
    }
  }
  async recoverRefinement(issueNumber: number, manifest: unknown) {
    const saved = recoveryManifest.parse(manifest);
    if (this.refinementMode !== "once" || saved.issueNumber !== issueNumber)
      throw new Conflict("Recovery must target the configured one-shot issue.");
    const spec = specification.parse(saved.spec);
    if (fingerprint(saved.spec) !== saved.outputHash || fingerprint(spec) !== saved.outputHash)
      throw new Conflict("Recovery output differs from the authorized specification.");

    const issue = await this.owned(issueNumber);
    if (issue.id !== saved.issueId || issue.number !== issueNumber || issue.state !== "open")
      throw new Conflict("Recovery issue identity or state changed.");
    const c = this.load(issue);
    const comments = await this.gh.comments(issueNumber);
    if (
      !c.oneShotClaimed ||
      c.claim?.id !== saved.claimId ||
      c.claim.stamp !== saved.stamp ||
      c.claim.count !== 1 ||
      c.claim.expires >= Date.now() ||
      !c.fixtureClaim?.validated ||
      c.fixtureClaim.stamp !== saved.stamp ||
      this.context(issue, comments).stamp !== saved.stamp
    )
      throw new Conflict("The expired one-shot claim or original issue input does not match.");

    const marker = "spec-" + saved.stamp;
    const body = JSON.stringify(spec, null, 2);
    const published = comments.filter(
      (comment) => comment.user.id === this.gh.bot && /^<!-- lf:spec-[a-f0-9]{64} -->/.test(comment.body),
    );
    if (!c.recovery) {
      if (c.refinement || issue.labels[0]?.name !== "Ideas" || issue.labels.length !== 1 || comments.length)
        throw new Conflict("Recovery requires the original Ideas label and no comments.");
      c.recovery = {
        executionId: saved.executionId,
        claimId: saved.claimId,
        stamp: saved.stamp,
        outputHash: saved.outputHash,
        authorizedAt: new Date().toISOString(),
      };
      // Persist the only permission to POST before contacting GitHub. If a
      // response is lost, a subsequent startup can only reconcile the marker.
      this.save(c);
      await this.gh.comment(issueNumber, marker, body);
    } else if (
      c.recovery.executionId !== saved.executionId ||
      c.recovery.claimId !== saved.claimId ||
      c.recovery.stamp !== saved.stamp ||
      c.recovery.outputHash !== saved.outputHash
    ) {
      throw new Conflict("A different recovery is already recorded.");
    }

    const confirmedComments = published.length ? comments : await this.gh.comments(issueNumber);
    const candidates = published.length ? published : confirmedComments.filter(
      (comment) => comment.user.id === this.gh.bot && /^<!-- lf:spec-[a-f0-9]{64} -->/.test(comment.body),
    );
    const existing = candidates[0];
    if (
      candidates.length !== 1 ||
      existing?.body !== "<!-- lf:" + marker + " -->\n" + body ||
      (c.recovery.commentId !== undefined && c.recovery.commentId !== existing.id)
    )
      throw new Conflict("Publication is uncertain or conflicts with GitHub. No second POST is allowed.");
    const current = published.length ? issue : await this.owned(issueNumber);
    const ideas = current.labels.some(({ name }) => name === "Ideas");
    const ready = current.labels.some(({ name }) => name === "Ready for approval");
    if (
      current.id !== issue.id ||
      current.state !== "open" ||
      this.context(current, confirmedComments).stamp !== saved.stamp ||
      (!ideas && !ready) ||
      current.labels.length !== Number(ideas) + Number(ready)
    )
      throw new Conflict("Recovery cannot change the current issue labels.");

    const receipt = {
      executionId: saved.executionId,
      commentId: existing.id,
      outputHash: saved.outputHash,
    };
    if (c.recovery.completedAt) {
      if (!ready || ideas)
        throw new Conflict("The completed recovery's issue state changed.");
      return receipt;
    }
    c.recovery.commentId = existing.id;
    c.refinement = { stamp: saved.stamp, issueHash: fingerprint([issue.title, issue.body]) };
    this.save(c);
    if (ideas) await this.label(current, "Ideas", "Ready for approval");
    c.recovery.completedAt = new Date().toISOString();
    this.save(c);
    return receipt;
  }
  private async refine(
    { n, i, c, a, has }: ExamIssue,
    op: "claim" | "refined",
    data: RefinementInput,
  ) {
    if (
      i.state !== "open" ||
      has("Approved") ||
      has("Building") ||
      has("Your QA") ||
      has("Done")
    )
      return { skip: true };
    const comments = await this.gh.comments(n),
      { context, stamp } = this.context(i, comments);
    if (this.refinementMode === "feedback")
      return this.refineFeedback({ n, i, c, a, has }, comments, context, stamp, op, data);
    if (this.refinementMode === "fixture") {
      if (op === "claim") {
        if (
          !has("Ideas") ||
          (c.fixtureClaim?.stamp === stamp &&
            (c.fixtureClaim.validated || c.fixtureClaim.expires > Date.now()))
        )
          return { skip: true };
        c.fixtureClaim = {
          id: randomUUID(),
          stamp,
          expires: Date.now() + 240000,
        };
        this.save(c);
        return { number: n, stamp, claimId: c.fixtureClaim.id, context };
      }
      if (
        !has("Ideas") ||
        stamp !== data.stamp ||
        !c.fixtureClaim ||
        c.fixtureClaim.id !== data.claimId ||
        c.fixtureClaim.stamp !== stamp ||
        c.fixtureClaim.expires < Date.now()
      )
        throw new Conflict("Fixture input changed.");
      specification.parse(data.spec);
      c.fixtureClaim.validated = true;
      this.save(c);
      return { validated: true, mode: "fixture" };
    }
    const marker = "spec-" + stamp;
    const exists = comments.some(
      (t) =>
        t.user.id === this.gh.bot &&
        t.body.startsWith("<!-- lf:" + marker + " -->"),
    );
    const once = this.refinementMode === "once";
    const source = once ? "Ideas" : "Refining";
    if (op === "claim") {
      if (once && c.recovery) return { skip: true };
      if (exists) {
        if (has(source) && (!once || c.refinement?.stamp === stamp))
          await this.label(i, source, "Ready for approval");
        return { skip: true };
      }
      if (once) {
        if (
          !has("Ideas") ||
          i.labels.length !== 1 ||
          comments.length ||
          c.oneShotClaimed ||
          c.claim ||
          c.fixtureClaim?.stamp !== stamp ||
          !c.fixtureClaim.validated
        )
          return { skip: true };
      } else {
        if (has("Ideas")) await this.label(i, "Ideas", "Refining");
        else if (has("Ready for approval"))
          await this.label(i, "Ready for approval", "Refining");
        else if (!has("Refining")) return { skip: true };
      }
      const prior = c.claim?.stamp === stamp ? c.claim : undefined;
      if (prior && prior.expires > Date.now()) return { skip: true };
      if (prior && prior.count >= 3) {
        await this.gh.comment(
          n,
          "refinement-limit-" + stamp,
          "Refinement failed three times. Review n8n, add feedback and return the issue to Refining.",
        );
        await this.label(i, "Refining", "Stuck");
        return { skip: true };
      }
      c.claim = {
        id: randomUUID(),
        stamp,
        count: (prior?.count ?? 0) + 1,
        expires: Date.now() + 240000,
      };
      if (once) c.oneShotClaimed = true;
      this.save(c);
      return {
        number: n,
        stamp,
        claimId: c.claim.id,
        context: {
          ...context,
          previous: comments
            .filter(
              (t) =>
                t.user.id === this.gh.bot && t.body.startsWith("<!-- lf:spec-"),
            )
            .at(-1)
            ?.body.slice(0, 4000),
          review: a?.review?.body,
        },
      };
    }
    if (
      !has(source) ||
      (once && (i.labels.length !== 1 || !c.oneShotClaimed)) ||
      stamp !== data.stamp ||
      !c.claim ||
      c.claim.stamp !== stamp ||
      c.claim.id !== data.claimId ||
      c.claim.expires < Date.now()
    )
      throw new Conflict("Refinement input changed.");
    const spec = specification.parse(data.spec);
    c.refinement = { stamp, issueHash: fingerprint([i.title, i.body]) };
    this.save(c);
    await this.gh.comment(n, marker, JSON.stringify(spec, null, 2));
    await this.label(i, source, "Ready for approval");
    return { state: "Ready for approval" };
  }
  private async refineFeedback(
    { n, i, c, has }: ExamIssue,
    comments: Comment[],
    context: ReturnType<Exam["context"]>["context"],
    stamp: string,
    op: "claim" | "refined",
    data: RefinementInput,
  ) {
    if (
      !has("Ready for approval") ||
      i.labels.some(({ name }) => name !== "Ready for approval" && states.includes(name as State))
    )
      return { skip: true };

    const revisions = comments.filter(
      (comment) =>
        comment.user.id === this.gh.bot &&
        /^<!-- lf:spec-[0-9a-f]{64} -->\n/.test(comment.body),
    );
    const parent = revisions.at(-1);
    const claim = c.feedbackClaim;
    const recordedMarker = claim && "<!-- lf:spec-" + claim.stamp + " -->\n";
    if (claim?.outputHash && recordedMarker && parent?.body.startsWith(recordedMarker)) {
      const published = specification.parse(JSON.parse(parent.body.slice(recordedMarker.length)));
      if (fingerprint(published) !== claim.outputHash)
        throw new Conflict("Published feedback specification differs from its receipt.");
      if (c.refinement?.stamp !== claim.stamp) {
        c.refinement = { stamp: claim.stamp, issueHash: claim.issueHash };
        this.save(c);
      }
      if (op === "refined") {
        if (data.claimId !== claim.id || data.stamp !== claim.stamp ||
          fingerprint(specification.parse(data.spec)) !== claim.outputHash)
          throw new Conflict("Feedback revision differs from the published result.");
        return { state: "Ready for approval" };
      }
    }

    if (!parent || !c.refinement ||
      !parent.body.startsWith("<!-- lf:spec-" + c.refinement.stamp + " -->\n"))
      throw new Conflict("Feedback requires the current published specification.");
    const ownerReply = comments.findLast(
      (comment) =>
        comment.id > parent.id &&
        comment.created_at >= parent.created_at &&
        comment.user.id === this.gh.operator &&
        comment.user.type === "User",
    );
    const reply = ownerReply &&
      /^\/refine\r?\n\s*\S/.test(ownerReply.body) &&
      ownerReply.body.length <= 1200 &&
      context.answers.some(({ id }) => id === ownerReply.id)
      ? ownerReply
      : undefined;
    if (op === "claim") {
      const awaitingResult = claim && c.refinement.stamp !== claim.stamp &&
        (claim.outputHash || claim.expires > Date.now());
      if (!reply || awaitingResult || (claim && reply.id <= claim.feedbackId))
        return { skip: true };
      const previous = specification.parse(
        JSON.parse(parent.body.slice(parent.body.indexOf("\n") + 1)),
      );
      c.feedbackClaim = {
        id: randomUUID(),
        stamp,
        issueHash: fingerprint([i.title, i.body]),
        parentId: parent.id,
        feedbackId: reply.id,
        expires: Date.now() + 240000,
      };
      this.save(c);
      return {
        number: n,
        stamp,
        claimId: c.feedbackClaim.id,
        context: { ...context, previous },
      };
    }
    if (
      !claim ||
      claim.id !== data.claimId ||
      claim.stamp !== stamp ||
      data.stamp !== stamp ||
      claim.parentId !== parent.id ||
      claim.feedbackId !== reply?.id ||
      claim.expires < Date.now() ||
      claim.outputHash
    )
      throw new Conflict("Feedback claim changed, expired or already submitted.");
    const spec = specification.parse(data.spec);
    claim.outputHash = fingerprint(spec);
    this.save(c);
    await this.gh.comment(n, "spec-" + stamp, JSON.stringify(spec, null, 2));
    c.refinement = { stamp, issueHash: claim.issueHash };
    this.save(c);
    return { state: "Ready for approval" };
  }
  private async dispatch({ n, i, c, a, has }: ExamIssue) {
    if (has("Done") || has("Your QA"))
      throw new Conflict("Review the active issue state.");
    const edge = approvedByOwner(i, await this.gh.events(n), this.gh.operator),
      approval = String(edge.id),
      manual = has("Manual");
    if (manual && a) throw new Conflict("An execution is already recorded for this issue.");
    if (!manual && (this.live.occupied || (this.live.localEnabled && this.jobs.size))) return { queued: true };
    let attempt = a;
    if (!attempt || attempt.approval !== approval) {
      if (a && ["queued", "running", "verifying"].includes(a.status))
        throw new Conflict("Previous attempt still active.");
      if (c.attempts.length >= 3)
        throw new Conflict("Exam retry limit reached.");
      const comments = await this.gh.comments(n),
        specComment = comments
          .filter(
            (t) =>
              t.user.id === this.gh.bot &&
              /^<!-- lf:spec-[0-9a-f]{64} -->\n/.test(t.body),
          )
          .at(-1);
      if (!specComment || specComment.updated_at > edge.created_at)
        throw new Conflict("Review the current refinement before approval.");
      const spec = specification.parse(
        JSON.parse(specComment.body.slice(specComment.body.indexOf("\n") + 1)),
      );
      const answer = comments
        .filter(
          (t) =>
            t.user.id === this.gh.operator && t.updated_at <= edge.created_at,
        )
        .at(-1);
      if (
        a &&
        (a.status === "question" || a.status === "stuck" || a.pr) &&
        !(a.review && a.review.submitted_at <= edge.created_at) &&
        (!answer ||
          answer.updated_at <=
            (a.feedbackAfter ?? a.answer ?? specComment.created_at))
      )
        throw new Conflict("New operator feedback required.");
      const stamp = this.context(i, comments).stamp;
      if (
        !c.refinement ||
        c.refinement.issueHash !== fingerprint([i.title, i.body]) ||
        !specComment.body.startsWith(
          "<!-- lf:spec-" + c.refinement.stamp + " -->",
        )
      )
        throw new Conflict("Issue content requires a current refinement.");
      if (!a && !specComment.body.startsWith("<!-- lf:spec-" + stamp + " -->"))
        throw new Conflict(
          "Refine the latest issue and comments before dispatch.",
        );
      if (spec.questions.length)
        throw new Conflict(
          "Answer the refinement questions and request refinement before approval.",
        );
      if (manual) {
        c.manual = true;
        this.save(c);
        await this.label(i, "Approved", "Building");
        return { manual: true };
      }
      const feedback = this.live.localEnabled
        ? [
            a?.review && a.review.submitted_at <= edge.created_at ? a.review.body : undefined,
            ...comments.filter((comment) =>
              comment.user.id === this.gh.operator && comment.user.type === "User" &&
              comment.id > specComment.id && comment.updated_at <= edge.created_at
            ).map((comment) => comment.body),
          ].filter(Boolean).join("\n")
        : [a?.review?.body, answer?.body].filter(Boolean).join("\n").slice(0, 500);
      if (this.live.localEnabled) dispatchInstructions(spec, feedback);
      const prior = c.attempts.findLast((prior) => prior.published);
      const branch = prior ? "issue-" + n : this.gh.base;
      await this.gh.git(this.live.repo, [
        "fetch",
        "--no-tags",
        this.gh.remote,
        "refs/heads/" + branch,
      ]);
      const base = (
        await plumbing(this.live.repo, ["rev-parse", "FETCH_HEAD^{commit}"])
      ).trim();
      if (prior && prior.head !== base)
        throw new Conflict(
          "Issue branch changed outside the verified exam history.",
        );
      attempt = {
        approval,
        base,
        spec,
        checks: [],
        status: "queued",
        taskId: "LIVE-" + randomUUID(),
        answer: answer?.updated_at,
        feedback,
      };
      c.attempts.push(attempt);
      this.save(c);
    }
    let task = this.live.state.tasks.find((t) => t.id === attempt.taskId);
    if (!task) {
      const instructions = dispatchInstructions(attempt.spec, attempt.feedback);
      task = await this.live.create(
        {
          title: i.title.slice(0, 96),
          instructions,
          testFile: attempt.spec.testFile,
        },
        {
          id: attempt.taskId,
          base: attempt.base,
          exam: { issueId: c.id, number: n, approvalId: approval, paths: attempt.spec.paths },
        },
      );
    }
    const run = task.execution!.runs.at(-1)!;
    if (run.status === "pending") {
      const fresh = await this.owned(n);
      const freshComments = await this.gh.comments(n);
      const freshSpec = freshComments.findLast((comment) =>
        comment.user.id === this.gh.bot && /^<!-- lf:spec-[0-9a-f]{64} -->\n/.test(comment.body),
      );
      if (
        fingerprint([fresh.title, fresh.body]) !== c.refinement?.issueHash ||
        (!a && this.context(fresh, freshComments).stamp !== c.refinement?.stamp) ||
        !freshSpec || freshSpec.updated_at > edge.created_at ||
        freshSpec?.body !== "<!-- lf:spec-" + c.refinement?.stamp + " -->\n" + JSON.stringify(attempt.spec, null, 2) ||
        String(
          approvedByOwner(fresh, await this.gh.events(n), this.gh.operator).id,
        ) !== approval
      )
        throw new Conflict("Approval changed before dispatch.");
      this.live.approve(task.id, run.id, Date.now() + 1800000, fingerprint(attempt.spec));
    }
    attempt.runId = run.id;
    if (run.remote?.exam) attempt.remote = true;
    attempt.status = "running";
    this.save(c);
    await this.label(i, "Approved", "Building");
    return {
      taskId: task.id,
      runId: run.id,
      issueId: c.id,
      branch: "issue-" + n,
    };
  }
  private async result({ n, i, c, a, has }: ExamIssue) {
    if (a && has("Building") && i.state === "closed" && !c.manual) {
      const t = this.live.state.tasks.find((t) => t.id === a.taskId);
      if (
        t &&
        ["pending", "starting", "running", "verifying"].includes(
          t.execution!.runs.at(-1)!.status,
        )
      )
        this.live.cancel(t.id);
      a.status = "stuck";
      a.detail = "Issue closed by the operator.";
      this.save(c);
      await this.label(i, "Building", "Stuck");
      return { cancelled: true };
    }
    if (!a || !has("Building") || c.manual || i.state !== "open")
      return { skip: true };
    const t = this.live.state.tasks.find((t) => t.id === a.taskId),
      r = t?.execution?.runs.find((r) => r.id === a.runId);
    if (
      !r ||
      ["pending", "starting", "running", "verifying"].includes(r.status)
    )
      return { pending: true };
    if (r.remote?.exam && r.status === "completed") {
      const { head, snapshot } = await this.verifiedRemoteCandidate(c, a, r);
      a.status = "verified";
      a.remote = true;
      a.revision = snapshot.revision;
      a.head = head;
      a.flagged = c.attempts.some((prior) => prior.published && prior.flagged) || flagFiles(snapshot.files);
      a.detail = "Hosted verifier passed. Ready for PR review.";
      this.save(c);
      return { status: a.status, revision: a.revision, taskId: a.taskId };
    }
    if (
      !["verified", "stuck", "question"].includes(a.status) &&
      !this.jobs.has(c.id)
    ) {
      if (r.status === "failed" && r.examResult?.kind === "question") {
        a.status = "question";
        a.detail = publicNote(r.examResult.message);
      } else if (
        r.status !== "completed" ||
        !r.revisionId ||
        !r.verification ||
        r.verification.exitCode !== 0 ||
        r.verification.passed < 1 ||
        r.verification.passed !== r.verification.tests ||
        r.examResult?.kind !== "done"
      ) {
        a.status = "stuck";
        a.detail = publicNote(
          r.examResult?.kind === "stuck"
            ? r.examResult.message
            : (r.error ?? r.status),
        );
      } else {
        a.status = "verifying";
        this.save(c);
        const job = this.verifyCandidate(c, a, t!)
          .catch(() => {
            a.status = "stuck";
            a.detail = "Independent verification failed.";
            this.save(c);
          })
          .finally(() => this.jobs.delete(c.id));
        this.jobs.set(c.id, job);
        return { pending: true };
      }
      this.save(c);
    }
    if (a.status === "question" || a.status === "stuck") {
      if (!a.feedbackAfter) {
        a.feedbackAfter = new Date().toISOString();
        this.save(c);
      }
      const state = a.status === "question" ? "Waiting for you" : "Stuck";
      await this.gh.comment(
        n,
        "result-" + a.approval,
        (a.detail ?? state) +
          "\nReply on this issue and apply Approved to authorize another run.",
      );
      await this.label(i, "Building", state);
    }
    return { status: a.status };
  }
  private async qa({ n, i, c, a, has }: ExamIssue) {
    if (!has("Building") && !has("Your QA")) return { skip: true };
    const run = a && this.live.state.tasks.find((t) => t.id === a.taskId)
      ?.execution?.runs.find((r) => r.id === a.runId);
    // Apply the strict PR and owner gates to both distributed execution modes.
    const remote = a?.remote || Boolean(run?.remote?.exam || run?.local);
    if (remote) {
      if (!a || !run || a.status !== "verified" || run.status !== "completed") return { skip: true };
      const proof = run.local
        ? await this.localCandidate(c, a, run)
        : await this.verifiedRemoteCandidate(c, a, run);
      if (run.local) {
        const spec = (await this.gh.comments(n)).findLast(comment =>
          comment.user.id === this.gh.bot && comment.body.startsWith("<!-- lf:spec-"));
        if (!c.refinement || c.refinement.issueHash !== fingerprint([i.title, i.body]) ||
            spec?.body !== "<!-- lf:spec-" + c.refinement.stamp + " -->\n" + JSON.stringify(a.spec, null, 2) ||
            !a.checks.length || a.checks.some(check => check.exit !== 0))
          throw new Conflict("Local approval or verification changed.");
      }
      if (a.head !== proof.head || a.revision !== proof.snapshot.revision)
        throw new Conflict("The QA attempt does not match the retained verified revision.");
      const approval = (await this.gh.events(n))
        .findLast((event) => event.event === "labeled" && event.label?.name === "Approved");
      if (String(approval?.id) !== a.approval ||
        approval?.actor?.id !== this.gh.operator || approval.actor.type !== "User")
        throw new Conflict("The verified run lacks the latest human issue approval.");
    }
    const branch = "issue-" + n,
      prs = await this.gh.pages<PR>(
        "/pulls?state=all&head=" +
          encodeURIComponent(this.gh.repo.split("/")[0] + ":" + branch) +
          "&base=" +
          encodeURIComponent(this.gh.base),
      );
    const related = prs.filter(
      (p) =>
        p.head.repo?.full_name === this.gh.repo &&
        p.head.ref === branch &&
        p.base.ref === this.gh.base,
    );
    if ((remote || c.manual) && related.length > 1)
      throw new Conflict("Multiple pull requests match the exam branch.");
    let pr = related[0];
    if ((remote || c.manual) && pr && (pr.state === "closed" || pr.merged_at)) {
      const detail = await this.gh.request<PR>("/pulls/" + pr.number);
      if (detail.number !== pr.number ||
        detail.head.repo?.full_name !== this.gh.repo ||
        detail.head.ref !== branch || detail.base.ref !== this.gh.base ||
        detail.base.repo?.full_name !== this.gh.repo)
        throw new Conflict("GitHub returned a different exam pull request.");
      pr = detail;
    }
    if (remote && pr) {
      const prior = c.attempts.find((p) => p.published && p.pr === pr?.number && p.head === pr?.head.sha);
      if (pr.user?.id !== this.gh.bot || pr.user.type !== "Bot" ||
        pr.head.ref !== branch || pr.head.repo?.full_name !== this.gh.repo ||
        pr.base.ref !== this.gh.base ||
        pr.base.repo?.full_name !== this.gh.repo ||
        (a?.pr !== undefined && pr.number !== a.pr) ||
        (pr.head.sha !== a?.head && (!has("Building") || !prior || a?.base !== pr.head.sha)))
        throw new Conflict("The exam PR does not match the verified issue branch.");
    }
    if (
      pr?.merged_at &&
      !c.manual &&
      (pr.head.sha !== a?.head ||
        (a?.pr !== pr.number && !(remote && a?.pr === undefined && a?.prRequested)))
    )
      throw new Conflict("Merged head differs from verified revision.");
    if (
      i.state === "closed" &&
      has("Building") &&
      a &&
      ["queued", "running", "verifying"].includes(a.status)
    )
      return { pending: true };
    if (i.state === "closed" && !pr?.merged_at) {
      await this.label(i, has("Your QA") ? "Your QA" : "Building", "Stuck");
      return { closed: true };
    }
    if (pr?.merged_at) {
      if (remote) {
        if (!a || pr.merged_by?.id !== this.gh.operator || pr.merged_by.type !== "User")
          throw new Conflict("The operator must merge the exact verified exam PR.");
        a.pr = pr.number;
        this.save(c);
      }
      await this.label(i, has("Your QA") ? "Your QA" : "Building", "Done");
      return { done: true };
    }
    if (c.manual && pr?.state === "closed") {
      await this.label(i, has("Your QA") ? "Your QA" : "Building", "Stuck");
      return { closed: true };
    }
    if (c.manual && pr && has("Building")) {
      await this.label(i, "Building", "Your QA");
      return { pr: pr.number };
    }
    if (pr && has("Your QA") && a?.pr === pr.number) {
      const reviews = await this.gh.pages<{
        id: number;
        user: { id: number; type?: string };
        state: string;
        body: string;
        submitted_at: string;
        commit_id: string;
      }>("/pulls/" + pr.number + "/reviews");
      const change = reviews
        .filter(
          (v) =>
            v.user.id === this.gh.operator &&
            (!remote || v.user.type === "User") &&
            v.commit_id === a.head &&
            ["APPROVED", "CHANGES_REQUESTED"].includes(v.state),
        )
        .at(-1);
      if (change?.state === "CHANGES_REQUESTED") {
        a.review = {
          id: change.id,
          body: change.body.slice(0, 1200),
          submitted_at: change.submitted_at,
        };
        this.save(c);
        await this.gh.comment(
          n,
          "review-" + change.id,
          "Changes requested on PR #" +
            pr.number +
            ". Review the feedback before applying Approved again.",
        );
        await this.label(i, "Your QA", "Ready for approval");
        return { changesRequested: true };
      }
      if (pr.state === "closed") {
        await this.label(i, "Your QA", "Stuck");
        return { closed: true };
      }
    }
    if (!a || !run || run.status !== "completed" || a.status !== "verified" || !a.head || !has("Building"))
      return { skip: true };
    const body = [
      "Issue #" + n,
      "Factory task " + a.taskId + " · run " + a.runId,
      "Node verification: " +
        run?.verification?.passed +
        "/" +
        run?.verification?.tests +
        " passed (exit " +
        run?.verification?.exitCode +
        ")",
      "Implementation: " + publicNote(run?.examResult?.message ?? a.spec.what),
      "Independent verification at " + a.head,
      ...(run.local ? ["Local Codex runner · revision " + run.revisionId] : remote ? ["Actions run " + run.remote?.githubId] : []),
      ...a.checks.map((k) => "- " + k.name + " · exit " + k.exit),
      a.flagged
        ? "Flagged: existing tests or GitHub automation changed. Review before merging."
        : "",
    ].join("\n");
    if (pr && pr.state !== "open")
      throw new Conflict("Previous PR is closed; operator decision required.");
    if (remote && !pr && c.attempts.some((attempt) => attempt.prRequested || attempt.pr))
      return { pending: true };
    if (remote) {
      const approvedBase = c.attempts.find((attempt) => attempt.published)?.base ?? a.base;
      await this.gh.git(this.live.repo, ["fetch", "--no-tags", this.gh.remote, "refs/heads/" + this.gh.base]);
      if (run.local && (await plumbing(this.live.repo, ["rev-parse", "FETCH_HEAD^{commit}"])).trim() !== approvedBase)
        throw new Conflict("Base advanced. A new approved local revision is required.");
      try {
        await plumbing(this.live.repo, ["merge-base", "--is-ancestor", approvedBase, "FETCH_HEAD"]);
      } catch {
        throw new Conflict("The exam branch no longer contains the approved base.");
      }
    }
    if (!remote || !a.published || (pr && pr.head.sha !== a.head)) {
      await this.gh.git(this.live.repo, [
        "push",
        this.gh.remote,
        a.head + ":refs/heads/" + branch,
      ]);
      a.published = true;
      this.save(c);
    }
    if (pr) {
      if (!remote || (!a.prRequested && a.pr !== pr.number)) {
        const updated = await this.gh.request<PR>("/pulls/" + pr.number, "PATCH", { body });
        if (remote) pr = updated;
      }
    } else {
      if (remote) {
        // Reconcile an unknown POST result by looking up the App's PR on the
        // next poll. The request is never issued again for this issue.
        a.prRequested = true;
        this.save(c);
      }
      pr = await this.gh.request<PR>("/pulls", "POST", {
        head: branch,
        base: this.gh.base,
        title: i.title.slice(0, 160),
        body,
      });
    }
    if (remote && (pr.user?.id !== this.gh.bot || pr.user.type !== "Bot" ||
      pr.head.sha !== a.head || pr.head.ref !== branch || pr.head.repo?.full_name !== this.gh.repo ||
      pr.base.ref !== this.gh.base || pr.base.repo?.full_name !== this.gh.repo))
      throw new Conflict("GitHub did not return the exact verified exam PR.");
    a.pr = pr.number;
    this.save(c);
    if (a.flagged) {
      const flags = { labels: ["Flagged"] };
      await this.gh.request("/issues/" + n + "/labels", "POST", flags);
      await this.gh.request("/issues/" + pr.number + "/labels", "POST", flags, "pullRequest");
    }
    await this.label(i, "Building", "Your QA");
    return { pr: pr.number };
  }
  private async localCandidate(c: Case, a: Attempt, run: Execution) {
    const local = run.local;
    const task = this.live.state.tasks.find(t => t.id === a.taskId);
    if (!local?.receipt || !local.source || local.outcome !== "done" ||
        run.remote || run.decision !== "approved" || run.status !== "completed" ||
        run.id !== a.runId || !run.revisionId || run.base !== a.base ||
        local.specHash !== fingerprint(a.spec) || run.examResult?.kind !== "done" ||
        !task?.exam || task.exam.issueId !== c.id || task.exam.number !== c.number ||
        task.exam.approvalId !== a.approval || fingerprint(task.exam.paths) !== fingerprint(a.spec.paths) ||
        run.verification?.file !== a.spec.testFile || run.verification.exitCode !== 0 ||
        run.verification.tests < 1 || run.verification.passed !== run.verification.tests)
      throw new Conflict("Missing approved local result.");
    const row = this.ledger.db.prepare(
      "SELECT source_commit,snapshot FROM revisions WHERE task_id=? AND run_id=? AND revision=?",
    ).get(a.taskId, run.id, run.revisionId);
    const head = local.source;
    if (row?.source_commit !== head || !/^[a-f0-9]{40}$/.test(head))
      throw new Conflict("Local source mismatch.");
    const snapshot = JSON.parse(String(row.snapshot)) as ReviewSnapshot;
    const tree = (await plumbing(this.live.repo, ["rev-parse", head + "^{tree}"])).trim();
    if (!snapshot.eligible || snapshot.base !== a.base || snapshot.target !== a.base ||
        snapshot.tree !== tree || snapshot.revision !== run.revisionId ||
        fingerprint([run.id, a.base, a.base, tree]) !== run.revisionId ||
        (await plumbing(this.live.repo, ["rev-list", "--parents", "-n", "1", head])).trim() !== head + " " + a.base ||
        fingerprint((await examFiles(this.live.repo, a.base, head, a.spec.paths)).sort()) !== fingerprint(run.files))
      throw new Conflict("Local candidate changed.");
    return { head, snapshot };
  }

  private async verifiedRemoteCandidate(c: Case, a: Attempt, run: Execution) {
    const remote = run.remote;
    const scope = examJob.safeParse(remote?.exam);
    const verification = run.verification;
    if (
      !scope.success || !remote?.dispatchRequested || !remote.githubId || !remote.workflowId ||
      !/^[a-f0-9]{40}$/.test(remote.workflowSha) || !sha256.safeParse(remote.examReceiptSha256).success ||
      typeof remote.runnerSeconds !== "number" || !Number.isFinite(remote.runnerSeconds) ||
      remote.runnerSeconds < 0 || remote.runnerSeconds > 600 || remote.stopped || run.status !== "completed" ||
      run.decision !== "approved" || run.examResult?.kind !== "done" || run.id !== a.runId ||
      run.base !== a.base || !run.revisionId || !remote.revision ||
      scope.data.issueId !== c.id || scope.data.number !== c.number ||
      scope.data.taskId !== a.taskId || scope.data.approvalId !== a.approval ||
      scope.data.testFile !== a.spec.testFile || fingerprint(scope.data.paths) !== fingerprint(a.spec.paths) ||
      examApproval(run.id, run.base, remote.deadline, scope.data) !== remote.approval ||
      verification?.file !== a.spec.testFile || verification.exitCode !== 0 ||
      !Number.isSafeInteger(verification.tests) || verification.tests < 1 ||
      verification.passed !== verification.tests
    )
      throw new Conflict("An approved and verified Actions receipt is required.");
    const row = this.ledger.db.prepare(
      "SELECT source_commit,snapshot FROM revisions WHERE task_id=? AND run_id=? AND revision=?",
    ).get(a.taskId, run.id, run.revisionId);
    const head = remote.revision;
    if (row?.source_commit !== head || !/^[a-f0-9]{40}$/.test(head))
      throw new Conflict("The exact Actions commit must be retained for review.");
    const snapshot = JSON.parse(String(row.snapshot)) as ReviewSnapshot;
    if (!snapshot.eligible || snapshot.revision !== run.revisionId || snapshot.base !== a.base ||
      (await plumbing(this.live.repo, ["rev-parse", head + "^{tree}"])).trim() !== snapshot.tree ||
      (await plumbing(this.live.repo, ["rev-list", "--parents", "-n", "1", head])).trim() !== head + " " + a.base)
      throw new Conflict("The retained Actions revision differs from its approved base or tree.");
    const files = await examFiles(this.live.repo, a.base, head, scope.data.paths);
    if (fingerprint(files) !== fingerprint(run.files) ||
      fingerprint([...files].sort()) !== fingerprint(snapshot.files.map(({ path }) => path).sort()))
      throw new Conflict("The retained Actions revision differs from the verified file list.");
    return { head, snapshot };
  }
  private async verifyCandidate(c: Case, a: Attempt, task: Task) {
    const r = task.execution!.runs.at(-1)!;
    if (r.local) await this.localCandidate(c, a, r);
    const row = this.ledger.db
      .prepare(
        "SELECT source_commit,snapshot FROM revisions WHERE task_id=? AND run_id=? AND revision=?",
      )
      .get(task.id, r.id, r.revisionId!);
    if (!row) throw Error("Missing retained revision.");
    const s = JSON.parse(String(row.snapshot)) as ReviewSnapshot;
    if (
      !s.eligible ||
      !s.files.length ||
      s.files.some(
        (f) =>
          !a.spec.paths.includes(f.path) ||
          (f.previous && !a.spec.paths.includes(f.previous)),
      )
    )
      throw Error("Output exceeds approved scope.");
    a.flagged =
      c.attempts.some((p) => p.published && p.flagged) || flagFiles(s.files);
    const head = String(row.source_commit),
      ref = "refs/heads/factory/exam-candidate-" + r.id;
    try {
      await plumbing(this.live.repo, [
        "update-ref",
        ref,
        head,
        "0".repeat(head.length),
      ]);
    } catch {
      if ((await plumbing(this.live.repo, ["rev-parse", ref])).trim() !== head)
        throw Error("Candidate ref changed.");
    }
    a.checks = [];
    const record = (check: Check) => {
      a.checks.push(check);
      this.save(c);
    };
    const ok = r.local && this.oracleVerifierSocket
      ? await verifyViaOracle(this.oracleVerifierSocket, this.live.repo, r, record, head, ref, a.spec.paths)
      : await this.verify(
      this.live.repo,
      r,
      record,
      head,
      ref,
    );
    if (r.local) {
      // Do not resurrect a cancelled attempt if LF-03 observed closure during Docker.
      const current = this.load(await this.owned(c.number)).attempts.at(-1);
      if (current?.runId !== r.id || current.status !== "verifying") return;
      await this.localCandidate(c, a, r);
    }
    a.status = ok ? "verified" : "stuck";
    a.revision = s.revision;
    a.head = head;
    a.detail = ok
      ? "Verified"
      : "Independent check failed: " + a.checks.at(-1)?.name;
    this.save(c);
  }
  async close() {
    await Promise.allSettled(this.jobs.values());
  }
}
