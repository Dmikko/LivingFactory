# Goal planning and resource evidence

The operator authorized one read-only planning turn for a local queue feature. The Live Hub submitted goal `4ff549ec-12a8-47d6-a519-d6b0a794a7ce` from `2ab0fad`. The actual App Server response proposed a classifier with three Node examples, followed by a formatter that imports the classifier and has three more examples. The planner issued zero tool calls. Its 12.5-second turn reported 13,391 input tokens, 385 output tokens and 13,776 total tokens.

The immutable plan is `dd127abb3afe5e2f67bb0efdd50748f084fba9c4ad67cfa2536d0408df2b077b`. Its execution envelope permits at most two coding runs, four files, 30 minutes, 128,000 reported tokens per run and 288,000 reported tokens for the complete goal, including planning. Each verified step can advance the local goal branch. A backend restart restored the identical plan digest, planner usage and pending decision with zero coding dispatches. [Plan in the Hub](screenshots/milestone-5/plan.png)

## Verified execution

The operator approved the exact plan in the Hub. The scheduler dispatched two Codex runs in separate Git worktrees. The first produced commit `3562cd2470a3f72f530f2958ea4775e3838c88a6`. After eight isolated verification checks passed, the scheduler advanced the goal branch and used that commit as the second run's base. The second revision passed nine checks, including the predecessor's Node test. The combined branch `factory/goal-4ff549ec-12a8-47d6-a519-d6b0a794a7ce` points to `a1eec6f04731884a1b9c5c8d1a4c9aaf6b2ecdf9`.

| Goal step | Run | Revision | Node tests | Reported tokens | Coding and sandbox tests |
|---|---|---|---:|---:|---:|
| Classify queue counts | `79821bce-9ce4-4faa-b09b-305b71dee02f` | `501bd50e24ee` | 3/3 | 74,275 | 28.1 s |
| Format queue descriptions | `983defa6-714a-4160-bd96-a8b32223892e` | `17b7a02d7f95` | 3/3 | 81,363 | 32.5 s |

The complete goal reported 169,414 tokens, including 168,001 input (133,632 cached) and 1,413 output. The two coding runs used 15 tool calls in total and reported zero tool failures or transport retries. The goal used zero repair attempts. The planner and both coding receipts total 73.1 seconds. The Playwright execution phase took 3.3 minutes including both Docker suites. [Execution in progress](screenshots/milestone-5/execution.png) · [Combined deliverable](screenshots/milestone-5/combined.png)

A physical backend restart after completion preserved the goal projection, both runs, both revision entries and the 36 + 26 task events. Playwright compared these records with the pre-restart receipt and opened the formatter diff in the Hub. [Recovered formatter diff](screenshots/milestone-5/diff.png)

The implementation passed typecheck, lint, build, 28 unit/integration tests and five regular Playwright checks. The real planning, dispatch and recovery phases also passed independently. Regression tests use temporary Git repositories and SQLite databases to cover stale plans, graph validation, duplicate ticks, verified ordering, unauthorized promotion, pause, cancellation, failure, budget and restart behavior.

## What the earlier token counts show

| Observed run | Input | Cached input (subset) | Output | Tools |
|---|---:|---:|---:|---:|
| Milestone 4 initial | 62,905 | 46,464 | 423 | 5 |
| Milestone 4 correction | 64,440 | 47,616 | 395 | 9 |
| Milestone 5 planner | 13,391 | 0 | 385 | 0 |

Input accounted for over 99% of each M4 run. About 74% of that input was cached. These receipts include cumulative context across the turn. They do not break down tool definitions, project instructions and file contents, or establish a monetary cost. A goal step receives its own deliverable, allowed paths, constraints and test criteria. Its workspace contains verified predecessor code. Model profiles for small and complex jobs are configurable. This planning sample establishes a measured baseline for a different workload.

## Reproducing the browser checks

`npm run test:e2e` exercises the editor without consuming live tokens. The opt-in suite `npm run test:live:review -- goals.spec.ts` uses `FACTORY_REVIEW_URL` and three `FACTORY_M5_PHASE` values. The `plan` phase requires explicit planning consent and `FACTORY_M5_PLAN_APPROVED=yes`. The `execute` phase requires the exact human-authorized `FACTORY_M5_APPROVED_REVISION`. The read-only `restore` phase compares the goal, execution receipts and event histories with the local pre-restart evidence. The optional `review` phase records operator review of an explicitly provided `FACTORY_M5_REVIEWED_COMMIT`. The acceptance harness stores its local identifiers and evidence in `.cache`.
