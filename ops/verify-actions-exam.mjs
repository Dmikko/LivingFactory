import assert from "node:assert/strict";
import { run } from "node:test";

const approved = process.argv[2];
assert.match(approved, /^(?:[\w-]+\/)*[\w-]+\.test\.[cm]?js$/);
const files = [approved];
if (approved === "examples/queue-board/queue.test.mjs")
  files.push("/opt/factory/verify-queue-count.test.mjs");

let tests = 0, passed = 0;
for (const file of files) {
  let summary;
  for await (const event of run({ files: [file], isolation: "process", timeout: 60000 })) {
    if (event.type === "test:summary") summary = event.data;
  }
  assert.equal(summary?.success, true);
  const counts = summary.counts;
  assert.ok(counts.tests > 0 && counts.tests === counts.passed);
  assert.equal(counts.skipped + counts.todo + counts.cancelled, 0);
  tests += counts.tests;
  passed += counts.passed;
}
console.log(JSON.stringify({ tests, passed }));
