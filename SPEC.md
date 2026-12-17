# Living Factory acceptance specification

## Milestone one

Build a locally runnable control room for a simulated AI software factory. Four individually selectable floating islands represent planning, development, quality and operations. Each has a distinct building and resident agent. Local users can inspect an island’s team and tasks, an agent’s current activity and recent events, and a task’s progress and history.

## Acceptance

- Starting `npm run dev` serves the interface and a healthy API with no external service credentials.
- The real browser renders the 3D world, all four selectable island labels and state-driven agents. Drag, zoom, reset and list view work. A missing WebGL context opens a usable list automatically.
- The user can create work, pause advancement, resume it, witness lifecycle events and approve a simulated release. The UI labels execution as Demo mode.
- Agent state, task progress, inspections and approvals agree across clients. Reconnect reconciles to the authoritative API state.
- Desktop and narrow layouts expose navigation and task controls. Dialogs support keyboard focus and Escape.
- The root scripts cover type checking, lint, build, unit/API tests and Playwright. The lockfile and CI are checked in.

## Definition of Done

Run type checking, lint, tests, build and E2E from the root. Exercise changed controls through the actual entry point and inspect real desktop and mobile captures for visual changes. Record failed or unverified checks explicitly. Update the contracts and decisions when boundaries change. Review the staged diff for credentials, generated dependencies and unrelated changes before committing.

For automated local Basic B, the Codex turn implements the exact approved scope and may use focused functional checks. After the turn the runner executes the approved Node test inside the sandbox and submits the exact candidate. The independent verifier repeats the approved test and runs type checking, lint, Vitest, build and the full Playwright suite on that candidate before QA or publication.

## Milestone two

A user can submit a Live coding scope, approve an exact run, watch actual App Server events, cancel work and review the outcome in the Hub. A run uses an isolated worktree at the approved commit. The runner records real test receipts and changed paths. SQLite preserves approvals, agent transitions and history across a restart. Demo remains independently usable. Verify the complete flow in a real browser with a separately approved local task.

## Protected staging and exam acceptance

- The operator signs in through GitHub and can use Demo, view historical revisions and receive Live SSE with cursor recovery. Gateway rejects anonymous Factory access. Core restores state and history from PostgreSQL after restart.
- The owner submits an Issue, reviews the validated specification and gives explicit approval for that revision. The automated path binds that decision to one eligible execution at a pinned base, with file scope, a test and an absolute deadline.
- Before automated PR publication, the runner independently verifies the changed files and tests. Core validates and retains the receipt and exact commit. Repeated polls or a restart preserve execution and PR identity. Only the operator can approve a new attempt or merge the verified PR.
- Exam submission requires at least five actual task Issue/PR pairs, the architecture, specification template, refinement prompt and a report of at most five pages. [Evidence and remaining acceptance checks](docs/cloud-exam.md)
