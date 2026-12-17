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

```mermaid
flowchart LR
    Operator["Operator browser"] --> Hub["Private Netlify site<br/>React / Vite / Three.js Hub"]
    Operator <-->|"HTTPS commands and SSE"| Caddy["Oracle Caddy"]
    Caddy <--> Gateway["Gateway<br/>OAuth session, origin and CSRF checks"]
    Gateway <-->|"GitHub OAuth and operator identity"| GitHub["GitHub App and repository<br/>Issues, labels, PRs"]
    Gateway <-->|"Private Core bearer · 8081"| Core["Socket-free Core<br/>scheduler, exam lifecycle, event sink"]
    Core <--> DB[("Staging PostgreSQL")]
    Core --> Refs["Retained Git commits and receipts"]
    N8N["n8n · LF-01 to LF-04"] <-->|"Private exam bearer · 8082"| Core
    N8N -->|"LF-01 refinement credential"| Provider["Model provider"]
    Core <-->|"App installation token"| GitHub
    GitHub <-->|"Pinned dispatch and artifacts"| Host
    subgraph Runner["Ephemeral GitHub-hosted Linux runner"]
        Host["Trusted runner wrapper"] --> Agent["Isolated worktree<br/>Codex App Server container"]
        Agent -->|"Closed Docker network"| Relay["Restricted model relay"]
        Host -->|"Immutable candidate bundle"| Verify["Independent Docker verifier<br/>no network or credentials"]
        Verify -->|"Test receipt"| Host
    end
    Relay -->|"Exam workflow only · provider credential"| Provider
```

The Hub reads shared projections in Demo and Live. The Oracle gateway handles GitHub OAuth with state and PKCE, checks the numeric operator identity and issues a short-lived in-memory session with a Secure, HttpOnly, SameSite=Lax cookie. It restricts browser origins and checks CSRF for mutations. Caddy exposes the gateway over TLS. Both Core ports are private. n8n uses a separate bearer on a dedicated Docker network to the exam listener. [Gateway](apps/api/src/gateway.ts) · [Staging Compose](ops/cloud/compose.staging.yaml) · [Refinement network](ops/cloud/compose.staging-refinement.yaml)

Core commits projections and sequenced events through its single PostgreSQL writer before publishing SSE. It restores approvals, event history, exam cases, execution receipts and revisions after restart. An SSE reconnect can replay from `Last-Event-ID` within the retained window and reconcile with the current snapshot. Retained Git objects hold each verified candidate tree. Gateway sessions live in its own process. [Ledger](apps/api/src/ledger.ts) · [PostgreSQL adapter](apps/api/src/postgres.ts) · [Staging acceptance and recovery](docs/protected-staging.md)

### Exam execution and QA

LF-01 claims a refinement and passes it through the AI prompt. Core validates the schema and claim before the GitHub App posts a versioned specification. The owner can request a new refinement with `/refine`. LF-02 asks Core to dispatch after explicit owner approval, LF-03 collects results, and LF-04 reconciles PR and QA state. Core owns the transitions and GitHub writes. Approval binds the issue, current spec, base SHA, scope, test and execution limits. [Workflow exports](workflows/exam) · [Exam lifecycle](apps/api/src/exam.ts)

The staging Core's opt-in `manual` refinement mode limits Basic A to the configured owner-authored Issue with the `Manual` label. LF-02 validates the latest specification and human approval and marks the Issue `Building`. The operator implements through Codex and opens the PR from the repository's `issue-N` branch against the configured `EXAM_BASE_BRANCH`. LF-04 reads the PR and reconciles the Issue to `Your QA` and `Done`. [First Basic A delivery](docs/exam/m0-first-issue.md)

The trusted wrapper checks out the pinned base and runs Codex App Server in a restricted container. GitHub credentials stay on the trusted side. The exam workflow restricts the model credential to the relay, which enforces the model and absolute deadline, preflights input and reserves allowed output before generation. The 32,000-token admission budget is subject to provider counting and reporting, so final billable usage can exceed it. The separate verifier runs against an immutable Git bundle, with no network or credentials. Core checks artifact identity, digests, commit ancestry, changed paths and independent test results before retaining the revision. [Exam workflow](.github/workflows/factory-exam.yml) · [Runner](scripts/run-actions-exam.mjs) · [Relay budget](ops/cloud/model-budget.mjs) · [Verifier](ops/verify-actions-exam.mjs)

Local Basic B prepares locked dependencies from the runner's prewarmed npm cache with lifecycle scripts disabled. The candidate worktree owns its dependencies and temporary directories. The existing Codex sandbox policy applies to both the turn and the fixed Node test after the turn. The Oracle verifier independently repeats that test and the full suite against the retained candidate before LF-04 can publish it.

The approved local job carries the raw token limit and weighted budget policy. Core recomputes weighted units as 20 per uncached input token, 1 per cached input token and 100 per output token by default. The limits are 1,800,000 weighted units, 500,000 raw tokens and 8,192 output tokens, with a 600-second deadline. The observed 322,122-token run would use 1,228,185 weighted units. Units describe an internal limit. Codex reports usage after generation and this protocol version exposes cumulative usage without an authoritative per-request counter for enforcing a local model-call limit. [Budget configuration](config/task-budgets.json)

The sequence shows the intended enabled exam path. The staging acceptance boundary is manual LF-01 refinement and an independently verified offline Actions run. Schedules for LF-01–LF-04 and exam dispatch were disabled at the last verified release. [Evidence matrix](docs/cloud-exam.md#evidence-matrix)

```mermaid
sequenceDiagram
    actor Owner
    participant GH as GitHub
    participant N8N as n8n LF-01 to LF-04
    participant Core
    participant Job as Actions runner
    participant Hub
    Owner->>GH: Open Issue with Ideas
    N8N->>Core: LF-01 claim current refinement
    N8N->>N8N: Refine with AI and parse the specification
    N8N->>Core: Submit specification and claim
    Core->>GH: Validate, post one spec, set Ready for approval
    opt Owner requests clarification
        Owner->>GH: Post /refine with answers
        N8N->>Core: LF-01 claim and submit a new revision
        Core->>GH: Publish the validated revision
    end
    Owner->>GH: Review latest spec and apply Approved
    N8N->>Core: LF-02 poll for eligible work
    Core->>GH: Check approval, mark Building and dispatch pinned job
    GH->>Job: Start isolated Codex attempt
    Job->>Job: Run independent Docker verification
    Job-->>GH: Upload receipt and Git bundle
    N8N->>Core: LF-03 poll for result
    Core->>GH: Reconcile job and download artifact
    alt Receipt and candidate pass
        Core-->>Hub: Persist revision and stream progress via SSE
        N8N->>Core: LF-04 reconcile review
        Core->>GH: Push exact issue branch, open one PR, set Your QA
        alt Owner requests changes on verified head
            Owner->>GH: Submit CHANGES_REQUESTED
            N8N->>Core: LF-04 observe review
            Core->>GH: Record feedback and set Ready for approval
        else Owner merges exact verified head
            Owner->>GH: Merge after review
            N8N->>Core: LF-04 observe merge
            Core->>GH: Set Done
        end
    else Question or failure
        Core->>GH: Set Waiting for you or Stuck
        Note over Owner,Core: A new attempt requires a fresh owner approval
    end
```
