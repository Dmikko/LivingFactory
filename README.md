# Living Factory

A local software-factory simulator set on four floating islands. Explore the world, inspect the agents, and follow a task through planning, implementation, tests, and release approval.

![Factory overview](docs/screenshots/desktop.png)

## Start locally

Use Node.js 24.12 or newer on the Node 24 line and npm 11. From the repository root:

```sh
npm ci
npm run dev
```

Open **http://127.0.0.1:5173/**. The API health check is available at **http://127.0.0.1:5173/api/health**. Both listeners bind to loopback. The demo runs without credentials. Copy `.env.example` to `.env` to change ports or the interval between simulation ticks. Restart the command after changing backend files or environment settings. Vite reloads frontend edits.

## Explore the factory

1. Drag the map to orbit. Use the camera buttons to zoom or reset. Select a building, island label, or directory entry to inspect an island. Select a character or open the island’s assigned team member to inspect an agent.
2. Choose **New task**, enter a title, and open its history. A simulation tick moves work into available stations. Every third task encounters one deterministic test failure and retry.
3. Open **Approvals** to approve a simulated release. The task reaches 100% and appears under **Tasks → Completed**.
4. Pause freezes automatic transitions across all open tabs. Commands and approvals remain available. The simulation rests when all clients disconnect. The list view exposes the same inspectors and appears automatically if WebGL fails.

## Verification

| Command | Coverage |
| --- | --- |
| `npm run typecheck` | Strict TypeScript across app, contracts, configs and tests |
| `npm run lint` | ESLint across the repository |
| `npm test` | Deterministic lifecycle, validation, capacity, approval, replay and reset |
| `npm run build` | Type check and production web assets in `dist/web` |
| `npm run test:e2e` | Real-browser task lifecycle, map, inspectors, camera, responsive layout and fallback |

Install a browser with `npx playwright install chromium` before running E2E. On Windows the suite can use an installed Chrome. The suite starts an isolated factory on ports 5193 and 4393. Screenshots and failure traces go to `test-results/`. The [mobile screenshot](docs/screenshots/mobile.png) shows the narrow layout.

## Runtime boundaries

This milestone uses a deterministic demo adapter. State resets on process restart, with up to 80 retained tasks and 256 retained events. Older task histories may be partial. No model is invoked and no token usage or model cost is reported. The checked-in [task budgets](config/task-budgets.json) are proposed live-run limits. Runtime enforcement currently covers the demo store, input validation and a single retry in the deterministic test scenario.

See [the specification](SPEC.md), [architecture](ARCHITECTURE.md) and [architecture decisions](docs/decisions/0001-local-demo.md). The production build produces frontend assets. Hosting the API and serving those assets together is a separate deployment step.
