# Cloud and exam handover

The local release candidate adds the exam policy alongside the approved-goal scheduler. Staging, production and the exam acceptance case still require operator provisioning. The acceptance authority is **Final project – AI-Agenter-E2026, version 2, 25 November 2026**. [Course project](https://vogelsang.github.io/AI-Agenter-E2026-public/projects/factory-project.html)

## Deployment inventory

| Component | Observed or intended state |
| --- | --- |
| GitHub | Private `Dmikko/LivingFactory`, repository ID 1472458287. Authenticated owner ID 159536418. Default branch at audit was `milestone/review-integration`. Choose a reviewed exam base that actually contains the example app before a real run. |
| Netlify and DNS | Existing sites `dmikko` and `tilbudsradar` serve other projects. Cloudflare is authoritative. Both intended production hostnames returned NXDOMAIN at audit. A dedicated, protected site and DNS records are pending. |
| Oracle | SSH reached the configured destination and public-key authentication was denied. RAM, disk, CPUs, architecture, Caddy topology, PostgreSQL capacity, available ports and billing on Oracle remain unmeasured. |
| Local Docker | x86-64, 32 logical CPUs and 16,718,630,912 bytes of engine memory. Docker reported 455 MB for gateway, 502 MB for core and 493 MB for agent, including shared layers. Recovery used a new PostgreSQL 16 container. The two pre-existing PostgreSQL containers remained independent. No cloud charge or metered model turn was measured. |
| n8n | The existing inactive Basic A poll/actions workflows provided a polling reference. LF-01 through LF-04 successfully imported as four new definitions in disposable offline n8n **2.36.9**. Production import, credential selection and activation are pending. |

```mermaid
flowchart LR
 Browser --> Netlify[Netlify Hub]
 Browser -->|HTTPS and session cookie| Caddy --> Gateway
 Gateway -->|private bearer| Core
 Gateway -->|PKCE and user ID| GH[GitHub App]
 N8N[n8n schedule and AI refinement] -->|private exam bearer| Core
 N8N -->|refinement only| Model
 Core --> PG[(Dedicated PostgreSQL)]
 Core -->|installation token and issue branch| GH
 Core -->|one worktree| Agent[Unprivileged Codex container]
 Agent -->|closed network| Relay -->|Responses API| Model
 Core --> Verifier[Offline verification container]
```

## Bring up a protected environment

1. Provide a working SSH alias for read-only inventory. Inspect capacity and existing Compose/Caddy networks with the host owner. Reserve up to 4 GiB for the existing offline verifier plus its dependencies, the agent and host services. The core has Docker socket access and belongs on dedicated runner compute. The agent limit is one CPU, 1,200 MiB and 192 processes. These are configured limits, not Oracle usage measurements.
2. On the runner, provision a dedicated role without superuser, create-db or create-role privileges and a private database named `living_factory` (or `living_factory_staging`). Restrict connectivity to that role and runner. Apply `ops/cloud/postgres.sql` as the database owner to an **empty** database using `psql -v ON_ERROR_STOP=1`. Keep the database connection file private. Use verified TLS for a remote database.
3. Provision a single-repository GitHub App. Grant metadata read, contents write, issues write and pull requests write. Leave Actions administration, deployments, workflow editing and branch-protection bypass disabled. Enforce branch protection on the chosen base, including for the App. Register the exact HTTPS gateway callback ending in `/api/auth/callback`. Use separate Apps or credentials for staging and production. Configure the installation ID, numeric repository ID, App bot user ID, OAuth client ID and authorized human user ID. The gateway rechecks the authenticated GitHub identity and account type on each login. [GitHub App user authentication](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)
4. Populate the secret files named in `ops/cloud/compose.yaml` outside the repository. Core and n8n bearers must be distinct random values. Mount the App private key only in the trusted core, the OAuth secret only in the gateway and the project OpenAI API key only in the model relay. The n8n AI node uses a separate restricted project credential. Configure project budgets and model permissions. API token usage is billed separately from a ChatGPT subscription. The local runner stops after usage reports and can overshoot the threshold. The HTTP relay restricts paths and hosted tools. Model compatibility, quota and paid execution still require a real staging turn. [Codex authentication](https://developers.openai.com/codex/auth/)
5. Provision a reviewed Git checkout at `/srv/living-factory/repo` and persistent receipt storage at `/srv/living-factory/receipts`, writable by UID 1000. Set the Docker group ID to the actual socket GID. Build `ops/cloud/Dockerfile` targets `app`, `core` and `agent`; tag the agent `living-factory-agent:5.5`. Build the existing `ops/verification.Dockerfile` as `living-factory-verifier:m3` from the exam base's locked manifests. Record deployed image digests. Keep the agent and verifier images available locally. Protect the immutable images and supervisor files from candidate writes.
6. Start from the staging or production env example. Validate with `docker compose --env-file <environment-file> -f ops/cloud/compose.yaml --profile runner config --quiet`. Run the runner profile only on the dedicated host. The gateway binds a loopback port. Review the Caddy fragment against the actual Caddy namespace before enabling it. For split hosts use private authenticated TLS/VPN, a TLS core origin and restricted gateway/n8n peers. Core ports 8081 and 8082 must stay private. The gateway provides `/healthz` and database-aware `/readyz`. Its short-lived in-memory sessions expire on restart. Bounded, rotating Docker logs omit OAuth query strings.
7. Create a dedicated protected Netlify site, configure the monorepo root and `netlify.toml`, then attach the approved same-site hostnames and DNS after the gateway is ready. Staging uses `staging.factory.dmikko.com` with `api.staging.factory.dmikko.com`. Production uses `factory.dmikko.com` with `api.factory.dmikko.com`. Branch/PR builds point to staging. Authenticated previews require the explicitly allowed same-site frontend hostname. Random Netlify preview origins fail the origin check. Confirm site-level access protection before uploading.
8. Connect n8n privately to the core control network or a restricted internal TLS route. The exports resolve `http://core:8082` on that network. Bind the credential named **Living Factory internal bearer** to an HTTP header named `Authorization` with value `Bearer <exam token>`. Bind **Living Factory refinement project** in LF-01 and review model choice. Import as four new **inactive** workflows. Inspect the graph and credentials, then activate only after owner approval.
9. Run the deployed sign-in check with `LF_BROWSER_URL` set to the approved staging origin and `npx playwright test -c playwright.cloud.config.ts`. Complete real GitHub sign-in as the allowlisted owner, inspect Demo and Live SSE, disconnect/reconnect, and confirm the sequence and snapshot in the browser. Direct requests without the session should return 401. Only these staging steps establish deployed acceptance.

## Remote exam PR and QA

With staging exam Actions enabled, LF-03 records the verified result and LF-04 can advance that issue through QA on the private listener. Core rechecks the retained Actions receipt, the human issue approval, the exact commit and its file scope before publishing to `issue-<number>`. The configured exam branch must still contain the approved starting base. LF-04 uses the same repository installation and needs Contents and Pull requests write in addition to the issue permissions used by intake. Keep LF-04 inactive until explicitly authorized.

Core records the PR request before sending it to GitHub. If the response is lost, the next poll can adopt the App-authored PR with the verified head. If GitHub has no matching PR, Core leaves publication pending for operator review. Only the operator's review on the verified SHA can request changes, and only the operator's merge of that PR marks the issue Done.

## Recovery and rollback

The local PostgreSQL 16 rehearsal populated all seven tables. It migrated 59 events, a snapshot, one review, one audit entry, two linked revisions, one goal and one exam case. The 17,791-byte custom archive restored into a second database with identical row contents. A separate container test started the packaged gateway and core, checked private-route rejection and readiness, restarted the core and retrieved the same Demo task ID. Reproduce it with `node scripts/check-cloud-stack.mjs` after building the staging-tagged images. The historical SQLite ledger remained locked by the running local Hub. Its maintenance-window rehearsal is still required.

Stop intake and wait for current work to settle before a cutover. Quiesce the source writer for a SQLite online backup or offline snapshot. Preserve the original database, Git refs, worktrees and receipts as one recovery set. Retained revisions can live under `refs/factory/`; include them with `git bundle create <backup.bundle> --all` and validate with `git bundle verify`. Back up uncommitted worktree contents and private receipt files separately. Historical Windows paths require a restore mapping or the original Windows workspace for worktree operations.

Run `npm ci --prefix ops/cloud/runtime --workspaces=false` for local PostgreSQL tooling. Run `node scripts/check-cloud-recovery.mjs <offline-snapshot.sqlite>` against the snapshot first. Without an argument the test creates a fixture with all seven tables. It runs SQLite integrity/foreign-key checks, compares SHA-256 for ordered rows, verifies writer exclusion, takes a real custom-format dump, restores to another database and compares all restored rows. Use `FACTORY_DATABASE_URL_FILE` and `node scripts/migrate-ledger.mjs <snapshot.sqlite>` for the approved empty target. It accepts SQLite schema 4/5, refuses a nonempty destination and copies within a PostgreSQL transaction.

For ongoing backups, use a private service connection and `pg_dump --format=custom --file=<private-backup> --dbname=<service>`. Restore into a fresh dedicated database using `pg_restore --exit-on-error --single-transaction --no-owner --dbname=<fresh-service> <private-backup>`. Compare ordered row counts/content, open historical task/run IDs and verify retained Git commits before switching the connection file. Preserve a PostgreSQL backup before each release. Roll back by stopping the new core, retaining any new writes, switching to the previous verified image/compatible database pair and verifying readiness and one historical task before reopening intake. The PostgreSQL adapter retains synchronous projection transactions; one database failure can delay a core request for up to 12 seconds. Run one core writer per database.

## Exam workflow and evidence

Create the nine state labels listed in `apps/api/src/exam.ts` plus `Flagged` and `Manual` before activation. A human authors an issue with `Ideas`. LF-01 supplies the system prompt and AI connection. Its template is `what, why, constraints, acceptance[], paths[], testFile, questions[]`. The model proposes concrete paths and questions. Reply on the issue to refine again. Only the authorized human sets `Approved` after reviewing the current specification and clearing unresolved questions.

Illustrative output for the example app, written for this guide. A real n8n execution ID and model output belong in the exam evidence.

```json
{"what":"Show a paused queue state","why":"Operators need to see when work is halted","constraints":"Keep the existing count labels","acceptance":["A paused queue displays Queue paused","An active empty queue displays Queue empty"],"paths":["examples/queue-board/queue.mjs","examples/queue-board/queue.test.mjs"],"testFile":"examples/queue-board/queue.test.mjs","questions":[]}
```

| Course requirement | Implementation | Evidence and outstanding work |
| --- | --- | --- |
| Human author and approval, refinement/questions, pp. 3–5 | LF-01, LF-02; `exam.ts`, GitHub comment hash and owner label history | OAuth and approval tests use fixtures. Capture a genuine before/after issue and n8n AI execution. |
| Basic A, manual workflow | Add `Manual` alongside the state label. Human builds on `issue-N` and opens the PR; LF-04 tracks QA. | Record one real manual case. |
| Basic B, automated dispatch and outcomes, pp. 5–6 | LF-02 and LF-03; single live slot, stored issue/approval/task/run/branch, 30-minute coding deadline, maximum three attempts | Local Git and workflow tests cover replay, question, cancellation and timeout projection. Answer on the issue and explicitly reapply human approval for another attempt. |
| PR, QA and review comments | LF-04; verified commit pushes to `issue-N`. A changes-requested review on that head supplies feedback for the next approved run. | Fixture covers PR creation, QA and merge observation. Capture actual GitHub PR/checks and operator review. App has no automatic merge route. |
| Advanced independent verification and security flag, pp. 6–7 | `verification.ts`, `exam.ts`, retained Git bundle, offline verifier | A nonempty, in-scope revision and passing agent test precede independent checks. Existing tests or `.github/` changes trigger a warning. GitHub may refuse workflow-file updates under the narrow App permissions; the owner resolves such a case. |
| Advanced isolated agent, p. 6 | `run-codex.sh`, Compose, `model-egress.mjs`, `probe-agent.mjs` | Local Linux command probe passed with a read-only root, zero capabilities, no key or Docker socket. Real OCI networking and model turn pending. |
| One repository, example application, architecture and evaluation, pp. 7–10 | `examples/queue-board/`, four workflow exports, diagram above, M2–M5 acceptance records | Five separate real issue/PR cases, authentic prompts/responses, reporter's evaluation and the maximum five-page submission are outstanding. Historic local runs are separate engineering evidence. |
| Eventual public release | `scripts/audit-public-history.mjs` scans reachable local refs and reports paths only. | At precommit audit, 220 commits/blobs examined, including 17 binary objects. No matched credential signatures. Manually review images, identities, private URLs, binary files, unreachable/remote-only refs and licenses before authorizing visibility. |

Collect issue/PR URLs, n8n execution IDs, source/verified commit, actual tests, flag/review decision, latency and reported usage for each case. An approved merge or recorded disposition is the human's decision. The M5 combined result at `a1eec6f` is still awaiting its own human review.

## Local verification receipts

- Typecheck, ESLint and the staging Vite build passed. The built JavaScript referenced the staging API and contained none of the four server credential variable names checked. Vite reported its renderer chunk size and third-party module directive warnings.
- 36 Vitest tests passed, including GitHub identity/PKCE fixtures, CSRF rejection, authenticated SSE cursor forwarding, workflow deduplication, human approval, result classification and PR review. The example application's independent Node test also passed.
- Five existing Playwright scenarios passed in Chrome, including the 3D map, WebGL-disabled list view, goals and Live approval/cancellation. One additional hosted-login scenario passed locally with an unauthorized session response fixture. For the optional authenticated staging browser check, provide a private Playwright storage-state file using `LF_BROWSER_SESSION` alongside `LF_BROWSER_URL`. [Desktop and mobile](screenshots/milestone-5-5/desktop-mobile.jpg) · [Sign-in screen](screenshots/milestone-5-5/sign-in.png)
- LF-01 uses a four-minute claim lease and accepts only the matching claim reply. Three unsuccessful attempts stop automatic refinement for that input. The four exports were reimported into a new offline n8n database after this check was added.
- The Linux agent probe used the packaged provider configuration, checked `account/read`, started an ephemeral workspace-write thread and ran a real App Server command under Docker's external sandbox. The container had no external network or model key. No inference turn ran. Caddy validated the proxy fragment offline. Both Compose environment examples passed configuration validation.
