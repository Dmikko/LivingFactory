# Milestone 4 acceptance

The operator approved two local Codex runs in the browser-based Hub for task `LIVE-e9e074de-22af-428e-b9a1-b22f23a70aae`. The task added `lib/format-queue-count.mjs` and its Node test. Each approval allowed ten minutes and an interruption threshold of 128,000 reported tokens.

| | Initial implementation | Approved correction |
|---|---|---|
| Run | `250ad524-dd84-43d1-b2b5-7dce48247703` | `0e0c36f5-7e35-4b6a-af0e-f7951785b590` |
| Revision | `09e8d72523e6` | `92b2c13ce2d5` |
| Retained source commit | `622244a2a401` | `1b96ea1c90d7` |
| Reported tokens | 63,328 | 64,835 |
| Approval to completion | 24 seconds | 26 seconds |
| Node tests | 2 of 2 passed | 3 of 3 passed |

Revision 1 formatted counts of one and two. The operator requested “Queue empty” for zero and retention of both previous results. Codex worked in a second Git worktree created from the first revision. Excluding line-ending changes, it added three implementation lines and four test lines. All three independently specified input/output examples passed in the execution sandbox and again on the integrated commit.

The operator approved revision `92b2c13ce2d55a09f78564b0d08368459ed5961bd6d768b521c6e89d3d1627d4` against target `0099be4dd39ebfcfcedd1ce63762925749f65473`. The local branch `factory/integration-0e0c36f5-7e35-4b6a-af0e-f7951785b590-92b2c13ce2d5` points to `712866cdb150adc88b43091343f94632a83ac48f`. All eleven integration checks passed, including the clean-checkout check after the project suite.

After a backend process restart, Playwright reopened the task and compared the task projection, both revision entries, both decision histories and all 60 task events with the receipt saved before restart. The browser showed the verified integration commit. During the initial integration test a development-server reload closed the inspector before its final screenshot. The persisted result and final screenshot were verified on reopening.

[Pending approval](screenshots/milestone-4/pending.png) · [Revision comparison](screenshots/milestone-4/comparison.png) · [Changed lines](screenshots/milestone-4/delta.png) · [Integration checks](screenshots/milestone-4/verified.png) · [Mobile inspector](screenshots/milestone-4/mobile.png)

The live Playwright test is opt-in. Set `FACTORY_REVIEW_URL`, `FACTORY_M4_TASK` and `FACTORY_M4_PHASE` and run `npm run test:live:review -- feedback.spec.ts`. The `feedback` phase starts the approved correction. The `integrate` phase also requires the exact `FACTORY_M4_APPROVED_REVISION`. The read-only `restore` phase expects the local pre-restart receipt in `.cache/m4-proof.json` and the same persisted task.
