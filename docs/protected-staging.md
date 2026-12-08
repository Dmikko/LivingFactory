# Protected staging acceptance · 2 December 2026

**The protected staging Hub, GitHub OAuth and the Oracle API are online.** See the [8 December acceptance results](#m56a-socket-free-staging). Release base `milestone/cloud-exam` at `772e2ac`, staging branch `milestone/protected-staging`. The M5 ledger records `a1eec6f` as completed with human review pending.

| Endpoint | Observed result |
| --- | --- |
| [Staging Hub](https://staging.factory.dmikko.com) | Valid HTTPS. Anonymous HTTP 401. Authorized GitHub operator reached the 3D Hub. |
| [Staging API readiness](https://api.staging.factory.dmikko.com/readyz) | Valid HTTPS and HTTP 200. Caddy routes to the gateway and the socket-free Core. |
| [Netlify-assigned URL](https://living-factory-staging.netlify.app) | Published staging branch at `c014d37`. Both this URL and the immutable deploy URL returned HTTP 401 without a session. The owner passed Netlify edge authentication in Vivaldi and saw “The factory API is unavailable.” |
| [n8n](https://n8n.dmikko.com) | Authenticated workflow-management API worked. The four imports below have no active version. End-to-end connectivity with the staging core and GitHub App is pending. |

On 2 December the [first private frontend deploy](https://app.netlify.com/projects/living-factory-staging/deploys/6b107df9d99ca0b61ae1a132) published in 28 seconds, built from the repository root with `npm ci && npm run build` and served `dist/web`. Its Git SHA is `c014d3717f9cfa8ddd26e058c2418298bebe3f0b`. Both custom names still failed DNS resolution after publication. This verified the Netlify visitor gate. Factory authorization, the 3D world and SSE require the API.

## Infrastructure and recovery evidence

The first connection after the owner unlocked `oracle-n8n` authenticated as `ubuntu`, with the explicit identity, batch mode and strict known-host verification. Subsequent authorized sessions completed the read-only inventory and isolated staging operations.

| Oracle application host | Observed before staging provisioning |
| --- | --- |
| Capacity | aarch64 KVM guest, 2 logical CPUs, 11 GiB RAM (9.2 GiB available), no swap. Root ext4 96 GiB, 66 GiB available. Load 0.02/0.01/0.00. No `/dev/kvm` for a nested guest. |
| Docker | Engine 29.7.2. Six containers shared `n8n_default`. Images used 16.76 GB, volumes 4.892 GB and build cache 5.673 GB. |
| Caddy | Container `caddy:2.10.2-alpine` owns host TCP 80/443. Mounted `/etc/caddy/Caddyfile` serves `n8n.dmikko.com` → `n8n:5678` and `dealscout.dmikko.com` → `frontend:3000`. Container loopback is distinct from host loopback. |
| Other services | n8n 614 MiB, Neo4j 643 MiB of a 2 GiB limit, frontend 135 MiB, Ollama 41 MiB and Caddy 26 MiB at sampling. Neo4j host bindings were loopback. Existing PostgreSQL 17.11 used 174 MiB; a read-only query measured `grocery_prices` at 144 MB. |
| n8n | Readiness HTTP 200 before and after staging provisioning. Workflow inventory returned 27 workflows, including 10 active and four inactive Factory definitions. |

**Oracle staging database.** The [database Compose file](../ops/cloud/compose.staging-db.yaml) provisions `lf-staging-db-db-1` independently of the application stack. Running ARM64 PostgreSQL 17.11 image digest: `sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73`. The private network `lf-staging-db_private` has one member and no published port. Its persistent volume is `lf-staging-db_pgdata`. Limits are 0.5 CPU, 512 MiB and 128 processes. The root filesystem is read-only. TCP authentication requires SCRAM and Unix socket authentication uses peer credentials.

The host deployment is in `~/living-factory-staging/` (mode 0700). It contains the Compose file, schema, owner-only backups and the private `secrets/` directory. The bootstrap secret is readable by container UID 70. `secrets/pg_application` is the staging application password. `factory_staging` owns all eight public tables and has no superuser, database creation, role creation or replication privilege. For a read-only health check run `cd ~/living-factory-staging && docker compose -f compose.staging-db.yaml ps`. The staging database is already initialized. Its schema migration must only be applied to an empty target.

**Oracle recovery receipt.** The existing SQLite migration imported a fresh Demo fixture with one snapshot and 59 events into `living_factory_rehearsal` through a loopback-only SSH tunnel. The migration verified ordered row hashes and refused a repeat into the populated target. Its temporary role expired within ten minutes and was removed immediately. `pg_restore` restored the fixture archive into `living_factory_restore`. Across all eight tables the source and restore row hash was `16d8ad2cbbb69821ad0d224dd26e020fa6ad297fe7d335ba818ec06405f66e85`. The schema hash was `efa4c2f6dbcd52be19b73e092dffadd970271224072f3d4296f98cbcdd59f088`. Both matched after restarting only the staging database. `living_factory_staging` retained zero task events. The original six containers retained their start times through this check.

| On-host archive under `~/living-factory-staging/backups/` | Bytes | SHA-256 |
| --- | ---: | --- |
| `living_factory_staging-20261130T191238Z.dump` | 13,277 | `726e51df8bb6cfb0e672d0c2b96d4e7aa7be85451a19f56f55ceaa6455999062` |
| `living_factory_rehearsal-20261130T191238Z.dump` | 18,429 | `54d453a128247f42e4efca37e7213aeec41996869ed35c895d15a63a3344d252` |

The actual staging archive was also restored into a separate disposable database and its schema hash and version matched. These archives provide same-host recovery. Off-host backup and host-loss recovery remain unverified.

The reviewed application Compose profile mounts the Docker socket in the trusted core. This shared Docker daemon also controls the six existing services and their volumes. It is unsuitable for the runner. Use separate compute with a dedicated Docker daemon. The four images in the table below are the original local linux/amd64 builds. The agent limit is 1 CPU / 1,200 MiB / 192 processes; the offline verifier allows up to 6 CPUs / 4 GiB. The initial sizing estimate for an isolated serial staging runner is 2+ vCPUs, 8 GiB RAM and 30 GiB free disk.

| Reviewed local image | Local repository digest |
| --- | --- |
| `living-factory-gateway:staging-5.5` | `sha256:768632063c623a372256fe5c688f03ef545a6886025a859fc38f6a5413484046` |
| `living-factory-core:staging-5.5` | `sha256:e6f1dbb92bdb0d43c04eb9f888ca16ad6c148864055ad5744d937c601ffce748` |
| `living-factory-agent:5.5` | `sha256:8417e00e8ffddf1faf7c1ed8f25b6a0f68b44b27449b8925504376c3f6d33f34` |
| `living-factory-verifier:m3` | `sha256:84ff3035a88695f3542f8c0c464430e63fe6708564913df93cba6b572db19a5d` |

**Gateway on native ARM64.** The release Dockerfile's `app` target from `7a0c6af` was built locally for linux/arm64 and loaded onto Oracle as `living-factory-gateway:staging-7a0c6af-arm64`. Both engines reported `sha256:5ba30772aea76d5a1f3c6fdcdd1a967989de40eec01d056412a89212a6e68716`. A temporary read-only container started the actual gateway entry point with disposable test configuration, no external network and no published port. HTTP checks on Oracle returned 200 for health, 401 for anonymous session, Live state and approval, 403 for a foreign origin, and 503 for readiness while core was absent. The probe container was removed. The image is staged for configuration; real OAuth, remote core and public HTTPS remain pending.

The deployed database Compose manifest and SQL matched the checkout by normalized SHA-256. A TCP login to `living_factory_staging` succeeded with its restricted application credential and failed without it. Both PostgreSQL secrets stayed on Oracle.

A read-only SQLite online backup of the actual local schema-4 ledger was migrated into an isolated PostgreSQL 16 database. The 44,080-byte custom dump restored into a second fresh database with identical ordered row hashes. Counts were 2 snapshots, 276 events, 3 reviews, 54 audit entries, 4 revisions and 1 goal. Event SHA-256 was `61dbd442939a83e47818e0e74bc56495cdd9bd636e830187a8d77373b556a96a`. Single-writer exclusion passed. The packaged gateway/core smoke test also retrieved the same Demo task after a core restart. These historical ledger checks ran locally. The Oracle rehearsal above used a separate Demo fixture.

## GitHub and n8n

Repository admin access worked for private `Dmikko/LivingFactory` (ID `1472458287`). An App-signed API request verified installation 187596827 of living-factory-staging-dmikko (App 5997183). Its installation token listed exactly this one repository. Metadata is read-only. Contents, Issues and Pull requests are read/write. There are no subscribed events. The temporary token was revoked. The registered callback is https://api.staging.factory.dmikko.com/api/auth/callback. All eleven required exam labels now exist. The repository rulesets and classic branch protection APIs both returned 403 and explicitly required GitHub Pro or a public repository.

The four original exports were validated, imported and read back from folder **Living Factory Staging** (`cdK8BrVgqO39SGGk`) in the owner's personal n8n project. The installed edition reports team projects disabled. This folder organizes the four definitions within the owner's existing access boundary. Node names, types, versions, parameters and connections matched their exports. No credential was assigned or named staging credential found; no workflow ran.

| Definition | Nodes | State |
| --- | ---: | --- |
| [LF-01 intake and refinement](https://n8n.dmikko.com/workflow/SjfAoqqzVY8kxBf3) | 7 | Inactive |
| [LF-02 dispatch](https://n8n.dmikko.com/workflow/cAT7vv4UvMuJPXbw) | 3 | Inactive |
| [LF-03 outcomes](https://n8n.dmikko.com/workflow/L2sajcuPsxnI86d6) | 3 | Inactive |
| [LF-04 QA](https://n8n.dmikko.com/workflow/DYeGmb1mzVTS4nIi) | 3 | Inactive |

## Acceptance checks

- On the Oracle deployment branch, typecheck, lint, build, the example Node test and all five local Playwright cases passed. One pre-existing feedback-fixture cancellation assertion timed out during the first concurrent verification. Its four tests passed on an isolated rerun, then the complete 36-test suite passed.

- Node 24.12.0, TypeScript, ESLint, the staging Vite build, all 36 Vitest tests and the example application's Node test passed. Netlify's official configuration resolver 25.7.0 selected the staging API for the staging primary branch and the production API for a control branch in the same production context. Built JavaScript contained the staging origin.
- All five regular Playwright cases passed in Chrome. Desktop and mobile screenshots showed the four labeled islands. The hosted login screen passed with a local 401 fixture. A separate local rehearsal used the actual Live SSE endpoint, delivered its first snapshot, closed that browser's stream, then observed an automatic new HTTP 200 event stream with `Last-Event-ID` and a visible Live projection. The deployed anonymous and authenticated checks await staging DNS and credentials.
- The packaged gateway/core passed readiness and anonymous-read rejection. The gateway regression test confirmed a well-formed same-origin approval without a session returned 401 before upstream access. The restricted local agent ran an App Server command as UID 1000 with zero effective Linux capabilities, no Docker socket, no secrets mount and no external network. The staging Compose configuration validated. GitHub OAuth, n8n-to-core transport, dedicated runner isolation and application-level restart persistence still require online acceptance. No model inference ran.

## Zero-cost runner assessment · 2 December 2026

**Use one standard GitHub-hosted Linux x64 VM per approved staging job.** Keep the single-writer goal scheduler, PostgreSQL and GitHub App on the trusted staging side. The billing guard and hosted probe establish that this compute path is viable within the included monthly allowance. Remote dispatch and live event delivery still require integration.

| Frankfurt Free Tier, root compartment | Service limit / used / available |
| --- | --- |
| AMD E2.1.Micro | AD-2: 2 / 0 / 2. AD-1 and AD-3: 0 / 0 / 0. Each Micro has 1 GB RAM. Neither can run the existing 1,200 MiB agent or 4 GiB verifier at its configured limit. |
| A1 Flex | AD-2: CPU 2 / 2 / 0, RAM 12 / 12 / 0 GB. AD-1 and AD-3 each show 2 available OCPUs and 12 GB administrative headroom. The existing AD-2 host takes the full continuously covered shape. |
| Regional Free Tier volume quota | 200 / 100 / 100 GB, shared by boot and block volumes. |

The Oracle readings came from **Governance & Administration → Limits, quotas and usage**. The tenancy-wide monthly A1 grant is 1,500 OCPU-hours and 9,000 GB-hours. Additional availability-domain limits do not multiply that grant or establish physical capacity. [Oracle Free Tier](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)

The owner's December GitHub Actions panel showed **$0.04 used of $12.00 included, $11.96 remaining, $0 billable** after the probe and Quality run. The Actions budget was $0 with usage blocked at the limit. Other account workloads share the allowance. The published Linux x64 two-core rate is $0.006/minute, rounded per job. Standard private runners provide 2 vCPUs, 8 GB RAM and 14 GB SSD. Reassess storage for larger repositories. [Billing](https://github.com/settings/billing) · [Rates](https://docs.github.com/en/billing/reference/actions-runner-pricing) · [Runner specifications](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)

[Hosted probe 46709320402](https://github.com/Dmikko/LivingFactory/actions/runs/46709320402) passed in 160 seconds on base `978f770c489c3e9d229dacca8ec44036d802fa2c`. The real Codex App Server wrote a marker through command/exec. The trusted job committed it in a detached worktree. A separate offline verifier cloned the bundle, checked revision `107ef6a86cf3b44ceec13eb97873142d3ee19f9c` and ran the queue-board Node test. The candidate received only a new workspace directory. Both containers used UID 1000, dropped capabilities, read-only root filesystems and disabled networking. No provider credential or model turn was used. The [companion Quality run](https://github.com/Dmikko/LivingFactory/actions/runs/46709320309) passed lint, tests, build and Playwright.

The existing adapter assumes local App Server stdio, worktrees and Docker mounts. To use a remote VM, dispatch a trusted workflow bound to the approved task/run, base SHA and expiry. Keep Actions write authority in the trusted dispatcher. Authenticate callbacks against repository, workflow/ref and audience. Persist sequenced events and cancellation state in Core so the browser can replay SSE across disconnects. Transfer the exact Git result and recheck its base, scope and verification before accepting it. Scope credentials outside candidate containers, keep the shared Oracle Docker socket inaccessible and allow jobs to pause when included compute is exhausted. The probe did not exercise these transport paths or a real Issue → PR.

## Owner checklist

### M5.6B GitHub Actions acceptance

The staging Core uses the Actions adapter only with the [Actions Compose override](../ops/cloud/compose.staging-actions.yaml). The ordinary staging manifest stays socket-free and without Actions credentials. The adapter verifies its repository-scoped GitHub App token, trusted tag and workflow file on the default branch before reporting ready.

1. In **GitHub → Settings → Developer settings → GitHub Apps → living-factory-staging-dmikko → Permissions & events**, approve **Actions: Read and write** under repository permissions. Review the permission update for installation `187596827`. The app token requests only Actions write and Contents read for the installed repository.
2. Review [the dispatch workflow](../.github/workflows/factory-offline.yml) into the existing default branch `milestone/review-integration`. Keep the workflow file identical on the reviewed staging commit. Set `FACTORY_ACTIONS_TAG` to a lightweight `factory-runner-v*` tag on that commit and `FACTORY_ACTIONS_SHA` to its exact 40-character commit SHA. Copy the App PEM to the private staging secrets directory as `github_app_key` for the node UID. Give that UID write access to the staging Git object store for receipt retention.
3. Use the existing Live task form with instructions exactly `Run the offline Codex App Server proof.` and test file `examples/queue-board/queue.test.mjs`. Approve its exact run in the Hub. This acceptance profile creates only `runner-proof/probe`, runs no model turn, and expires within the existing task wall-clock limit.

Core pulls results through GitHub's authenticated REST API, checking the repository, workflow ID, approved SHA, App bot, unique approval hash and first attempt. It requires the trusted job's independent verifier and upload steps to pass, then verifies the artifact digest, bundle commit ancestry, changed path and marker bytes. No inbound result endpoint or callback credentials are required. The immutable approval is persisted before issuing the dispatch, so a lost response triggers lookup instead of a second dispatch.

The workflow is on the default branch through PR #1. Installation `187596827` accepted Actions write for the selected repository. The socket-free staging Core is online. The first [Hub-dispatched run](https://github.com/Dmikko/LivingFactory/actions/runs/48122289432) used 111 seconds of hosted job time. Codex App Server wrote the marker and the separate verifier passed its one test at `31e819177541fd04769d15dcb42e40240ce401a9`. The receipt exporter expected TAP and rejected the default Node report after verification, so GitHub published no artifact. The Hub preserved the failed outcome for the same run across a Core restart. The runner explicitly selects TAP for the next acceptance attempt.

### M5.6A socket-free staging

Online acceptance on 8 December 2026 used the [private staging Hub](https://staging.factory.dmikko.com/) and the [Oracle API](https://api.staging.factory.dmikko.com/readyz). Both names passed HTTPS verification. The frontend and anonymous API session, Live state and Live events returned HTTP 401. API health and readiness returned 200, and a callback with invalid OAuth state returned 403.

The authorized GitHub operator reached the 3D Hub in Chrome. Demo changed to paused and back to running. The Live goal and retained revision `501bd50e24ee` opened with the expected changed files. Gateway logs showed a new browser request to `/api/live/events` after restarting only Core, and the same browser returned to the online Live workspace without a refresh. A separate Core probe verified `Last-Event-ID` replay before and after restart, the historical goal diff and the still-pending human review of `a1eec6f`.

The import verified 276 events, four revisions, one goal and every other imported row against the SQLite snapshot. The application deployment uses ARM64 Core image `sha256:902fb4dfb5810b5e7c699844256ad75671d9143be75ef597c2c7fd456f01292f` and gateway image `sha256:5ba30772aea76d5a1f3c6fdcdd1a967989de40eec01d056412a89212a6e68716`. Both Caddy routes for existing services returned HTTP 200 after the staging route was loaded.

Use [the staging Compose manifest](../ops/cloud/compose.staging.yaml) on Oracle. Core has only internal control and staging database networks and mounts the historical Git checkout read-only. The gateway also joins `lf-staging-edge` under the alias `lf-staging-gateway`. Neither service publishes a host port. Use the existing staging PostgreSQL application role and a private `database_url` file. Core and Gateway share a randomly generated `core_token` file, and only Gateway mounts `oauth_secret`. Bind-mounted secret files must be readable by the container's node UID and stored in the owner-only staging directory. The dedicated GitHub App's OAuth client ID and operator ID are in the staging env example.

Import a verified SQLite snapshot before starting Core. The migration script verifies all imported rows and refuses a nonempty target. Transfer the matching Git refs with the historical checkout so existing goal diffs can resolve their commits. The staging service supports Demo, task and goal submission, historical review and both event streams. It keeps an execution request pending if approval requires a runner. A goal submitted for model planning is saved as blocked with the reason. Existing goal plans and completed reviews are available independently of model inference.

1. **Runner.** No new host or subscription is needed for the hosted proof. For a future remote adapter, review the dispatch workflow before authorizing Actions read/write for its dispatcher. The current staging App lacks this permission.
2. **Netlify.** The staging project visibility was verified Private for primary deploys and previews. Team billing showed 994.1 of 1,000 credits remaining with automatic recharge disabled on 1 December. Continuous deployment is linked to the staging branch of private `Dmikko/LivingFactory`. [Staging project](https://app.netlify.com/projects/living-factory-staging) · [Team billing](https://app.netlify.com/teams/johanson-mrj/billing)
3. **Provide the staging OAuth client secret.** In GitHub → Settings → Developer settings → GitHub Apps → living-factory-staging-dmikko → General → Client secrets, use the existing secret or generate a new one if needed. Store it privately at `/srv/living-factory/secrets/oauth_secret` on the trusted gateway host. Place the existing App key at `/srv/living-factory/secrets/github_app_key` for the trusted Core only. The public identifiers are in the staging env example.

4. **Authorize staging certificate and DNS access when the origins are ready.** In **Netlify staging project → Domain management → Production domains**, associate only `staging.factory.dmikko.com`. Use certificates that cover the exact two names; arrange existing certificates or domain validation before traffic cutover. In **Cloudflare → dmikko.com → DNS → Records**, the intended records are CNAME `staging.factory` → `living-factory-staging.netlify.app` and `api.staging.factory` → the measured, approved gateway origin. Use a zone-scoped DNS credential via a secret manager or make just these changes once the origins and certificates are verified. Check TLS at the origin and at the public edge for both multi-level hostnames. A wildcard for `*.dmikko.com` covers neither hostname.
5. **Complete the interactive login after HTTPS is ready.** Open the staging Hub, sign into Netlify, then **Sign in with GitHub** as the allowed operator. For the optional deployed Playwright checks, store the browser state only in ignored `playwright/.auth/staging.json`. Set `LF_BROWSER_URL=https://staging.factory.dmikko.com` and `LF_BROWSER_SESSION` to the private file path. Run `npx playwright test -c playwright.cloud.config.ts`. A fresh anonymous context separately probes the outer gate, Factory data and a nonexistent run's approval endpoint.
6. **Before a real exam run.** For enforceable protected branches on this private repository, approve a supported GitHub plan in **Settings → Billing and licensing** or provide an already entitled private repository arrangement. In **Repository → Settings → Rules → Rulesets**, require PR review on `milestone/protected-staging`, block force pushes/deletion and give the App no bypass. Separately approve the specific issue, allowed files, provider project/credentials, model and maximum spend for both refinement and coding. In **n8n → Credentials**, the HTTP Request nodes need a staging **Header Auth** entry named `Living Factory internal bearer` with header `Authorization` and value `Bearer <staging exam token>`; LF-01's model node needs the restricted `Living Factory refinement project` credential. Keep provider material private. Credential creation for the provider and paid inference can wait until the authenticated environment works.

## Deployment sequence after access

Use the [existing deployment instructions](cloud-exam.md#bring-up-a-protected-environment), [staging environment](../ops/cloud/staging.env.example) and [application Compose file](../ops/cloud/compose.yaml). Reuse the deployed staging database. Establish a restricted encrypted connection between the dedicated runner and the staging database before configuring `FACTORY_DATABASE_URL_FILE`. The database must stay inaccessible from the public Internet. On the dedicated host provide the reviewed checkout, App credentials and actual `DOCKER_GID`; start `gateway core` without model egress. Route staging HTTPS to the gateway after the origin and certificate are ready. These separate-host instructions describe the existing socket-enabled Compose profile. The proposed Actions path requires a socket-free Core and remote transport before Live runs. The shared Caddy container's `127.0.0.1` points inside that container. Any route change to shared production Caddy requires an explicit owner decision.

Before binding n8n credentials, route its core calls over a private, authenticated TLS link restricted to n8n. The exported `http://core:8082` Docker name is scoped to a network on one host. A separate VM needs a verified private route and staging-only node URL configuration. The public gateway must never expose the internal exam listener. Exercise a read-only candidates request with the staging credential, verify repository access with the App JWT/installation token, check a missing bearer is rejected, and record the n8n result. Keep scheduling inactive until these checks pass. Validate both frontend gates, /readyz, CORS, Live SSE/cursor replay and restart persistence over the actual staging origins. Record actual running digests, restore hashes and browser evidence there before authorizing the exam issue.
