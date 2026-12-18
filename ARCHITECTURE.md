# Architecture

## Local runtime

The root npm workspace contains a React/Vite client, a Fastify API and a shared contracts package. Node 24 executes the API’s erasable TypeScript directly. Vite forwards same-origin `/api` requests to the loopback API. The browser loads the Three.js scene on demand. Geometry, characters, terrain, bridges and the brand mark are original procedural assets. Fonts and icons ship locally through Fontsource and Lucide.

| Boundary | Responsibility |
| --- | --- |
| `apps/web/src/world` | Seeded procedural geometry, camera, picking, lighting, agent animation and renderer disposal |
| `apps/web/src/World.tsx` | Accessible map labels, two-way selection and the list fallback |
| `apps/web/src/App.tsx` | Control room, command forms, inspectors and SSE subscription |
| `packages/contracts` | Version 1 event envelope, discriminated payload schemas, snapshots, store and adapter interfaces |
| `apps/api/src/simulator.ts` | Deterministic station transitions, test retry and approval handoff |
| `apps/api/src/factory.ts` | Validate events, advance sequences, project task and agent state, retain history |
| `apps/api/src/server.ts` | HTTP validation, serialized commands, event delivery and client cleanup |

## Events and projections

A REST command or simulation tick emits typed events into the factory sink. Each event receives a UUID, task ID, run UUID, UTC timestamp, per-run sequence, event type and payload. Zod validates each envelope before append. The factory updates its in-memory projection synchronously and publishes one snapshot per command or tick. Commands in one process run sequentially. Approval is an explicit human action in the demo. Later handoffs can reach Operations while earlier releases wait for a decision.

The UI consumes snapshots. Inspectors use the same task, agent and event records as the map and activity feed. Model color, status marker and movement derive from the agent state. Simulation pause and reduced-motion preferences suspend character motion. Orbiting the camera remains user controlled.

## Local HTTP interface

| Endpoint | Result |
| --- | --- |
| `GET /api/health` | Process health and execution mode |
| `GET /api/state` | Complete bounded projection |
| `GET /api/events` | SSE snapshots and validated domain events |
| `POST /api/tasks` | Create a task with a trimmed 1–96 character title |
| `POST /api/simulation` | Set the boolean `paused` flag |
| `POST /api/tasks/:id/approve` | Complete a pending demo release, or return 409 |

SSE emits named `factory-event` frames followed by a `snapshot` frame. Snapshot IDs contain the run UUID and high-water sequence separated by a slash. Native EventSource sends that cursor in `Last-Event-ID` on reconnect. The server replays retained events after the cursor for the same run and then reconciles the client with the current snapshot. Fresh, expired and previous-run cursors receive the current snapshot. Consumers deduplicate replayed domain events by event UUID. Heartbeats maintain idle connections. Closing the stream releases its subscription.

## Durable projections and the Live runner

Demo keeps its existing routes, station transitions and timer. Live has an independent projection and SSE endpoint under `/api/live`. Its persistent stream ID identifies the cursor namespace. Each Live event carries the ID of its own execution attempt and a sequence within the mode. Switching modes changes the browser subscription and retains the same world and inspector components.

A single SQLite writer holds the local database lock. The versioned SQL migration creates the projections and event journal. Each mutation commits its new events and projection in one transaction before publication. The projection includes task scope, execution records, approval requests and decisions, current agents, results and artifact paths. Older events are accessible at `/api/{mode}/tasks/:id/history?before=<sequence>` in descending pages of 256. Startup reconciles formerly active attempts to interrupted status.

Live creation resolves the current Git commit and records the requested attempt. Approval requires its exact run ID. The orchestrator creates a fresh worktree and starts App Server over private stdio. Its local authentication stays inside Codex. The adapter checks workspace policy and sandboxed Node startup before a turn. External MCP tools, plugins, hooks and web search are disabled. The host passes observer metadata into the shared validated event sink. Model-generated command text, raw output and account records stay outside the browser.

After the turn, the adapter can execute a reviewed test file through the sandboxed App Server command interface with an argv vector and a 60-second test timeout. The host collects changed paths against the approved starting commit, including untracked files. Cancellation signals the turn and terminates the owned transport. The overall deadline and observed-usage interruption also cover the verification phase.

