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

## Storage and future execution

The ring store retains 256 events and the projection retains 80 tasks. At capacity, the factory can evict an older completed task once an agent no longer references it. It rejects new work when every candidate is active. Seed and transition decisions are reproducible. Timestamps, UUIDs and timer delivery reflect actual execution.

A future Codex App Server integration can translate observed session notifications into the existing event sink. The CodexAppServerAdapter contract accepts a task, the shared event sink and a cancellation signal. A future implementation returns observed thread and turn IDs plus usage when available. A live implementation will also need asynchronous session ownership, cancellation, run-level approval handling, persisted cursors and captured usage metrics. The UI stays in Demo mode until that end-to-end path has been verified. The advisory budget file supplies candidate thresholds for that milestone.
