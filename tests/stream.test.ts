import { expect, it } from "vitest";
import { Factory, RingStore } from "../apps/api/src/factory.ts";
import { api } from "../apps/api/src/server.ts";

it("replays the retained gap then reconciles on reconnect, reset or expired cursor", async () => {
  const f = new Factory(false, new RingStore(3)),
    app = api(f, 60000);
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  try {
    for (let i = 0; i < 5; i++) f.create("Task " + i);
    async function read(cursor: string) {
      const abort = new AbortController();
      try {
        const res = await fetch(address + "/api/events", {
          headers: { "last-event-id": cursor },
          signal: abort.signal,
        });
        const reader = res.body!.getReader(),
          decoder = new TextDecoder();
        let output = "";
        while (
          !output.includes("event: snapshot") ||
          !output.endsWith("\n\n")
        ) {
          const chunk = await reader.read();
          if (chunk.done) break;
          output += decoder.decode(chunk.value);
        }
        return output;
      } finally {
        abort.abort();
      }
    }
    const gap = await read(f.state.runId + "/3");
    expect(gap.match(/event: factory-event/g)).toHaveLength(2);
    expect(gap).toContain("id: " + f.state.runId + "/5");
    for (const cursor of ["old-run/3", f.state.runId + "/1"]) {
      const output = await read(cursor);
      expect(output).toContain("event: snapshot");
      expect(output).not.toContain("event: factory-event");
    }
  } finally {
    await app.close();
  }
});