The local service is for a trusted single-user machine. Loopback binding and browser same-origin checks protect the command routes. Other processes running as the same OS user remain within the trust boundary. SQLite snapshots and worktrees remain on disk until the operator archives them.

## Revision review and integration

A completed run exposes its review and audit at `/api/live/tasks/:id/runs/:runId/review` and `/review/history`. Git enumerates tracked and untracked changes. A temporary index constructs a tree from bounded, checked file contents. The revision digest binds the run, execution base, target HEAD and tree. The browser sends only that digest and a decision. Incomplete previews block approval. A local user with access to the repository remains trusted.

Explicit integration snapshots the source again, merges immutable trees using Git plumbing and creates a new local branch. Only the integration branch is checked out. Verified reviews reopen from their stored Git objects. Reloading a review requests the current working files. SQLite stores the decisions, state changes, test receipts and commit. A failed check can be repeated against the same retained commit. Interrupted integrations remain visible after a restart.

The verifier clones a read-only Git bundle inside a disposable Linux container with private loopback, no outbound network, no host ports, no Docker socket and no credential mounts. The server requires a locally built verifier image. Approved project code and tests run as a non-root user with CPU, memory, process and time limits. Stage failures retain a bounded local diagnostic log. The agent runner still uses the Codex App Server sandbox.

Each new execution starts a fresh Codex thread. The adapter replaces per-run totals from cumulative App Server notifications and ignores older totals. Cached input is a subset of input. Advisory warnings and optional cancellation act on reported usage, which can arrive after a threshold has been exceeded.

## Feedback and follow-up runs

SQLite migration 003 records each reviewable output with its task, run, parent revision, snapshot and Git commit. A private Git ref keeps the complete tree reachable. The task projection holds the original specification and per-attempt telemetry. The journal, review decisions and verification receipts are keyed to their original run or revision.

Submitting feedback to `/review/feedback` records the request against the selected revision and creates a pending child in one SQLite transaction. Resubmitting the same feedback and criteria returns the existing child. Explicit start approval checks the pending run ID and checks out its parent's pinned commit in a new worktree. A fresh Codex thread receives the specification, requested edits, criteria and prior failure information. Each task permits three successive feedback generations. The retry policy applies independently to the attempts for each parent revision.

An operator can supply up to four criteria per request. A machine-checkable example names a workspace module, export, scalar input and expected output. The runner executes the fixed assertion program inside its sandbox and the integration verifier repeats it on the approved commit. Descriptive criteria remain marked for human review. Failed attempts with a reviewable snapshot can receive feedback.

The task's `/revisions` and `/revisions/compare` routes read retained revisions and compare Git trees. The review shows the cumulative deliverable against the task base. The comparison shows the changes between the two selected trees. A superseded attempt cannot acquire a new integration approval. Previously integrated commits keep their existing receipts.

## Goals

Live → Goals starts a read-only planning turn in an empty temporary directory. The same App Server client checks the local account, sandbox and external tool inventory. The host validates the structured output, unique task keys, acyclic dependencies, exact files and required Node test paths. An operator can request a replacement plan. SQLite migration 004 retains the planning attempts, every plan revision and the operator's decisions. The approval digest covers the goal ID, starting commit, objective, scope, constraints, acceptance criteria, budgets, branch policy, graph, feedback and model profiles.

