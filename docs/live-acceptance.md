# First real Codex execution

A human approved the specific two-file scope and a 128,000 reported-token threshold. A browser created **Verify island name formatting** and activated **Approve start** in the Hub. The worktree started at commit `aafe46c4990e`. The operator retained the unmerged branch for review.

| Receipt | Observed value |
| --- | --- |
| Task | `LIVE-fe32e745-3159-4238-809e-aefc44aea68d` |
| Run | `e3c3c876-bdbf-459e-bce9-de75a85ea752` |
| Codex thread | `01a20a9f-e4be-78a2-82c5-96b1681e1ebc` |
| Codex turn | `01a20a9f-e566-7c93-8d17-6a92f53621e0` |
| Branch | `factory/run-e3c3c876-bdbf-459e-bce9-de75a85ea752` |
| Worktree | `.cache/worktrees/e3c3c876-bdbf-459e-bce9-de75a85ea752` |
| Changed paths | `lib/format-island-name.mjs`, `tests/island-name.test.mjs` |
| Sandboxed verification | Node TAP recorded 2 tests, 2 passes, exit 0 |
| Reported usage | 60,778 tokens |
| Restart | The recovered task, attempt and all 28 task events matched the pre-restart receipt exactly |

The actual timeline includes command and file-edit notifications, an intermediate exit 1, subsequent exit 0, turn completion and independent verification. The two new files remain uncommitted inside the run worktree. Open the task inspector to find its exact local path and read the artifacts before deciding whether to integrate them.

The previous task retains two failed attempts. Its first attempt encountered a Windows desktop provisioning error, then crossed its observed token threshold. Its second could start sandboxed Node, but the model's local command host was disabled and verification found no test file. The corrected adapter uses the official standalone CLI, a working managed MXC sandbox and the bundled local command host. The successful task had its own human approval.

[Live map](screenshots/milestone-2/live-map.png) · [Run inspector](screenshots/milestone-2/live-result.png)
