---
name: diagnose-failure
description: Diagnose a failed Living Factory check, missing scene, stalled task, or disconnected event stream.
---

Check /api/health and the current projection at /api/state. For a stalled task inspect the paused flag, connected stream and pending approval. For rendering compare 3D with list mode and inspect the browser console and Playwright trace. Isolate the failing boundary before retrying. Verify the repair using the original failing path.