One scheduler in the existing Fastify process reconciles SQLite state before dispatch. It reserves each task ID durably before creating its Live task, uses the existing single Codex slot, and starts the task from the last verified goal commit. The ordinary task command routes defer goal-owned execution and integration to the approved plan. A repeated dispatch observes the existing attempt. A restart during a Codex run leaves an interrupted attempt for inspection. Completed attempts and verifier candidates can be reconciled without starting another agent. This reuses the eligibility, reconciliation and bounded-backoff patterns in the [OpenAI Symphony specification](https://github.com/openai/symphony/blob/main/SPEC.md).

The Git tree and Node test receipt must match the approved step scope. The Docker verifier checks the immutable candidate, reruns predecessor tests and runs the project suite. Only then can the scheduler advance `factory/goal-<id>` with a compare-and-swap. A plan without internal integration permission stops for explicit promotion of each verified revision. Failed gates retain their receipts. A reviewable failure can start a bounded Milestone 4 correction after backoff. Repeated diagnoses, interrupted runs, budget exhaustion and scope violations block the goal. Pausing stops dispatch and promotion while allowing in-flight work to finish. Cancellation interrupts active Codex execution.

`config/goal-budgets.json` controls read-only planning limits, the UTC-day pool across goals, repair limits and model profiles. Run counts and dependency checks govern admission. Time limits interrupt the Codex transport. A running container check has its own timeout. Token cancellation follows provider notifications and may overshoot. Per-goal totals add the latest counters for each distinct planner and coding run, including repairs. Cached tokens are included in input. The Hub exposes the combined diff, exact head, verification results, task inspectors and decision history.

## Protected staging

The exam baseline is `milestone/review-integration` at `471ce36`. Netlify serves the protected Hub. Oracle runs Caddy, the OAuth gateway, Fastify Core, n8n, PostgreSQL and an independent verifier. The Basic B coding process runs on the operator's computer. [Exam evidence](docs/cloud-exam.md) · [Staging runbook](docs/protected-staging.md)

```mermaid
flowchart TD
    Owner["Operator / reviewer"]
    GH["GitHub<br/>Issues, labels, branches and PRs"]
    Model["Refinement model provider"]

    subgraph Netlify["Netlify · protected frontend"]
        Hub["Static React / Vite Hub"]
    end

    subgraph Oracle["Oracle · protected staging"]
        Caddy["Caddy · TLS ingress"]
        Gateway["Gateway · OAuth and access checks"]
        Core["Fastify Core<br/>exam state and event sink"]
        DB[("PostgreSQL ledger")]
        Git[("Private Git objects and receipts")]
        N8N["n8n · LF-01 to LF-04"]
        subgraph Verify["Independent verifier boundary"]
            Broker["Verifier broker · private Unix socket"]
            Docker["Rootless Docker<br/>isolated test container"]
        end
        Caddy <-->|"HTTPS proxy"| Gateway
        Gateway <-->|"Private Core credential"| Core
        N8N <-->|"Private exam API"| Core
        Core <-->|"Atomic event and state writes"| DB
        Core <-->|"Retained candidate and receipt"| Git
        Core <-->|"Git bundle and test receipt"| Broker
        Broker -->|"Read-only candidate"| Docker
    end

    subgraph Laptop["Operator workstation · Basic B execution"]
        Runner["Outbound runner · job lease"]
        Agent["Sandboxed Codex App Server<br/>pinned Git worktree"]
        Runner <-->|"Approved scope, result and usage"| Agent
    end

    Owner -->|"Load Hub"| Hub
    Hub -.->|"HTTPS commands and SSE"| Caddy
    Gateway <-->|"OAuth and operator identity"| GH
    Owner -->|"Ideas · Approve · QA · Merge"| GH
    Core <-->|"GitHub App writes"| GH
    Runner <-->|"HTTPS lease and result"| Caddy
    N8N -->|"LF-01 refinement"| Model
```

The Hub consumes Demo and Live snapshots and sequenced events. Browser commands enter through Fastify. The gateway authorizes the GitHub operator using OAuth state and PKCE, a short-lived session cookie, origin checks and CSRF protection. Caddy terminates public TLS. The Hub session, private Core bearer, n8n exam bearer and runner credential have separate roles. The dedicated n8n listener is reached over a private Docker network. [Gateway](apps/api/src/gateway.ts) · [Netlify configuration](netlify.toml) · [Staging Compose](ops/cloud/compose.staging.yaml) · [Refinement network](ops/cloud/compose.staging-refinement.yaml)

Core is the single PostgreSQL writer. It persists the validated event stream and projections before publishing SSE, restores the ledger after restart and can replay recent events by cursor on reconnect. Retained Git objects identify candidate trees. The Core container has no Docker socket. Its verifier client reaches an allowlisted Unix socket on Oracle. The separate verifier account runs rootless Docker, verifies the bundle and exact candidate, and runs the approved test and quality checks with a read-only candidate input, resource limits and a container without network egress or credential mounts. Core validates the returned receipt before publication. [Ledger](apps/api/src/ledger.ts) · [PostgreSQL adapter](apps/api/src/postgres.ts) · [Oracle verifier](scripts/oracle-verifier.mjs) · [Verifier runbook](docs/protected-staging.md#local-basic-b-verifier-on-oracle)

### Workflow responsibilities

| Workflow | Responsibility | Observed staging state after M4.1 |
| --- | --- | --- |
| [LF-01](workflows/exam/LF-01.json) | Poll for eligible Issues, acquire a Core claim, refine with the configured model, validate the schema and submit the result. Core publishes the specification and advances the label to `Ready for approval`. | Timer-triggered execution `53120` delivered one specification. The workflow was deactivated after the one-shot test. |
| [LF-02](workflows/exam/LF-02.json) | Poll dispatch candidates. Core validates the owner's `Approved` event against the current specification, pins the base SHA, changed-file scope, designated test, budget and deadline, then records `Building`. | Active. Basic A records the manual handoff. In local Basic B, Core makes the approved work available for the local runner's outbound lease. |
| [LF-03](workflows/exam/LF-03.json) | Reconcile execution results and question or failure outcomes. Core retains the result and directs the case to human input or `Stuck` when needed. | Active. A retry requires fresh human approval. |
| [LF-04](workflows/exam/LF-04.json) | Reconcile the PR and human QA. Core can publish a verified Basic B branch and PR once, flag edits to existing tests, transition to `Your QA` and record `Done` after the owner merges the verified head. | Active. It reconciled bot-created PRs #22 and #27 through owner merge and `Done`. |

### Human approvals and execution paths

- **Basic A.** The owner reviews the refined specification and applies `Approved`. The operator starts the coding session, opens the PR against the canonical branch and controls the merge after QA. LF-04 reconciles the manually opened PR. [Basic A evidence](docs/cloud-exam.md#evidence-matrix)
- **Basic B.** The same approval gate creates an eligible job. The local runner polls outbound over HTTPS and leases one job. Its Codex App Server starts from the approved SHA in a dedicated worktree, installs locked dependencies from the local npm cache with scripts disabled and runs the approved Node test. Core validates the submitted revision, requests independent Oracle tests and publishes the PR through the GitHub App after verification. The owner controls the QA decision and merge. LF-04 records the merge of the exact verified head as `Done`. [Runner](scripts/local-runner.mjs) · [Core lifecycle](apps/api/src/exam.ts) · [Independent receipt and QA](https://github.com/Dmikko/LivingFactory/pull/22)
- **M4.1 refinement acceptance.** The scoped one-shot test allowed LF-01 to reach `Ready for approval` for issue #24 with execution dispatch disabled. The original issue scope and workflow settings were restored afterward. [One-shot evidence](docs/cloud-exam.md#lf-01-implementation-and-live-evidence)
- **GitHub Actions adapter.** The repository also contains the earlier hosted runner and an independently verified offline rehearsal. Hosted exam Actions was disabled in the staging configuration verified for Basic B. [Hosted runner workflow](.github/workflows/factory-exam.yml) · [Offline acceptance](docs/protected-staging.md#m56b-github-actions-acceptance)

The checked-in local Basic B policy sets 600 seconds, 500,000 total reported tokens and 1,800,000 weighted units. Core weights uncached input at 20, cached input at 1 and output at 100. App Server usage reports are cumulative and may arrive after generation. The limit governs Factory's interruption decision. [Budget configuration](config/task-budgets.json) · [Local budget enforcement](apps/api/src/local-result.ts)

## Supplemental n8n experiments

The [Lab collection](docs/exam/lab/README.md) sits alongside the operational exam pipeline. The exports contain manual triggers and ship inactive. Lab v1 models the process as a 163-node prototype with 12 simulated scenarios and a separate local review. Lab v2 adds actual local Qwen refinement and review while retaining simulated external integrations. Lab v3 measures three discrete agent tool choices against fixed reference outputs.

Lab v4 embeds a frozen GitHub extraction with BGE-M3 at 1,024 dimensions. An isolated memory workflow stores and queries six tasks, six PRs, four files, 30 acceptance criteria and 30 relationships through Neo4j. The retrieval workflow passes the highest-ranked result to Qwen. Execution 53844 ranks three expected issues first. The evidence records unsupported interpretations in generated answers separately from retrieval accuracy. LF-01–LF-04 do not synchronize this memory automatically. [Memory workflow and limitations](docs/exam/lab/memory-v4/README.md)
