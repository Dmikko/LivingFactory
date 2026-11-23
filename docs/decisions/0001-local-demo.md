# 0001 · Local event-driven simulation

**Accepted for milestone one.** Run the frontend and API from one root command. Fastify owns state and an in-process adapter. REST commands and server-sent events provide request validation and ordered updates without a broker. A bounded store keeps the demo self-contained. A run ID and cursor make restarts and retention gaps observable.

Use Three.js directly with React-managed lifecycle and accessible HTML labels. Batching static geometry per island keeps picking straightforward and reduces draw calls. A separate renderer chunk keeps the list and inspectors available when WebGL cannot initialize.

The read-only reference project demonstrated a synthetic local workflow with a distinct approval step and a separately configured live path. Living Factory follows that distinction with an original implementation. [Reference project](https://github.com/Dmikko/adhd-factory)

A verified live adapter and durable replay are future milestones. The integration reference is the [official Codex App Server](https://developers.openai.com/codex/app-server/).
