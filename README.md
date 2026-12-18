# Living Factory

**Exam** · [Report (PDF)](docs/exam/rapport.pdf) · [Exam guide](#protected-staging-and-exam) · [LF-01–LF-04](workflows/exam) · [Lab gallery and nine exports](docs/exam/lab/README.md)

[View the 163-node simulation](docs/exam/lab/pipeline-v1.png) or [the Qwen variant](docs/exam/lab/pipeline-v2.png). Each diagram includes 12 notes. Both are separate lab experiments.

A software factory with Demo and Live views across four floating islands. Explore the world, inspect the agents, and follow a task through planning, implementation, tests, and release approval.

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

## Local runner transport probe

Run `npm run runner` from the repository root with `FACTORY_RUNNER_URL` set to the
gateway HTTPS origin (or `http://127.0.0.1:PORT` for local tests) and
`FACTORY_RUNNER_TOKEN_FILE` pointing to an external private file containing a separate
random base64url token (32–128 characters). The runner polls every ten seconds.
Use `npm run runner -- --once` for one poll. It opens no listener.

The gateway and staging Core opt in with `FACTORY_RUNNER_PROBE=1`. Only Core
and the runner need the token file. Use one Core process, one dedicated test
issue in feedback mode and disabled exam Actions. Each probe consumes an approved
attempt. A 30-second reservation renews only until the original deadline.
An acknowledged probe ends as interrupted, with a retained receipt and no revision.
It cannot publish a PR. Keep this mode off for real deliveries.

### Local Basic B

Set `FACTORY_LOCAL_EXECUTION=1` on Core and its gateway for the selected
staging issue in feedback mode. Turn off exam Actions and transport probe mode
for that issue. Configure the same separate runner token file on Core and the
runner host. Prepare its checkout so it already contains the approved base
commit, then start `npm run runner -- --execute`. The runner opens only
outbound connections. A lost lease ends the attempt without reassignment.

Install the locked dependencies on the runner host first to warm its npm
cache. Before starting Codex, Basic B installs that lock offline with lifecycle
scripts disabled inside the job worktree. The sandbox uses its own temporary
area on Windows and resolves project dependencies inside the checkout.

Set `EXAM_BASE_BRANCH=milestone/review-integration` for the exam repository.
Core sends the candidate bundle to the independent Oracle verifier over a
private Unix socket. The broker runs `living-factory-verifier:m3` on its own
rootless Docker daemon. Candidate containers receive the read-only bundle
and run without network access or credentials.
Core requires passing checks on the reconstructed commit before LF-04
can publish. Local submissions support additions and edits to in-scope
regular text files. App Server token counters can lag provider usage.

To exercise the offline flow, set `LF_DOCKER_FIXTURE=1` and run
`npm test -- tests/local-execution.test.ts` with the verifier image available.
The fixture uses loopback HTTP, two temporary Git checkouts, a simulated agent
and simulated GitHub calls.

## Verification

| Command | Coverage |
| --- | --- |
| `npm run typecheck` | Strict TypeScript across app, contracts, configs and tests |
| `npm run lint` | ESLint across the repository |
| `npm test` | Deterministic lifecycle, validation, capacity, approval, replay and reset |
| `npm run build` | Type check and production web assets in `dist/web` |
| `npm run test:e2e` | Real-browser task lifecycle, map, inspectors, camera, responsive layout and fallback |

Install a browser with `npx playwright install chromium` before running E2E. On Windows the suite can use an installed Chrome. The suite starts an isolated factory on ports 5193 and 4393. Screenshots and failure traces go to `test-results/`. The [mobile screenshot](docs/screenshots/mobile.png) shows the narrow layout.

## Protected staging and exam

The academic handoff uses the original [LivingFactory repository](https://github.com/Dmikko/LivingFactory). The integrated exam baseline is `milestone/review-integration` at [`54d0032`](https://github.com/Dmikko/LivingFactory/commit/54d0032fd09baf96805b0df0b33fcc4fde4f27d7). The live runs in the evidence were pinned to their recorded bases. Original issues, pull requests, comments and Actions runs are the evidence of record.

| Start here | What it covers |
| --- | --- |
| [Local installation](#start-locally) and [demo steps](#explore-the-factory) | A credential-free run of the Factory and its Demo lifecycle. |
| [Architecture](ARCHITECTURE.md#protected-staging) and [Queue Board example](examples/queue-board) | Implemented system boundaries, human approvals and the example project used in the exam. Run the example using [the commands below](#run-the-queue-board-example). |
| [LF-01](workflows/exam/LF-01.json) · [LF-02](workflows/exam/LF-02.json) · [LF-03](workflows/exam/LF-03.json) · [LF-04](workflows/exam/LF-04.json) · [Import guide](docs/cloud-exam.md#import-the-operational-workflows) | Operational n8n workflows for intake, dispatch, results and PR/QA reconciliation. [Responsibilities](ARCHITECTURE.md#workflow-responsibilities) |
| [Exam evidence matrix](docs/cloud-exam.md#evidence-matrix) and [verifier runbook](docs/protected-staging.md#local-basic-b-verifier-on-oracle) | Basic A issue/PR pairs, Basic B verification and schedule-triggered intake. |
| [Basic B metrics](docs/exam/metrics/README.md) | Four observed cases and their source links. #26 reached `Done` 44 seconds after merge. The separate `check26.mjs` check passed all 9,331 input lists. |
| [Lab workflow gallery](docs/exam/lab/README.md#se-forløbene-uden-at-installere-n8n) · [Lab import guide](docs/exam/lab/README.md#importér-i-et-isoleret-lab-miljø) | Four supplemental n8n experiments with nine exports, saved observations and offline verification. |
| [Ten-minute demonstration](docs/exam/demoplan.md) and [publication audit](docs/exam/publiceringsaudit.md) | A walkthrough using saved evidence, plus owner decisions and public-access checks. |

[Issue #24](https://github.com/Dmikko/LivingFactory/issues/24) ends at `Ready for approval` and is intake evidence. [Issue #21](https://github.com/Dmikko/LivingFactory/issues/21) and [PR #22](https://github.com/Dmikko/LivingFactory/pull/22) record Basic B through independent verification, owner merge and `Done`. [Issue #26](https://github.com/Dmikko/LivingFactory/issues/26) and [PR #27](https://github.com/Dmikko/LivingFactory/pull/27) add the observed question, owner reply, fresh approval, independent verification and automatic `Done` after owner merge. Both #26 attempts ran through the local runner on the operator's home Windows PC. Protected staging and n8n runtime links require their corresponding access. [Read the exam report](docs/exam/rapport.pdf).

### Run the Queue Board example

After `npm ci`, start the example from the repository root and open **http://127.0.0.1:5180/**.

```sh
npm exec -- vite examples/queue-board --host 127.0.0.1 --port 5180 --strictPort
```

Run the example’s Node tests from a separate terminal.

```sh
node --test "examples/queue-board/*.test.mjs"
```

See the [workflow exports](workflows/exam), [actual staging refinement prompt and schema](docs/cloud-exam.md#actual-staging-refinement-prompt-and-schema), and [cloud configuration examples](ops/cloud).

## Local Live coding

Click **Demo mode** in the header to switch views, or select the Codex option when creating a task. Enter the coding scope and an optional repository-relative Node test file. Review the base commit, scope, verification command and token threshold in the inspector. **Approve start** authorizes that exact attempt. Creating the task or requesting a retry leaves it pending.

The server uses the pinned official Codex App Server with your existing local Codex login. If sign-in is required, run `npx --no-install codex login` from the repository on the machine hosting the Hub. Windows uses the native MXC sandbox. To use an already provisioned elevated sandbox, set `FACTORY_WINDOWS_SANDBOX=elevated` and restart. See the [official Windows sandbox guide](https://developers.openai.com/codex/windows/) for the compatibility probe and provisioning instructions.

One Live attempt can run at a time. The runner branches from the reviewed commit into `.cache/worktrees/<run-id>`. Published activity includes observed tool lifecycles, exit codes, thread and turn IDs, changed paths and the independent Node test result. **Cancel run** stops the attempt. Review retained changes with `git -C "<worktree>" status --short` and open the files from the inspector’s worktree path. Integration with the main branch is a separate human decision.

## Local persistence and limits

The local server stores both modes in `.cache/factory.sqlite`. Stop the server before copying the database. Restarting restores tasks, attempts, approval decisions, agent states and event history. An interrupted run requires a fresh approval. Run worktrees are retained for inspection.

The default deadline is ten minutes with one manually approved retry. Reported token usage triggers interruption after the threshold is reached. Provider reporting can lag execution and include cached input. This threshold supplies a stop signal rather than a hard billable cap. The inspector shows the threshold for the individual attempt. Defaults are in [task budgets](config/task-budgets.json).

The recent SSE window contains 256 events. Earlier history remains accessible through the inspector and the paginated task history endpoint. Automated tests use isolated state and fixtures. To review a previously completed live coding run without invoking the model again, set `FACTORY_REVIEW_TASK` to its task ID and run `npm run test:live:review` against the running Hub. Set `FACTORY_REVIEW_URL` if it uses a different port. See the [milestone acceptance record](docs/live-acceptance.md).

See [the specification](SPEC.md), [architecture](ARCHITECTURE.md) and [the execution decision](docs/decisions/0002-local-execution.md).

## Review a completed Live run

From the repository root, build the local verifier with Docker using Linux containers:

```sh
docker build --tag living-factory-verifier:m3 --file ops/verification.Dockerfile .
```

Rebuild the image when the dependency lock or workspace manifests change. Choose **Live mode**, open a completed task and select **Review changes**. Inspect its diffs and execution tests. **Approve revision** records the exact source and target. **Integrate locally** creates a local branch and runs verification. The inspector shows the checks, commit and review history. **Recheck integration** repeats failed checks against the retained commit.

Live task creation offers local default, Sol Low and Astra High profiles. Select a warning percentage and choose whether a subsequent usage report should interrupt execution. Model access depends on the signed-in account. Historical fields without an observed measurement show a dash.
