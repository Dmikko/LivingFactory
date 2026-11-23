# Living Factory milestone one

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

## Milestone two

A user can submit a Live coding scope, approve an exact run, watch actual App Server events, cancel work and review the outcome in the Hub. A run uses an isolated worktree at the approved commit. The runner records real test receipts and changed paths. SQLite preserves approvals, agent transitions and history across a restart. Demo remains independently usable. Verify the complete flow in a real browser with a separately approved local task.
