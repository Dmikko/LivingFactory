# Architecture

## Runtime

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

The service is for a trusted single-user machine. Loopback binding and browser same-origin checks protect the command routes. Other processes running as the same OS user remain within the trust boundary. SQLite snapshots and worktrees remain on disk until the operator archives them.
